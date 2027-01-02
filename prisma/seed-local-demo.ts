import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { assertExistingLocalDemo } from './local-demo-target';
import {
  demoReferenceDate,
  seedDemoEmployeeRequests,
  seedDemoHistory,
} from './demo-history';
import { seedDemoModules } from './demo-module-fixtures';

const prisma = new PrismaClient();

async function main() {
  await assertExistingLocalDemo(prisma);
  const reference = demoReferenceDate();
  await seedDemoHistory(
    prisma,
    { hr: 'emp-04', admin: 'emp-01', finance: 'emp-06' },
    reference,
  );
  await seedDemoEmployeeRequests(
    prisma,
    'emp-10',
    'emp-03',
    'emp-04',
    reference,
  );
  await seedDemoModules(prisma, reference);
  console.log('Added PSC HRM walkthrough fixtures to the existing local demo');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
