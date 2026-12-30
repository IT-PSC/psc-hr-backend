import { ForbiddenException } from '@nestjs/common';
import type { PrismaService } from './prisma/prisma.service';

function ymd(value: string | Date): string {
  if (typeof value === 'string') return value.slice(0, 10);
  return value.toISOString().slice(0, 10);
}

function monthsBetween(start: string, end: string): string[] {
  const months: string[] = [];
  let year = Number(start.slice(0, 4));
  let month = Number(start.slice(5, 7));
  const endYear = Number(end.slice(0, 4));
  const endMonth = Number(end.slice(5, 7));
  while (year < endYear || (year === endYear && month <= endMonth)) {
    months.push(`${year}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

export async function assertSalaryPeriodOpen(
  prisma: PrismaService,
  date: string | Date,
) {
  const periodYm = ymd(date).slice(0, 7);
  const locked = await prisma.pscPayrollRun.findFirst({
    where: { periodYm, status: { in: ['md_approved', 'paid'] } },
    select: { id: true, periodYm: true },
  });
  if (locked) {
    throw new ForbiddenException(
      `Salary period ${periodYm} is locked after payroll approval. Create an adjustment for the next cycle.`,
    );
  }
}

export async function assertSalaryPeriodRangeOpen(
  prisma: PrismaService,
  start: string | Date,
  end: string | Date,
) {
  for (const periodYm of monthsBetween(ymd(start), ymd(end))) {
    await assertSalaryPeriodOpen(prisma, `${periodYm}-01`);
  }
}
