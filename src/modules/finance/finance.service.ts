import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { todayInPhnomPenh } from '../../common/dates';
import { PrismaService } from '../../common/prisma/prisma.service';
import { money } from './money';

@Injectable()
export class FinanceService {
  constructor(private readonly prisma: PrismaService) {}

  async summary() {
    const cashAccounts = await this.prisma.finAccount.findMany({
      where: { type: { in: ['cash', 'bank'] } },
      select: { id: true },
    });
    const cashIds = cashAccounts.map((account) => account.id);
    const currentPeriodYm = todayInPhnomPenh().slice(0, 7);

    const [
      payrollDrafts,
      payrollPosted,
      apProposalsDraft,
      apProposalsPaid,
      openAp,
      unpaidPayrollAccrual,
      openInvoices,
    ] = await Promise.all([
      this.prisma.finPayrollPosting.count({ where: { status: 'draft' } }),
      this.prisma.finPayrollPosting.count({ where: { status: 'posted' } }),
      this.prisma.finApPaymentProposal.count({ where: { status: 'draft' } }),
      this.prisma.finApPaymentProposal.count({ where: { status: 'paid' } }),
      this.prisma.apDocument.aggregate({
        where: { status: { in: ['approved', 'awaiting_approval', 'awaiting_checking'] } },
        _sum: { openBalance: true },
      }),
      // Unpaid accrual for the current period only (exclude already-paid runs)
      this.prisma.pscPayrollRun.aggregate({
        where: {
          status: 'md_approved',
          periodYm: currentPeriodYm,
        },
        _sum: { totalAmount: true },
      }),
      this.prisma.finInvoice.findMany({
        where: { status: { in: ['posted', 'partial'] } },
        select: {
          gross: true,
          receipts: {
            where: { confirmationStatus: 'confirmed' },
            select: { amount: true, confirmedAmount: true },
          },
        },
      }),
    ]);

    let cashOnHand = 0;
    if (cashIds.length) {
      const cashAgg = await this.prisma.finJournalLine.aggregate({
        where: {
          accountId: { in: cashIds },
          journal: { status: 'posted' },
        },
        _sum: { debit: true, credit: true },
      });
      cashOnHand = money(
        Number(cashAgg._sum.debit ?? 0) - Number(cashAgg._sum.credit ?? 0),
      );
    }

    let receivables = 0;
    for (const invoice of openInvoices) {
      const confirmed = invoice.receipts.reduce(
        (sum, receipt) =>
          sum + Number(receipt.confirmedAmount ?? receipt.amount),
        0,
      );
      receivables += Math.max(0, Number(invoice.gross) - confirmed);
    }
    receivables = money(receivables);

    const payablesOpen = money(openAp._sum.openBalance ?? 0);
    const payrollAccrual = money(unpaidPayrollAccrual._sum.totalAmount ?? 0);

    return {
      currency: 'USD',
      /** Computed from live AP open balances */
      payablesOpen,
      /** Unpaid MD-approved PSC runs for the current period (YYYY-MM) */
      payrollAccrual,
      draftPayrollPostings: payrollDrafts,
      postedPayrollPostings: payrollPosted,
      draftApPaymentProposals: apProposalsDraft,
      paidApPaymentProposals: apProposalsPaid,
      /** Posted cash/bank journal lines (debit − credit) */
      cashOnHand,
      /** Posted/partial invoice gross minus confirmed receipts */
      receivables,
      notes:
        'cashOnHand is posted journal activity on accounts typed cash or bank. receivables is open invoice gross minus confirmed receipts. payablesOpen is live AP open balance. payrollAccrual is unpaid md_approved runs for the current period only.',
    };
  }

  async payrollPostings(status?: string) {
    const rows = await this.prisma.finPayrollPosting.findMany({
      where: status ? { status } : undefined,
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((r) => ({
      ...r,
      amount: Number(r.amount),
      postedAt: r.postedAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async apPaymentProposals(status?: string) {
    const rows = await this.prisma.finApPaymentProposal.findMany({
      where: status ? { status } : undefined,
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((r) => ({
      ...r,
      amount: Number(r.amount),
      postedAt: r.postedAt?.toISOString() ?? null,
      paidAt: r.paidAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  events() {
    return this.prisma.integrationEvent.findMany({
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async postPayrollPosting(id: string, actorId?: string) {
    const row = await this.prisma.finPayrollPosting.findUnique({
      where: { id },
    });
    if (!row) throw new NotFoundException('Payroll posting not found');
    if (row.status !== 'draft') {
      throw new BadRequestException(`Cannot post from status ${row.status}`);
    }
    const claimed = await this.prisma.finPayrollPosting.updateMany({
      where: { id, status: 'draft' },
      data: {
        status: 'posted',
        postedAt: new Date(),
        postedById: actorId,
      },
    });
    if (claimed.count !== 1) {
      throw new ConflictException('Payroll posting is no longer draft');
    }
    return this.prisma.finPayrollPosting.findUniqueOrThrow({ where: { id } });
  }

  async voidPayrollPosting(id: string) {
    const row = await this.prisma.finPayrollPosting.findUnique({
      where: { id },
    });
    if (!row) throw new NotFoundException('Payroll posting not found');
    if (row.status === 'void') {
      throw new BadRequestException('Already void');
    }
    if (row.status !== 'draft') {
      throw new BadRequestException('Posted payroll records cannot be voided');
    }
    const claimed = await this.prisma.finPayrollPosting.updateMany({
      where: { id, status: 'draft' },
      data: { status: 'void' },
    });
    if (claimed.count !== 1) {
      throw new ConflictException('Payroll posting is no longer draft');
    }
    return this.prisma.finPayrollPosting.findUniqueOrThrow({ where: { id } });
  }

  async postApProposal(id: string, actorId?: string) {
    const row = await this.prisma.finApPaymentProposal.findUnique({
      where: { id },
    });
    if (!row) throw new NotFoundException('AP payment proposal not found');
    if (row.status !== 'draft') {
      throw new BadRequestException(`Cannot post from status ${row.status}`);
    }
    const claimed = await this.prisma.finApPaymentProposal.updateMany({
      where: { id, status: 'draft' },
      data: {
        status: 'posted',
        postedAt: new Date(),
        postedById: actorId,
      },
    });
    if (claimed.count !== 1) {
      throw new ConflictException('AP payment proposal is no longer draft');
    }
    return this.prisma.finApPaymentProposal.findUniqueOrThrow({ where: { id } });
  }

  async markApProposalPaid(id: string) {
    const row = await this.prisma.finApPaymentProposal.findUnique({
      where: { id },
    });
    if (!row) throw new NotFoundException('AP payment proposal not found');
    if (row.status !== 'posted') {
      throw new BadRequestException(`Cannot mark paid from ${row.status}`);
    }
    const claimed = await this.prisma.finApPaymentProposal.updateMany({
      where: { id, status: 'posted' },
      data: {
        status: 'paid',
        paidAt: new Date(),
        postedAt: row.postedAt ?? new Date(),
      },
    });
    if (claimed.count !== 1) {
      throw new ConflictException('AP payment proposal is no longer posted');
    }
    return this.prisma.finApPaymentProposal.findUniqueOrThrow({ where: { id } });
  }
}
