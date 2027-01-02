import { Prisma } from '@prisma/client';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';

const profileExamples = [
  { id: 'emp-01', birth: '1983-02-14', level: 10, district: 'Daun Penh' },
  { id: 'emp-02', birth: '1986-04-21', level: 9, district: 'Tuol Kork' },
  { id: 'emp-03', birth: '1988-06-17', level: 7, district: 'Sen Sok' },
  { id: 'emp-04', birth: '1990-08-23', level: 6, district: 'Chamkar Mon' },
  { id: 'emp-05', birth: '1992-10-11', level: 5, district: 'Mean Chey' },
  { id: 'emp-06', birth: '1989-03-25', level: 7, district: 'Tuol Kork' },
  { id: 'emp-07', birth: '1991-05-19', level: 5, district: 'Chbar Ampov' },
  { id: 'emp-08', birth: '1994-07-09', level: 4, district: 'Dangkor' },
  { id: 'emp-09', birth: '1990-09-30', level: 6, district: 'Boeng Keng Kang' },
  { id: 'emp-10', birth: '1998-11-07', level: 3, district: 'Sen Sok' },
  { id: 'emp-11', birth: '1997-03-16', level: 3, district: 'Sen Sok' },
  { id: 'emp-qa-013332', birth: '1999-06-12', level: 3, district: 'Tuol Kork' },
  {
    id: 'demo-ap-checker',
    birth: '1993-04-15',
    level: 4,
    district: 'Daun Penh',
  },
  {
    id: 'demo-ap-approver',
    birth: '1990-10-24',
    level: 5,
    district: 'Chamkar Mon',
  },
];

export const demoProfileIds = profileExamples.map(({ id }) => id);

type ProfileTextField =
  | 'address'
  | 'idNumber'
  | 'bankName'
  | 'bankAccount'
  | 'nssfNumber'
  | 'passportNo'
  | 'visaNo'
  | 'workPermitNo';

export async function fillDemoFieldExamples(
  tx: Prisma.TransactionClient,
  date: string,
) {
  for (const profile of profileExamples) {
    const code = profile.id.startsWith('emp-')
      ? profile.id.slice(-2)
      : profile.id.slice(8).toUpperCase();
    const textExamples: Record<ProfileTextField, string> = {
      passportNo: `DEMO-PASSPORT-${code}`,
      visaNo: `DEMO-VISA-${code}`,
      workPermitNo: `DEMO-PERMIT-${code}`,
      address: `Demo residence ${code}, ${profile.district}, Phnom Penh`,
      idNumber: `DEMO-ID-${code}`,
      bankName: 'PSC Demo Bank',
      bankAccount: `DEMO-BANK-${code}`,
      nssfNumber: `DEMO-NSSF-${code}`,
    };
    for (const field of Object.keys(textExamples) as ProfileTextField[]) {
      await tx.employee.updateMany({
        where: { id: profile.id, OR: [{ [field]: null }, { [field]: '' }] },
        data: { [field]: textExamples[field] },
      });
    }
    await tx.employee.updateMany({
      where: { id: profile.id, dateOfBirth: null },
      data: { dateOfBirth: new Date(profile.birth + 'T00:00:00Z') },
    });
    await tx.employee.updateMany({
      where: { id: profile.id, jobLevel: null },
      data: { jobLevel: profile.level },
    });
    await tx.employee.updateMany({
      where: { id: profile.id, emergencyContact: { equals: Prisma.AnyNull } },
      data: {
        emergencyContact: {
          name: `Demo contact ${code}`,
          relationship: 'Sibling',
          phone: `+855 00 000 ${String(101 + profileExamples.indexOf(profile)).padStart(3, '0')}`,
        },
      },
    });
  }

  const company = { id: 'co-psc' };
  await tx.orgCompany.updateMany({
    where: { ...company, registrationNo: null },
    data: { registrationNo: 'DEMO-REG-PSC' },
  });
  await tx.orgCompany.updateMany({
    where: { ...company, email: null },
    data: { email: 'office@psc.example' },
  });
  await tx.orgCompany.updateMany({
    where: { ...company, phone: null },
    data: { phone: '+855 00 000 001' },
  });
  await tx.orgCompany.updateMany({
    where: { ...company, address: null },
    data: { address: 'Demo office, Daun Penh, Phnom Penh' },
  });
  await tx.orgBranch.updateMany({
    where: { id: 'br-hq', address: null },
    data: { address: 'Demo office, Daun Penh, Phnom Penh' },
  });
  await tx.orgBranch.updateMany({
    where: { id: 'br-hq', managerEmployeeId: null },
    data: { managerEmployeeId: 'emp-02' },
  });

  const contract = {
    employeeId: 'emp-10',
    title: 'Developer Contract',
    startDate: '2022-01-10',
  };
  await tx.employmentContract.updateMany({
    where: { ...contract, notes: null },
    data: {
      notes:
        'Fictional example of a fixed-term developer contract covering HQ support and application development.',
    },
  });

  const job = {
    title: 'Junior Developer',
    departmentId: 'dept-it',
    positionId: 'pos-dev',
  };
  await tx.jobPosting.updateMany({
    where: { ...job, requirements: null },
    data: {
      requirements:
        'Basic TypeScript and SQL. Experience with Git and a small portfolio project.',
    },
  });
  const nextMonth = new Date(date + 'T00:00:00Z');
  nextMonth.setUTCDate(nextMonth.getUTCDate() + 30);
  const upcoming = nextMonth.toISOString().slice(0, 10);
  await tx.jobPosting.updateMany({
    where: { ...job, status: 'open', closingDate: null },
    data: { closingDate: upcoming },
  });

  const candidate = { email: 'sophy.chan@example.com' };
  await tx.candidate.updateMany({
    where: { ...candidate, phone: null },
    data: { phone: '+855 00 000 101' },
  });
  await tx.candidate.updateMany({
    where: { ...candidate, notes: null },
    data: {
      notes:
        'Referral candidate with a small inventory app portfolio. Ask about data validation during screening.',
    },
  });

  const course = { title: 'Workplace Safety Orientation' };
  await tx.course.updateMany({
    where: { ...course, trainer: null },
    data: { trainer: 'PSC Demo Safety Team' },
  });
  await tx.course.updateMany({
    where: { ...course, seats: null },
    data: { seats: 16 },
  });
  await tx.course.updateMany({
    where: { ...course, status: 'published', startDate: null },
    data: { startDate: upcoming },
  });
}

export async function seedDemoProfileDocuments(
  tx: Prisma.TransactionClient,
  directory: string,
  uploadedById: string,
) {
  const personalFiles = [
    { docType: 'id_card', title: 'ID card copy' },
    { docType: 'driving_license', title: 'Driving license' },
    { docType: 'work_permit', title: 'Work permit' },
  ];
  const employees = await tx.employee.findMany({
    where: { id: { in: demoProfileIds } },
    select: { id: true },
  });
  for (const { id: employeeId } of employees) {
    for (const { docType, title } of personalFiles) {
      const id = `demo-${employeeId}-${docType}`;
      if (await tx.storedFile.findUnique({ where: { id } })) continue;
      const storedName = id + '.txt';
      const storagePath = resolve(directory, storedName);
      const body = `PSC HRM demo only. Fictional ${title} example for ${employeeId}. This is not an identity document.\n`;
      await writeFile(storagePath, body);
      await tx.storedFile.create({
        data: {
          id,
          employeeId,
          originalName: title + ' · demo.txt',
          storedName,
          storagePath,
          sizeBytes: Buffer.byteLength(body),
          mimeType: 'text/plain',
          docType,
          visibility: 'employee_visible',
          uploadedById,
        },
      });
    }
  }
}
