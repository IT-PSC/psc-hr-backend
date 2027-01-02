import type { PrismaClient } from '@prisma/client';

export async function assertExistingLocalDemo(prisma: PrismaClient) {
  const target = new URL(process.env.DATABASE_URL ?? '');
  if (
    process.env.NODE_ENV === 'production' ||
    process.env.ALLOW_DEMO_SEED !== 'true' ||
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    target.port !== '5434' ||
    target.pathname !== '/psc_hr'
  ) {
    throw new Error(
      'This backfill requires explicit opt-in and the local psc_hr development database on port 5434',
    );
  }

  const expectedLogins = [
    ['admin@psc.local', 'emp-01'],
    ['manager@psc.local', 'emp-03'],
    ['hr@psc.local', 'emp-04'],
    ['finance@psc.local', 'emp-06'],
    ['employee@psc.local', 'emp-10'],
  ] as const;
  const users = await prisma.user.findMany({
    where: { email: { in: expectedLogins.map(([email]) => email) } },
    select: { id: true, email: true, employeeId: true },
  });
  if (
    !expectedLogins.every(([email, employeeId]) =>
      users.some(
        (user) => user.email === email && user.employeeId === employeeId,
      ),
    )
  ) {
    throw new Error('The database does not match the PSC demo account layout');
  }

  const ids = Array.from({ length: 10 }, (_, index) =>
    String(index + 1).padStart(2, '0'),
  );
  const matchingProfiles = await prisma.employee.count({
    where: {
      OR: ids.map((suffix) => ({
        id: 'emp-' + suffix,
        employeeCode: 'PSC-0' + suffix,
      })),
    },
  });
  if (matchingProfiles !== ids.length) {
    throw new Error(
      'The database does not contain the original ten PSC demo employee records',
    );
  }
}
