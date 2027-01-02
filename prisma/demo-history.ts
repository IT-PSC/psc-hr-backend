import type { PrismaClient } from '@prisma/client';

export function demoReferenceDate() {
  const reference =
    process.env.DEMO_REFERENCE_DATE ??
    new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Phnom_Penh' }).format(
      new Date(),
    );
  const date = new Date(reference + 'T00:00:00Z');
  if (
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== reference
  ) {
    throw new Error('DEMO_REFERENCE_DATE must be a valid YYYY-MM-DD date');
  }
  return reference;
}

export async function seedDemoHistory(
  prisma: PrismaClient,
  actors: { hr: string; admin: string; finance: string },
  reference: string,
) {
  const date = new Date(reference + 'T00:00:00Z');

  const employees = await prisma.employee.findMany({
    where: {
      id: {
        in: Array.from(
          { length: 10 },
          (_, i) => 'emp-' + String(i + 1).padStart(2, '0'),
        ),
      },
      status: 'active',
      baseSalary: { gt: 0 },
    },
    orderBy: { id: 'asc' },
  });

  for (let offset = 6; offset >= 1; offset--) {
    const first = new Date(
      Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - offset, 1),
    );
    const last = new Date(
      Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0),
    );
    const startDate = first.toISOString().slice(0, 10);
    const endDate = last.toISOString().slice(0, 10);
    const month = startDate.slice(0, 7);
    const workingDates: string[] = [];
    const periodDates: { date: string; shiftCode: string }[] = [];
    for (
      const day = new Date(first);
      day <= last;
      day.setUTCDate(day.getUTCDate() + 1)
    ) {
      const iso = day.toISOString().slice(0, 10);
      const working = day.getUTCDay() >= 1 && day.getUTCDay() <= 5;
      periodDates.push({ date: iso, shiftCode: working ? 'WD' : 'OFF' });
      if (working) workingDates.push(iso);
    }

    const eligible = employees.filter(
      (employee) => !employee.startDate || employee.startDate <= first,
    );
    const periodId = 'demo-roster-' + month;
    const runId = 'demo-payroll-' + month;
    const batchId = 'demo-batch-' + month;
    await prisma.$transaction(async (tx) => {
      await tx.rosterPeriod.upsert({
        where: { id: periodId },
        update: {},
        create: {
          id: periodId,
          title: 'Published roster · ' + month,
          startDate,
          endDate,
          status: 'published',
        },
      });
      await tx.rosterEntry.createMany({
        data: eligible.flatMap((employee) =>
          periodDates.map((day) => ({
            ...day,
            periodId,
            employeeId: employee.id,
          })),
        ),
        skipDuplicates: true,
      });
      await tx.attendanceDay.createMany({
        data: eligible.flatMap((employee) =>
          workingDates.map((day) => ({
            employeeId: employee.id,
            date: day,
            checkIn: new Date(day + 'T01:00:00Z'),
            checkOut: new Date(day + 'T09:00:00Z'),
            hoursWorked: 8,
            status: 'present',
          })),
        ),
        skipDuplicates: true,
      });
      await tx.timesheetLock.createMany({
        data: { month, lockedBy: actors.hr, lockedAt: last },
        skipDuplicates: true,
      });
      const lines = eligible.map((employee) => ({
        employeeId: employee.id,
        personLabel: employee.firstName + ' ' + employee.lastName,
        gross: employee.baseSalary!.plus(employee.allowances ?? 0),
        netPay: employee
          .baseSalary!.plus(employee.allowances ?? 0)
          .minus(employee.deductions ?? 0),
      }));
      const total =
        lines.reduce(
          (sum, line) => sum + Math.round(line.netPay.toNumber() * 100),
          0,
        ) / 100;
      await tx.pscPayrollRun.upsert({
        where: { id: runId },
        update: {},
        create: {
          id: runId,
          periodYm: month,
          status: 'paid',
          settlementStatus: 'fully_paid',
          totalAmount: total,
          submittedAt: last,
          submittedById: actors.hr,
          approvedAt: last,
          approvedById: actors.admin,
          paidAt: last,
          paidById: actors.finance,
          lines: { create: lines },
        },
      });
      await tx.finPayrollPosting.createMany({
        skipDuplicates: true,
        data: {
          eventId: 'demo-payroll-posting-' + month,
          payrollRunId: runId,
          amount: total,
          periodYm: month,
          status: 'posted',
          postedAt: last,
          postedById: actors.finance,
        },
      });
      const batch = await tx.payrollBatch.upsert({
        where: { month },
        update: {},
        create: {
          id: batchId,
          month,
          status: 'published',
          createdBy: actors.hr,
          createdAt: last,
        },
      });
      await tx.payslip.createMany({
        data: eligible.map((employee, index) => ({
          employeeId: employee.id,
          month,
          baseSalary: employee.baseSalary!,
          allowances: employee.allowances ?? 0,
          deductions: employee.deductions ?? 0,
          netPay: lines[index].netPay,
          workedDays: workingDates.length,
          status: 'published',
          published: true,
          payrollBatchId: batch.id === batchId ? batch.id : null,
          runId,
          createdAt: last,
        })),
        skipDuplicates: true,
      });
    });
  }
  console.log(
    'Created six completed months of roster, attendance, timesheet locks and payroll history',
  );
}

export async function seedDemoEmployeeRequests(
  prisma: PrismaClient,
  employeeId: string,
  managerId: string,
  hrId: string,
  reference: string,
) {
  await prisma.$transaction(async (tx) => {
    const lockedMonths = new Set(
      (
        await tx.pscPayrollRun.findMany({
          where: {
            status: { in: ['md_approved', 'paid'] },
            periodYm: { gte: reference.slice(0, 7) },
          },
          select: { periodYm: true },
        })
      ).map((row) => row.periodYm),
    );
    const holidays = new Set(
      (
        await tx.publicHoliday.findMany({
          where: { date: { gte: reference } },
          select: { date: true },
        })
      ).map((row) => row.date),
    );
    const otherRequests = await tx.leaveRequest.findMany({
      where: {
        id: { not: 'demo-annual-leave' },
        employeeId,
        status: { in: ['pending', 'approved'] },
        endDate: { gte: new Date(reference + 'T00:00:00Z') },
      },
      select: { startDate: true, endDate: true },
    });
    const cursor = new Date(reference + 'T00:00:00Z');
    let nextWorkday: Date | undefined;
    for (let day = 0; day < 366; day++) {
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      const ymd = cursor.toISOString().slice(0, 10);
      if (
        [0, 6].includes(cursor.getUTCDay()) ||
        holidays.has(ymd) ||
        lockedMonths.has(ymd.slice(0, 7)) ||
        otherRequests.some(
          (row) => row.startDate <= cursor && row.endDate >= cursor,
        )
      )
        continue;
      nextWorkday = cursor;
      break;
    }
    if (!nextWorkday)
      throw new Error(
        'Unable to find an open workday for the demo leave request',
      );
    const annual = await tx.leaveType.findUniqueOrThrow({
      where: { id: 'lt-annual' },
    });
    await tx.leaveBalance.createMany({
      skipDuplicates: true,
      data: {
        employeeId,
        leaveTypeId: annual.id,
        year: nextWorkday.getUTCFullYear(),
        total: annual.daysPerYear,
        remaining: annual.daysPerYear,
      },
    });
    const leave = await tx.approvalRequest.upsert({
      where: { id: 'demo-approval-annual-leave' },
      update: {},
      create: {
        id: 'demo-approval-annual-leave',
        type: 'leave',
        requesterId: employeeId,
        relatedId: 'demo-annual-leave',
        relatedType: 'leave_request',
        summary: 'Annual leave · Family appointment',
      },
    });
    await tx.leaveRequest.createMany({
      skipDuplicates: true,
      data: {
        id: 'demo-annual-leave',
        employeeId,
        leaveTypeId: 'lt-annual',
        startDate: nextWorkday,
        endDate: nextWorkday,
        days: 1,
        reason: 'Family appointment',
        submittedById: employeeId,
        approvalId: leave.id,
      },
    });
    const existing = await tx.leaveRequest.findUniqueOrThrow({
      where: { id: 'demo-annual-leave' },
    });
    if (
      existing.status === 'pending' &&
      leave.status === 'pending' &&
      lockedMonths.has(existing.startDate.toISOString().slice(0, 7))
    ) {
      await tx.leaveRequest.updateMany({
        where: {
          id: existing.id,
          employeeId,
          status: 'pending',
          reason: 'Family appointment',
          startDate: existing.startDate,
          endDate: existing.endDate,
        },
        data: { startDate: nextWorkday, endDate: nextWorkday },
      });
    }
    const overtime = await tx.approvalRequest.upsert({
      where: { id: 'demo-approval-overtime' },
      update: {},
      create: {
        id: 'demo-approval-overtime',
        type: 'overtime',
        requesterId: employeeId,
        relatedId: 'demo-overtime',
        relatedType: 'overtime',
        summary: 'Overtime · Inventory count handover',
      },
    });
    await tx.overtimeRequest.createMany({
      skipDuplicates: true,
      data: {
        id: 'demo-overtime',
        employeeId,
        date: reference,
        hours: 2,
        hoursToPay: 2,
        reason: 'Inventory count handover',
        createdById: employeeId,
        approvalId: overtime.id,
      },
    });
    await tx.helpdeskTicket.upsert({
      where: { id: 'demo-helpdesk-portal' },
      update: {},
      create: {
        id: 'demo-helpdesk-portal',
        employeeId,
        assigneeId: hrId,
        subject: 'Update emergency contact',
        message: 'Where can I update my emergency contact?',
        messages: {
          create: {
            authorId: hrId,
            message:
              'Open your profile and submit a contact change for review.',
          },
        },
      },
    });
    await tx.kudosItem.createMany({
      skipDuplicates: true,
      data: {
        id: 'demo-kudos-handover',
        fromEmployeeId: managerId,
        toEmployeeId: employeeId,
        message: 'Thank you for preparing the inventory handover checklist.',
      },
    });
    await tx.suggestionItem.createMany({
      skipDuplicates: true,
      data: {
        id: 'demo-suggestion-shifts',
        employeeId,
        body: 'Publish the next week’s roster by Thursday so the team can plan transport.',
      },
    });
  });
}
