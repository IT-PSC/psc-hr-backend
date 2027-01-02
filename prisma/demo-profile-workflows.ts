import type { Prisma } from '@prisma/client';
import { demoProfileIds } from './demo-field-examples';

export async function seedDemoProfileWorkflows(
  tx: Prisma.TransactionClient,
  reference: string,
  hrId: string,
) {
  const today = new Date(reference + 'T00:00:00Z');
  const month = reference.slice(0, 7);
  const nextMonth = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1),
  );
  const lastDay = new Date(nextMonth.getTime() - 86_400_000)
    .toISOString()
    .slice(0, 10);
  const prevStart = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1),
  );
  await tx.position.createMany({
    data: {
      id: 'demo-ap-position',
      code: 'DEMO-AP-OPS',
      name: 'Accounts Payable Specialist',
      departmentId: 'dept-finance',
      companyId: 'co-psc',
      status: 'active',
      jobLevel: 4,
    },
    skipDuplicates: true,
  });
  for (const [id, salary] of [
    ['demo-ap-checker', 850],
    ['demo-ap-approver', 1050],
  ] as const) {
    await tx.employee.updateMany({
      where: { id, baseSalary: null },
      data: { baseSalary: salary },
    });
    await tx.employee.updateMany({
      where: { id, startDate: null },
      data: { startDate: prevStart },
    });
    await tx.employee.updateMany({
      where: { id, positionId: null },
      data: { positionId: 'demo-ap-position' },
    });
    await tx.employee.updateMany({
      where: { id, managerId: null },
      data: { managerId: 'emp-06' },
    });
  }
  const employees = await tx.employee.findMany({
    where: {
      id: { in: demoProfileIds },
      status: 'active',
      baseSalary: { gt: 0 },
    },
    orderBy: { id: 'asc' },
  });
  const annual = await tx.leaveType.findUniqueOrThrow({
    where: { id: 'lt-annual' },
  });
  const course = await tx.course.findFirstOrThrow({
    where: { title: 'Workplace Safety Orientation' },
  });
  const template = await tx.contractTemplate.findFirstOrThrow({
    orderBy: { id: 'asc' },
  });
  const benefit = await tx.benefitPlan.findFirstOrThrow({
    where: { type: 'health' },
  });
  const cycleId = 'demo-profile-review-cycle';
  const rosterId = 'demo-profile-current-roster-' + month;
  await tx.performanceCycle.createMany({
    data: {
      id: cycleId,
      name: 'Demo development check-in',
      status: 'open',
      startDate: reference,
      endDate: lastDay,
      createdBy: hrId,
      participantIds: employees.map((employee) => employee.id),
    },
    skipDuplicates: true,
  });
  const cycle = await tx.performanceCycle.findUniqueOrThrow({
    where: { id: cycleId },
  });
  const participantIds = [
    ...new Set([
      ...cycle.participantIds,
      ...employees.map((employee) => employee.id),
    ]),
  ];
  if (participantIds.length !== cycle.participantIds.length) {
    await tx.performanceCycle.update({
      where: { id: cycleId },
      data: { participantIds },
    });
  }
  await tx.rosterPeriod.createMany({
    data: {
      id: rosterId,
      title: 'Demo current roster · ' + month,
      startDate: month + '-01',
      endDate: lastDay,
      status: 'published',
    },
    skipDuplicates: true,
  });

  const holidays = new Set(
    (await tx.publicHoliday.findMany({ select: { date: true } })).map(
      (holiday) => holiday.date,
    ),
  );
  const businessDays = [];
  for (
    let day = new Date(month + '-01T00:00:00Z');
    day < nextMonth;
    day.setUTCDate(day.getUTCDate() + 1)
  ) {
    const date = day.toISOString().slice(0, 10);
    if (day.getUTCDay() >= 1 && day.getUTCDay() <= 5 && !holidays.has(date))
      businessDays.push(date);
  }

  for (const employee of employees) {
    const employeeId = employee.id;
    const where = { employeeId };
    const name = employee.firstName + ' ' + employee.lastName;
    const reviewerId = employee.managerId ?? hrId;
    const startDate =
      employee.startDate?.toISOString().slice(0, 10) ?? reference;
    const priorMonthEnd = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0),
    );
    if (
      employee.startDate &&
      employee.startDate <= priorMonthEnd &&
      !(await tx.payslip.findFirst({ where: { ...where, published: true } }))
    ) {
      const priorMonth = prevStart.toISOString().slice(0, 7);
      const phase = await tx.payslip.findUnique({
        where: { employeeId_month: { employeeId, month: priorMonth } },
      });
      if (!phase) {
        const workedDays = countWorkdays(
          employee.startDate > prevStart ? employee.startDate : prevStart,
          priorMonthEnd,
          holidays,
        );
        const periodDays = countWorkdays(prevStart, priorMonthEnd, holidays);
        if (workedDays && periodDays) {
          const ratio = workedDays / periodDays;
          const baseSalary = employee
            .baseSalary!.times(ratio)
            .toDecimalPlaces(2);
          const allowances =
            employee.allowances?.times(ratio).toDecimalPlaces(2) ?? 0;
          const deductions =
            employee.deductions?.times(ratio).toDecimalPlaces(2) ?? 0;
          const netPay = baseSalary.plus(allowances).minus(deductions);
          const batch = await tx.payrollBatch.findUnique({
            where: { month: priorMonth },
          });
          const runId = 'demo-profile-pay-' + employeeId + '-' + priorMonth;
          await tx.pscPayrollRun.create({
            data: {
              id: runId,
              periodYm: priorMonth,
              status: 'paid',
              settlementStatus: 'fully_paid',
              totalAmount: netPay,
              submittedById: hrId,
              submittedAt: priorMonthEnd,
              approvedById: 'emp-01',
              approvedAt: priorMonthEnd,
              paidById: 'emp-06',
              paidAt: priorMonthEnd,
              lines: {
                create: {
                  employeeId,
                  personLabel: name,
                  gross: baseSalary.plus(allowances),
                  netPay,
                },
              },
            },
          });
          await tx.finPayrollPosting.create({
            data: {
              eventId: runId,
              payrollRunId: runId,
              amount: netPay,
              status: 'posted',
              periodYm: priorMonth,
              postedAt: priorMonthEnd,
              postedById: 'emp-06',
            },
          });
          await tx.payslip.create({
            data: {
              employeeId,
              month: priorMonth,
              baseSalary,
              allowances,
              deductions,
              netPay,
              workedDays,
              status: 'published',
              published: true,
              runId,
              payrollBatchId:
                batch?.status === 'published' ? batch.id : undefined,
              createdAt: priorMonthEnd,
            },
          });
        }
      }
    }
    const contract = await tx.employmentContract.findFirst({
      where: {
        ...where,
        status: 'active',
        startDate: { lte: reference },
        OR: [{ endDate: null }, { endDate: { gte: reference } }],
      },
    });
    if (!contract) {
      await tx.employmentContract.createMany({
        data: {
          id: 'demo-contract-' + employeeId,
          ...where,
          title: name + ' · Employment Agreement',
          contractType: 'permanent',
          startDate,
          salary: employee.baseSalary!,
          status: 'active',
          signedAt: new Date(startDate + 'T00:00:00Z'),
          templateId: template.id,
          notes:
            'Fictional employment agreement for the payroll and employee record walkthrough.',
        },
        skipDuplicates: true,
      });
    }

    await seedProfileLeave(
      tx,
      employeeId,
      reviewerId,
      reference,
      annual.id,
      annual.daysPerYear,
      holidays,
    );
    await tx.rosterEntry.createMany({
      data: businessDays
        .filter((date) => date >= startDate)
        .map((date) => ({
          ...where,
          periodId: rosterId,
          date,
          shiftCode: 'WD',
        })),
      skipDuplicates: true,
    });
    await tx.attendanceDay.createMany({
      data: businessDays
        .filter((date) => date >= startDate && date <= reference)
        .map((date) => ({
          ...where,
          date,
          checkIn: new Date(date + 'T01:00:00Z'),
          checkOut: new Date(date + 'T09:00:00Z'),
          hoursWorked: 8,
          status: 'present',
        })),
      skipDuplicates: true,
    });
    await tx.courseEnrollment.createMany({
      data: {
        id: 'demo-training-' + employeeId,
        ...where,
        courseId: course.id,
        status: 'in_progress',
        progress: 50,
        mandatory: true,
        assignedBy: hrId,
        dueDate: lastDay,
      },
      skipDuplicates: true,
    });
    if (
      !(await tx.benefitEnrollment.findFirst({
        where: { ...where, planId: benefit.id },
      }))
    ) {
      await tx.benefitEnrollment.createMany({
        data: {
          id: 'demo-benefit-' + employeeId,
          ...where,
          planId: benefit.id,
          status: 'enrolled',
        },
        skipDuplicates: true,
      });
    }
    if (
      !(await tx.companyAsset.findFirst({
        where: { assignedToId: employeeId, status: 'assigned' },
      }))
    ) {
      await tx.companyAsset.createMany({
        data: {
          id: 'demo-profile-asset-' + employeeId,
          tag: 'DEMO-LAPTOP-' + employeeId,
          name: 'Demo workstation laptop',
          category: 'laptop',
          assignedToId: employeeId,
          status: 'assigned',
          assignCondition: 'Good condition · charger included',
          assignedAt: today,
        },
        skipDuplicates: true,
      });
    }
    await tx.performanceGoal.createMany({
      data: {
        id: 'demo-profile-goal-' + employeeId,
        ...where,
        cycleId,
        title: 'Complete the quarterly handover checklist',
        progress: 60,
        status: 'on_track',
        approvalStatus: 'approved',
        dueDate: lastDay,
      },
      skipDuplicates: true,
    });
    await tx.performanceReview.createMany({
      data: {
        id: 'demo-profile-review-' + employeeId,
        ...where,
        cycleId,
        reviewerId,
        rating: 4,
        selfRating: 4,
        status: 'pending_ack',
        dueDate: lastDay,
        selfComment: 'I documented the team’s handover steps.',
        managerComment:
          'Good progress. Review the checklist together at the next check-in.',
      },
      skipDuplicates: true,
    });
  }
}

async function seedProfileLeave(
  tx: Prisma.TransactionClient,
  employeeId: string,
  reviewerId: string,
  reference: string,
  leaveTypeId: string,
  annualTotal: Prisma.Decimal,
  holidays: Set<string>,
) {
  const id = 'demo-profile-leave-' + employeeId;
  if (await tx.leaveRequest.findUnique({ where: { id } })) return;
  const from = new Date(reference + 'T00:00:00Z');
  for (let offset = 10; offset <= 38; offset++) {
    const day = new Date(from.getTime() + offset * 86_400_000);
    if (
      [0, 6].includes(day.getUTCDay()) ||
      holidays.has(day.toISOString().slice(0, 10))
    )
      continue;
    if (
      await tx.leaveRequest.findFirst({
        where: {
          employeeId,
          startDate: { lte: day },
          endDate: { gte: day },
          status: { in: ['pending', 'approved'] },
        },
      })
    )
      continue;
    const year = day.getUTCFullYear();
    await tx.leaveBalance.createMany({
      data: {
        employeeId,
        leaveTypeId,
        year,
        total: annualTotal,
        remaining: annualTotal,
      },
      skipDuplicates: true,
    });
    const charged = await tx.leaveBalance.updateMany({
      where: { employeeId, leaveTypeId, year, remaining: { gte: 1 } },
      data: { used: { increment: 1 }, remaining: { decrement: 1 } },
    });
    const status = charged.count ? 'approved' : 'rejected';
    const submittedAt = new Date(from.getTime() - 4 * 86_400_000);
    const approval = await tx.approvalRequest.create({
      data: {
        id: id + '-approval',
        type: 'leave',
        relatedType: 'leave_request',
        relatedId: id,
        requesterId: employeeId,
        summary: 'Annual leave · Personal appointment',
        status,
        decidedById: reviewerId,
        decidedAt: from,
        createdAt: submittedAt,
      },
    });
    await tx.leaveRequest.create({
      data: {
        id,
        employeeId,
        leaveTypeId,
        startDate: day,
        endDate: day,
        days: 1,
        reason: 'Personal appointment',
        submittedById: employeeId,
        submittedAt,
        approverId: reviewerId,
        status,
        approvalId: approval.id,
        rejectComment:
          status === 'rejected' ? 'Insufficient available balance' : undefined,
      },
    });
    return;
  }
}

function countWorkdays(start: Date, end: Date, holidays: Set<string>) {
  let count = 0;
  for (
    const date = new Date(start);
    date <= end;
    date.setUTCDate(date.getUTCDate() + 1)
  ) {
    if (
      date.getUTCDay() >= 1 &&
      date.getUTCDay() <= 5 &&
      !holidays.has(date.toISOString().slice(0, 10))
    )
      count++;
  }
  return count;
}
