import { PrismaClient } from '@prisma/client';
import { demoReferenceDate } from './demo-history';
import { seedDemoModules } from './demo-module-fixtures';

const prisma = new PrismaClient();
seedDemoModules(prisma, demoReferenceDate())
  .then(() => console.log('Added missing PSC HRM demo module fixtures'))
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
