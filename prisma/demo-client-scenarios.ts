import type { Prisma } from '@prisma/client';

export async function seedClientDemoScenarios(
  tx: Prisma.TransactionClient,
  reference: string,
) {
  const now = new Date(reference + 'T00:00:00Z');
  const dateAfter = (days: number) =>
    new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const job = await tx.jobPosting.findFirstOrThrow({
    where: { title: 'Junior Developer', departmentId: 'dept-it' },
    orderBy: { id: 'asc' },
  });
  await tx.candidate.createMany({
    data: {
      id: 'demo-client-candidate-ready',
      jobId: job.id,
      firstName: 'Dara',
      lastName: 'Vann',
      email: 'dara.vann@demo.example',
      phone: '+855 00 000 201',
      stage: 'offer',
      offerStatus: 'accepted',
      offerSalary: 720,
      offerStartDate: dateAfter(14),
      source: 'referral',
      rating: 4,
      notes:
        'Accepted the Junior Developer offer. Ready for the hire and onboarding walkthrough.',
    },
    skipDuplicates: true,
  });
  await tx.interview.createMany({
    data: {
      id: 'demo-client-candidate-interview',
      candidateId: 'demo-client-candidate-ready',
      interviewerId: 'emp-03',
      scheduledAt: new Date(dateAfter(-4) + 'T03:00:00Z'),
      mode: 'onsite',
      status: 'completed',
      score: 4,
      feedback:
        'Clear technical walkthrough and suitable experience for the support rotation.',
    },
    skipDuplicates: true,
  });

  const cycleId = 'demo-client-offboarding-ready';
  await tx.offboardingCase.upsert({
    where: { id: cycleId },
    update: {},
    create: {
      id: cycleId,
      employeeId: 'emp-09',
      startDate: dateAfter(-2),
      lastWorkingDay: dateAfter(20),
      status: 'in_progress',
      progressPercent: 0,
      tasks: {
        create: [
          {
            id: cycleId + '-handover',
            label: 'Approve handover checklist',
            ownerRole: 'manager',
            kind: 'handover',
          },
          {
            id: cycleId + '-asset',
            label: 'Confirm equipment return',
            ownerRole: 'hr',
            kind: 'asset_return',
          },
          {
            id: cycleId + '-exit',
            label: 'Record exit interview',
            ownerRole: 'hr',
            kind: 'exit_interview',
          },
        ],
      },
    },
  });
  await tx.resignationRequest.createMany({
    data: {
      id: 'demo-client-exit-approved',
      employeeId: 'emp-09',
      reason: 'Relocation',
      lastWorkingDay: dateAfter(20),
      status: 'approved',
      offboardingCaseId: cycleId,
    },
    skipDuplicates: true,
  });

  const payroll = [
    {
      id: 'demo-client-payroll-draft',
      status: 'draft',
      notes: 'Client walkthrough · ready for HR submission',
    },
    {
      id: 'demo-client-payroll-md',
      status: 'awaiting_md_approval',
      notes: 'Client walkthrough · ready for MD decision',
    },
    {
      id: 'demo-client-payroll-release',
      status: 'md_approved',
      notes: 'Client walkthrough · verified and ready for Finance release',
    },
  ];
  const amount = 1000;
  const currentMonth = reference.slice(0, 7);
  const periodYm = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1),
  )
    .toISOString()
    .slice(0, 7);
  for (const item of payroll) {
    const submitted = item.status !== 'draft';
    const release = item.status === 'md_approved';
    const moved = await tx.pscPayrollRun.updateMany({
      where: {
        id: item.id,
        notes: item.notes,
        status: item.status,
        periodYm: currentMonth,
      },
      data: { periodYm },
    });
    if (moved.count && release) {
      await tx.finPayrollPosting.updateMany({
        where: {
          id: 'demo-client-payroll-release-posting',
          periodYm: currentMonth,
          status: 'draft',
        },
        data: { periodYm },
      });
    }
    await tx.pscPayrollRun.upsert({
      where: { id: item.id },
      update: {},
      create: {
        ...item,
        periodYm,
        totalAmount: amount,
        submittedById: submitted ? 'emp-04' : undefined,
        submittedAt: submitted ? now : undefined,
        approvedById: release ? 'emp-01' : undefined,
        approvedAt: release ? now : undefined,
        financePreparedById: release ? 'demo-ap-checker' : undefined,
        financePreparedAt: release ? now : undefined,
        financeVerifiedById: release ? 'demo-ap-approver' : undefined,
        financeVerifiedAt: release ? now : undefined,
        bankFileGeneratedAt: release ? now : undefined,
        lines: {
          create: {
            employeeId: 'emp-10',
            personLabel: 'Ouk Chenda',
            gross: 1050,
            employeeTax: 50,
            netPay: amount,
          },
        },
      },
    });
  }
  await tx.finPayrollPosting.createMany({
    data: {
      id: 'demo-client-payroll-release-posting',
      eventId: 'payroll.psc.approved:demo-client-payroll-release',
      payrollRunId: 'demo-client-payroll-release',
      amount,
      periodYm,
      status: 'draft',
    },
    skipDuplicates: true,
  });

  const apId = 'demo-client-ap-ready-to-pay';
  await tx.apDocument.upsert({
    where: { id: apId },
    update: {},
    create: {
      id: apId,
      docNumber: 'DEMO-AP-006',
      supplier: 'Demo Office Supply Co.',
      purpose: 'Approved client walkthrough payment',
      amount: 45,
      openBalance: 45,
      status: 'approved',
      preparerId: 'emp-01',
      checkerId: 'demo-ap-checker',
      approverId: 'demo-ap-approver',
      checkedAt: now,
      approvedAt: now,
      lines: { create: { description: 'Orientation supplies', amount: 45 } },
    },
  });
  await tx.finApPaymentProposal.createMany({
    data: {
      id: apId + '-proposal',
      eventId: 'ap.document.approved:' + apId,
      apDocumentId: apId,
      amount: 45,
    },
    skipDuplicates: true,
  });
}
