import { seedDemoPunchLocations } from './demo-punch-locations';
import { seedClientDemoScenarios } from './demo-client-scenarios';
import { seedDemoProfileWorkflows } from './demo-profile-workflows';
import { assertExistingLocalDemo } from './local-demo-target';
import { hash } from 'bcrypt';
import type { Prisma, PrismaClient } from '@prisma/client';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import {
  fillDemoFieldExamples,
  seedDemoProfileDocuments,
} from './demo-field-examples';

export function assertDemoTarget() {
  const target = new URL(process.env.DATABASE_URL ?? '');
  if (
    process.env.NODE_ENV === 'production' ||
    process.env.ALLOW_DEMO_SEED !== 'true' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    !/^\/[a-z0-9_]+_(demo|uat)$/i.test(target.pathname)
  ) {
    throw new Error(
      'Demo seed requires ALLOW_DEMO_SEED=true and a loopback database ending in _demo or _uat',
    );
  }
}

export async function seedDemoModules(prisma: PrismaClient, date: string) {
  if (new URL(process.env.DATABASE_URL ?? '').pathname === '/psc_hr') {
    await assertExistingLocalDemo(prisma);
  } else {
    assertDemoTarget();
  }
  const hr = await prisma.user.findUniqueOrThrow({
    where: { email: 'hr@psc.local' },
  });
  const employee = await prisma.user.findUniqueOrThrow({
    where: { email: 'employee@psc.local' },
  });
  const admin = await prisma.user.findUniqueOrThrow({
    where: { email: 'admin@psc.local' },
  });
  const employeeId = employee.employeeId;
  const hrId = hr.employeeId;
  const adminId = admin.employeeId;
  if (!employeeId || !hrId || !adminId)
    throw new Error('Run the baseline demo seed first');

  const apActors = [
    {
      id: 'demo-ap-checker',
      employeeCode: 'DEMO-AP-CHECK',
      name: 'Sok Lina',
      email: 'ap-checker@psc.local',
    },
    {
      id: 'demo-ap-approver',
      employeeCode: 'DEMO-AP-APPROVE',
      name: 'Chan Vannak',
      email: 'ap-approver@psc.local',
    },
  ];
  const missingActors =
    (await prisma.user.count({
      where: { email: { in: apActors.map((actor) => actor.email) } },
    })) < apActors.length;
  const passwordHash = missingActors
    ? await hash('Password123!', 10)
    : undefined;
  const now = new Date(date + 'T00:00:00Z');
  const later = (days: number) =>
    new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const month = date.slice(0, 7);
  const directory = resolve(process.env.FILE_STORAGE_DIR?.trim() || 'storage');
  await mkdir(directory, { recursive: true });

  const legal = [
    {
      id: 'demo-legal-employment',
      title: 'Employment terms reference',
      text: 'PSC HRM DEMO — Fictional training reference.\n\nSample employment terms: work location, scheduled hours, payroll cycle and authorized approvers. This document is for UAT only.\n',
      published: true,
    },
    {
      id: 'demo-legal-privacy',
      title: 'Employee records and privacy notice',
      text: 'PSC HRM DEMO — Fictional privacy notice.\n\nThis example shows how employees can request a correction to their contact records through HR.\n',
      published: true,
    },
    {
      id: 'demo-legal-review',
      title: 'Workplace documentation handbook · draft',
      text: 'PSC HRM DEMO — Draft for HR review.\n',
      published: false,
    },
  ];

  await prisma.$transaction(
    async (tx) => {
      for (const actor of apActors) {
        if (
          !passwordHash ||
          (await tx.user.findUnique({ where: { email: actor.email } }))
        )
          continue;
        const [lastName, firstName] = actor.name.split(' ');
        await tx.employee.createMany({
          data: {
            id: actor.id,
            employeeCode: actor.employeeCode,
            firstName,
            lastName,
            email: actor.email,
            departmentId: 'dept-finance',
            status: 'active',
          },
          skipDuplicates: true,
        });
        await tx.user.create({
          data: {
            email: actor.email,
            employeeId: actor.id,
            passwordHash,
            roles: { create: [{ role: 'system_admin' }, { role: 'employee' }] },
          },
        });
      }
      for (const doc of legal) {
        const fileId = doc.id + '-file';
        const fileName = doc.id + '.txt';
        const storagePath = resolve(directory, fileName);
        const existing = await tx.storedFile.findUnique({
          where: { id: fileId },
        });
        if (!existing) {
          await writeFile(storagePath, doc.text, { flag: 'w' });
          await tx.storedFile.create({
            data: {
              id: fileId,
              originalName: fileName,
              storedName: fileName,
              storagePath,
              sizeBytes: Buffer.byteLength(doc.text),
              mimeType: 'text/plain',
              docType: 'legal',
              uploadedById: hr.id,
            },
          });
        }
        await tx.policyDocument.createMany({
          data: {
            id: doc.id,
            category: 'legal',
            title: doc.title,
            published: doc.published,
            fileName,
            fileId,
            mimeType: 'text/plain',
            target: 'all',
            uploadedBy: hr.id,
          },
          skipDuplicates: true,
        });
      }
      await seedDemoProfileDocuments(tx, directory, hr.id);
      const policy = await tx.policyDocument.findFirstOrThrow({
        where: { title: 'Code of Conduct', category: 'policy' },
      });
      await tx.policyAcknowledgement.createMany({
        data: [
          { id: 'demo-policy-ack', employeeId, policyId: policy.id },
          { id: 'demo-legal-ack', employeeId, policyId: legal[0].id },
        ],
        skipDuplicates: true,
      });

      await tx.approvalRequest.createMany({
        data: [
          {
            id: 'demo-approval-letter',
            type: 'letter_request',
            relatedType: 'letter_request',
            relatedId: 'demo-letter-pending',
            requesterId: employeeId,
            summary: 'Employment certificate for a visa application',
          },
          {
            id: 'demo-approval-exit',
            type: 'resignation',
            relatedType: 'resignation',
            relatedId: 'demo-resignation',
            requesterId: 'emp-08',
            summary: 'Resignation · relocation',
          },
          {
            id: 'demo-approval-timesheet',
            type: 'timesheet',
            relatedType: 'timesheet',
            relatedId: month + ':company',
            requesterId: hrId,
            summary: 'Company timesheet ' + month,
          },
        ],
        skipDuplicates: true,
      });
      await tx.letterRequest.createMany({
        data: [
          {
            id: 'demo-letter-pending',
            employeeId,
            kind: 'employment_certificate',
            purpose: 'Visa application',
            approvalId: 'demo-approval-letter',
          },
          {
            id: 'demo-letter-ready',
            employeeId,
            kind: 'employment_certificate',
            purpose: 'Rental application',
            status: 'ready',
            approvedAt: now,
          },
        ],
        skipDuplicates: true,
      });
      await tx.resignationRequest.createMany({
        data: {
          id: 'demo-resignation',
          employeeId: 'emp-08',
          lastWorkingDay: later(35),
          reason: 'Relocation',
          approvalId: 'demo-approval-exit',
        },
        skipDuplicates: true,
      });
      await tx.timesheetApproval.createMany({
        data: {
          id: 'demo-timesheet-company',
          month,
          requestedBy: hrId,
          approvalId: 'demo-approval-timesheet',
        },
        skipDuplicates: true,
      });
      await tx.leaveBlackout.createMany({
        data: {
          id: 'demo-blackout-stocktake',
          name: 'Operations stocktake',
          startDate: later(23),
          endDate: later(25),
          departmentIds: ['dept-ops'],
          mode: 'warn',
        },
        skipDuplicates: true,
      });

      const questions = [
        {
          id: 'clarity',
          type: 'rating',
          prompt: 'How clear is your weekly work plan?',
          promptKm: '',
        },
        {
          id: 'notes',
          type: 'text',
          prompt: 'What could improve your workday?',
          promptKm: '',
        },
      ];
      await tx.pulseSurvey.createMany({
        data: [
          {
            id: 'demo-survey-active',
            title: 'Work planning pulse',
            questions,
            openDate: later(-5),
            closeDate: later(25),
            createdBy: hrId,
          },
          {
            id: 'demo-survey-complete',
            title: 'Onboarding feedback pulse',
            questions,
            active: false,
            openDate: later(-45),
            closeDate: later(-15),
            createdBy: hrId,
          },
        ],
        skipDuplicates: true,
      });
      await tx.pulseSurveyParticipation.createMany({
        data: { surveyId: 'demo-survey-complete', employeeId },
        skipDuplicates: true,
      });
      await tx.pulseSurveyResponse.createMany({
        data: {
          id: 'demo-survey-response',
          surveyId: 'demo-survey-complete',
          answers: {
            clarity: 4,
            notes: 'Share the first-week checklist ahead of the start date.',
          },
        },
        skipDuplicates: true,
      });

      await tx.erCase.createMany({
        data: [
          {
            id: 'demo-er-complaint',
            refNo: 'DEMO-ER-001',
            type: 'complaint',
            employeeId,
            subject: 'Shared roster access',
            description:
              'A team member reported that the schedule link was unavailable.',
            assigneeId: hrId,
            dueDate: later(7),
            createdBy: hrId,
          },
          {
            id: 'demo-er-grievance',
            refNo: 'DEMO-ER-002',
            type: 'grievance',
            employeeId: 'emp-08',
            subject: 'Shift assignment review',
            description: 'Request to review how weekend shifts were allocated.',
            assigneeId: hrId,
            dueDate: later(10),
            createdBy: hrId,
          },
          {
            id: 'demo-er-conflict',
            refNo: 'DEMO-ER-003',
            type: 'conflict',
            employeeId: 'emp-09',
            subject: 'Handover responsibilities',
            description: 'Two teams requested a written handover checklist.',
            assigneeId: hrId,
            dueDate: later(14),
            createdBy: hrId,
          },
          {
            id: 'demo-er-disciplinary',
            refNo: 'DEMO-ER-004',
            type: 'disciplinary',
            employeeId: 'emp-08',
            subject: 'Attendance follow-up',
            description:
              'Review missed handover check-ins and document the response.',
            assigneeId: hrId,
            dueDate: later(12),
            createdBy: hrId,
          },
        ],
        skipDuplicates: true,
      });
      const probation = await tx.probationCase.findFirstOrThrow({
        orderBy: { id: 'asc' },
      });
      await tx.probationEvaluation.createMany({
        data: {
          id: 'demo-probation-review',
          caseId: probation.id,
          employeeId: probation.employeeId,
          month: 1,
          type: 'supervisor',
          status: 'draft',
          evaluatorId: hrId,
          comments: 'Review first-month training and handover milestones.',
        },
        skipDuplicates: true,
      });
      await tx.onboardingTraining.createMany({
        data: {
          id: 'demo-orientation',
          caseId: 'onb-case-seed',
          title: 'Workplace systems orientation',
          description:
            'Walk through the directory, time records, and leave requests.',
          scheduledAt: later(5),
          location: 'HQ training room',
          facilitatorId: hrId,
        },
        skipDuplicates: true,
      });
      await tx.orgChartDraft.createMany({
        data: {
          id: 'demo-org-draft',
          name: 'Operations coverage proposal',
          slots: [
            {
              id: 'root',
              parentId: '',
              kind: 'position',
              title: 'Operations Lead',
              employeeName: 'Heng Visal',
              notes: 'Draft for staffing review',
            },
          ],
        },
        skipDuplicates: true,
      });
      await tx.orgChartDraft.updateMany({
        where: {
          id: 'demo-org-draft',
          revision: 1,
          slots: {
            equals: [
              {
                id: 'root',
                parentId: null,
                kind: 'person',
                title: 'Operations Lead',
                employeeName: 'Heng Visal',
                notes: 'Draft for staffing review',
              },
            ],
          },
        },
        data: {
          slots: [
            {
              id: 'root',
              parentId: '',
              kind: 'position',
              title: 'Operations Lead',
              employeeName: 'Heng Visal',
              notes: 'Draft for staffing review',
            },
          ],
        },
      });
      await tx.kpiScorecard.createMany({
        data: { employeeId, month, revision: 1, notes: {}, history: [] },
        skipDuplicates: true,
      });
      await tx.jobRun.createMany({
        data: {
          id: 'demo-job-report',
          queue: 'exports',
          jobName: 'report-export',
          status: 'completed',
          requestedBy: hrId,
          result: { rows: 10 },
          finishedAt: now,
        },
        skipDuplicates: true,
      });
      await fillDemoFieldExamples(tx, date);
      await seedDemoProfileWorkflows(tx, date, hrId);
      await seedDemoPunchLocations(tx, date);
      await seedFinanceCoverage(tx, { date, now, adminId });
      await seedClientDemoScenarios(tx, date);
    },
    { timeout: 20000 },
  );
}

async function seedFinanceCoverage(
  tx: Prisma.TransactionClient,
  { date, now, adminId }: { date: string; now: Date; adminId: string },
) {
  await tx.apSupplier.createMany({
    data: {
      id: 'demo-supplier',
      name: 'Demo Office Supply Co.',
      bankName: 'Demo Bank',
      accountNumber: 'DEMO-ACCOUNT-001',
      accountName: 'Demo Office Supply Co.',
    },
    skipDuplicates: true,
  });
  await tx.apFxRate.createMany({
    data: {
      id: 'demo-fx-khr',
      khrPerUsd: 4100,
      setByEmployeeId: adminId,
      setAt: now,
    },
    skipDuplicates: true,
  });
  await tx.apDocument.createMany({
    data: [
      {
        id: 'demo-ap-to-check',
        docNumber: 'DEMO-AP-002',
        supplier: 'Demo Office Supply Co.',
        purpose: 'Stationery restock',
        amount: 60,
        openBalance: 60,
        status: 'awaiting_checking',
        preparerId: adminId,
      },
      {
        id: 'demo-ap-to-approve',
        docNumber: 'DEMO-AP-005',
        supplier: 'Demo Office Supply Co.',
        purpose: 'Training room supplies',
        amount: 75,
        openBalance: 75,
        status: 'awaiting_approval',
        preparerId: adminId,
        checkerId: 'demo-ap-checker',
        checkedAt: now,
      },
      {
        id: 'demo-ap-ingredient',
        docNumber: 'DEMO-AP-003',
        docType: 'DI-PR',
        supplier: 'Demo Market',
        purpose: 'Staff canteen ingredients',
        amount: 25,
        openBalance: 25,
        preparerId: adminId,
      },
      {
        id: 'demo-ap-paid',
        docNumber: 'DEMO-AP-004',
        supplier: 'Demo Office Supply Co.',
        purpose: 'Printed onboarding materials',
        amount: 50,
        openBalance: 0,
        status: 'paid',
        settlementStatus: 'fully_paid',
        approvedAt: now,
      },
    ],
    skipDuplicates: true,
  });
  await tx.apDocument.updateMany({
    where: {
      id: 'demo-ap-paid',
      status: 'approved',
      settlementStatus: 'fully_paid',
      openBalance: 0,
    },
    data: { status: 'paid' },
  });
  await tx.apLine.createMany({
    data: [
      {
        id: 'demo-ap-base-line',
        documentId: 'ap-doc-seed',
        description: 'Office maintenance',
        amount: 40,
      },
      {
        id: 'demo-ap-to-approve-line',
        documentId: 'demo-ap-to-approve',
        description: 'Training room supplies',
        amount: 75,
      },
      {
        id: 'demo-ap-stationery-line',
        documentId: 'demo-ap-to-check',
        description: 'Paper and binders',
        amount: 60,
      },
      {
        id: 'demo-ap-ingredient-line',
        documentId: 'demo-ap-ingredient',
        description: 'Rice and vegetables',
        amount: 25,
      },
      {
        id: 'demo-ap-paid-line',
        documentId: 'demo-ap-paid',
        description: 'Onboarding materials',
        amount: 50,
      },
    ],
    skipDuplicates: true,
  });
  await tx.apDailyIngredient.createMany({
    data: {
      id: 'demo-ingredient',
      branchId: 'br-hq',
      branchCode: 'HQ',
      purchaseDate: date,
      marketBuyerId: adminId,
      lines: [
        {
          id: 'demo-ingredient-line',
          catalogueItemId: 'ap-cat-rice',
          quantity: 10,
          unitPrice: 2.5,
          currency: 'USD',
          lineTotal: 25,
        },
      ],
      linkedDocumentId: 'demo-ap-ingredient',
      evidenceNote: 'Synthetic demo receipt',
    },
    skipDuplicates: true,
  });
  await tx.apDailyIngredient.updateMany({
    where: {
      id: 'demo-ingredient',
      lines: {
        equals: [
          {
            itemName: 'Rice',
            quantity: 10,
            unit: 'kg',
            amount: 25,
            currency: 'USD',
          },
        ],
      },
    },
    data: {
      lines: [
        {
          id: 'demo-ingredient-line',
          catalogueItemId: 'ap-cat-rice',
          quantity: 10,
          unitPrice: 2.5,
          currency: 'USD',
          lineTotal: 25,
        },
      ],
    },
  });
  await tx.apFund.createMany({
    data: [
      {
        id: 'demo-paid-fund',
        name: 'Demo bank settlement fund',
        balance: 950,
        branchId: 'br-hq',
      },
      {
        id: 'demo-cash-fund',
        name: 'Demo office cash float',
        kind: 'petty_cash',
        balance: 188,
        branchId: 'br-hq',
      },
    ],
    skipDuplicates: true,
  });
  await tx.apPayment.createMany({
    data: {
      id: 'demo-ap-payment',
      paidAt: date,
      method: 'bank_transfer',
      fundId: 'demo-paid-fund',
      sourceAmount: 50,
      transactionRef: 'DEMO-TRANSFER-004',
      recordedById: adminId,
      operationId: 'demo-payment-004',
      allocations: [
        { documentId: 'demo-ap-paid', currency: 'USD', amount: 50 },
      ],
    },
    skipDuplicates: true,
  });
  await tx.apPettyCash.createMany({
    data: {
      id: 'demo-petty-cash',
      reference: 'DEMO-PC-001',
      branchId: 'br-hq',
      paidAt: date,
      amount: 12,
      fundId: 'demo-cash-fund',
      receiptRef: 'DEMO-RC-001',
      description: 'Courier delivery for HR forms',
      recordedById: adminId,
    },
    skipDuplicates: true,
  });
  await tx.integrationEvent.createMany({
    data: {
      eventId: 'demo-ap-approved-event',
      type: 'ap.document.approved',
      sourceId: 'demo-ap-paid',
      payload: { amount: 50, currency: 'USD' },
      status: 'processed',
      processedAt: now,
    },
    skipDuplicates: true,
  });
  await tx.finPeriod.createMany({
    data: {
      id: 'demo-fin-current-period',
      yearMonth: date.slice(0, 7),
      status: 'open',
    },
    skipDuplicates: true,
  });
  await tx.finJournal.createMany({
    data: {
      id: 'demo-fin-journal',
      businessDate: date,
      status: 'posted',
      sourceSystem: 'ap',
      sourceDocumentId: 'demo-ap-paid',
      memo: 'Onboarding materials',
      postedAt: now,
      postedById: adminId,
    },
    skipDuplicates: true,
  });
  await tx.finJournalLine.createMany({
    data: [
      {
        id: 'demo-fin-journal-expense',
        journalId: 'demo-fin-journal',
        accountId: 'fin-acct-5000',
        debit: 50,
      },
      {
        id: 'demo-fin-journal-bank',
        journalId: 'demo-fin-journal',
        accountId: 'fin-acct-1010',
        credit: 50,
      },
    ],
    skipDuplicates: true,
  });
  await tx.finWallet.createMany({
    data: {
      id: 'demo-wallet',
      customerId: 'fin-cust-1',
      purchasedBalance: 70,
      bonusBalance: 5,
    },
    skipDuplicates: true,
  });
  await tx.finWalletMovement.createMany({
    data: [
      {
        id: 'demo-wallet-load',
        walletId: 'demo-wallet',
        type: 'load',
        amount: 100,
        branchId: 'br-hq',
        at: now,
      },
      {
        id: 'demo-wallet-redeem',
        walletId: 'demo-wallet',
        type: 'redeem',
        amount: 30,
        branchId: 'br-hq',
        at: now,
      },
      {
        id: 'demo-wallet-bonus',
        walletId: 'demo-wallet',
        type: 'bonus',
        amount: 5,
        branchId: 'br-hq',
        at: now,
      },
    ],
    skipDuplicates: true,
  });
}
