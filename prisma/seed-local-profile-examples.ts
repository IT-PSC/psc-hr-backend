import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { assertExistingLocalDemo } from './local-demo-target';
import { demoReferenceDate } from './demo-history';
import {
  fillDemoFieldExamples,
  seedDemoProfileDocuments,
} from './demo-field-examples';

const prisma = new PrismaClient();

async function main() {
  await assertExistingLocalDemo(prisma);
  const hr = await prisma.user.findUniqueOrThrow({
    where: { email: 'hr@psc.local' },
  });
  const directory = resolve(process.env.FILE_STORAGE_DIR?.trim() || 'storage');
  await mkdir(directory, { recursive: true });
  await prisma.$transaction(async (tx) => {
    await fillDemoFieldExamples(tx, demoReferenceDate());
    await seedDemoProfileDocuments(tx, directory, hr.id);
  });
  console.log(
    'Added missing examples to the ten existing local PSC demo profiles',
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
