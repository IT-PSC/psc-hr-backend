import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  EVENT_AP_DOCUMENT_APPROVED,
  IntegrationEventsService,
} from '../../common/events/integration-events.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { FinanceBridgeService } from '../finance/finance-bridge.service';
import { money, rethrowUnique } from '../finance/money';
import {
  ApLineDto,
  CreateApDocumentDto,
  RecordApPaymentDto,
} from './dto/ap.dto';

type ApAllocation = {
  documentId: string;
  currency: string;
  amount: number;
};

@Injectable()
export class AccountsPayableService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: IntegrationEventsService,
    private readonly financeBridge: FinanceBridgeService,
  ) {}

  private map(
    doc: Prisma.ApDocumentGetPayload<{ include: { lines: true } }>,
  ) {
    return {
      id: doc.id,
      docNumber: doc.docNumber,
      docType: doc.docType,
      type: doc.docType,
      supplier: doc.supplier,
      purpose: doc.purpose,
      currency: doc.currency,
      amount: Number(doc.amount),
      openBalance: Number(doc.openBalance),
      status: doc.status,
      settlementStatus: doc.settlementStatus,
      preparerId: doc.preparerId,
      checkerId: doc.checkerId,
      approverId: doc.approverId,
      checkedAt: doc.checkedAt?.toISOString() ?? null,
      approvedAt: doc.approvedAt?.toISOString() ?? null,
      returnReason: doc.returnReason,
      revision: doc.revision,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
      lines: doc.lines.map((l) => ({
        id: l.id,
        description: l.description,
        category: l.category,
        currency: l.currency,
        amount: Number(l.amount),
        invoiceRef: l.invoiceRef,
        invoiceDate: l.invoiceDate?.toISOString().slice(0, 10) ?? null,
      })),
    };
  }

  private sumLines(lines: ApLineDto[]): number {
    return Math.round(lines.reduce((s, l) => s + Number(l.amount), 0) * 100) / 100;
  }

  async requests(status?: string) {
    const rows = await this.prisma.apDocument.findMany({
      where: status ? { status } : undefined,
      include: { lines: true },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((r) => this.map(r));
  }

  async getOne(id: string) {
    const doc = await this.prisma.apDocument.findUnique({
      where: { id },
      include: { lines: true },
    });
    if (!doc) throw new NotFoundException('A/P document not found');
    return this.map(doc);
  }

  async createDraft(input: CreateApDocumentDto, preparerId?: string) {
    const lines = input.lines ?? [];
    const amount =
      input.amount ?? (lines.length ? this.sumLines(lines) : 0);
    if (amount <= 0) {
      throw new BadRequestException('amount or lines required');
    }
    const doc = await this.prisma.apDocument.create({
      data: {
        docNumber: input.docNumber,
        docType: input.docType ?? 'PR',
        supplier: input.supplier,
        purpose: input.purpose,
        amount,
        openBalance: amount,
        currency: input.currency ?? 'USD',
        status: 'draft',
        settlementStatus: 'unpaid',
        preparerId,
        lines: lines.length
          ? {
              create: lines.map((l) => ({
                description: l.description,
                category: l.category,
                currency: l.currency ?? input.currency ?? 'USD',
                amount: l.amount,
                invoiceRef: l.invoiceRef,
                invoiceDate: l.invoiceDate
                  ? new Date(l.invoiceDate)
                  : undefined,
              })),
            }
          : undefined,
      },
      include: { lines: true },
    });
    return this.map(doc);
  }

  async submit(id: string) {
    const doc = await this.require(id);
    if (doc.status !== 'draft' && doc.status !== 'returned') {
      throw new BadRequestException(`Cannot submit from ${doc.status}`);
    }
    return this.map(
      await this.prisma.apDocument.update({
        where: { id },
        data: {
          status: 'awaiting_checking',
          returnReason: null,
          revision: doc.status === 'returned' ? doc.revision + 1 : doc.revision,
        },
        include: { lines: true },
      }),
    );
  }

  async check(id: string, checkerId?: string) {
    const doc = await this.require(id);
    if (doc.status !== 'awaiting_checking') {
      throw new BadRequestException(`Cannot check from ${doc.status}`);
    }
    if (checkerId && doc.preparerId && checkerId === doc.preparerId) {
      throw new BadRequestException('Preparer cannot check their own request');
    }
    const claimed = await this.prisma.apDocument.updateMany({
      where: { id, status: 'awaiting_checking' },
      data: {
        status: 'awaiting_approval',
        checkerId,
        checkedAt: new Date(),
      },
    });
    if (claimed.count !== 1) {
      throw new ConflictException('A/P document is no longer awaiting checking');
    }
    return this.map(await this.require(id));
  }

  async returnDoc(id: string, reason?: string) {
    const doc = await this.require(id);
    if (
      doc.status !== 'awaiting_checking' &&
      doc.status !== 'awaiting_approval'
    ) {
      throw new BadRequestException(`Cannot return from ${doc.status}`);
    }
    return this.map(
      await this.prisma.apDocument.update({
        where: { id },
        data: {
          status: 'returned',
          returnReason: reason,
          revision: doc.revision + 1,
        },
        include: { lines: true },
      }),
    );
  }

  async cancel(id: string) {
    const doc = await this.require(id);
    if (!['draft', 'returned', 'awaiting_checking'].includes(doc.status)) {
      throw new BadRequestException(`Cannot cancel from ${doc.status}`);
    }
    return this.map(
      await this.prisma.apDocument.update({
        where: { id },
        data: { status: 'cancelled' },
        include: { lines: true },
      }),
    );
  }

  async approve(docId: string, actorId?: string) {
    const doc = await this.prisma.apDocument.findUnique({
      where: { id: docId },
      include: { lines: true },
    });
    if (!doc) throw new NotFoundException('A/P document not found');
    if (doc.status === 'approved' || doc.status === 'paid') {
      throw new BadRequestException(`Document already ${doc.status}`);
    }
    if (doc.status !== 'awaiting_approval') {
      throw new BadRequestException(
        `Cannot approve from status ${doc.status}`,
      );
    }
    if (actorId && doc.preparerId && actorId === doc.preparerId) {
      throw new BadRequestException('Preparer cannot approve their own request');
    }
    if (actorId && doc.checkerId && actorId === doc.checkerId) {
      throw new BadRequestException('Checker cannot approve the same request');
    }

    const claimed = await this.prisma.apDocument.updateMany({
      where: { id: docId, status: 'awaiting_approval' },
      data: {
        status: 'approved',
        approvedAt: new Date(),
        approverId: actorId,
      },
    });
    if (claimed.count !== 1) {
      throw new ConflictException('A/P document is no longer awaiting approval');
    }
    const updated = await this.prisma.apDocument.findUniqueOrThrow({
      where: { id: docId },
      include: { lines: true },
    });

    if (doc.currency === 'USD' && Number(doc.openBalance) > 0) {
      const eventId = `ap.document.approved:${docId}`;
      const event = await this.events.emit(
        eventId,
        EVENT_AP_DOCUMENT_APPROVED,
        docId,
        {
          apDocumentId: docId,
          amount: Number(doc.openBalance),
          currency: doc.currency,
          actorId: actorId ?? null,
        },
      );
      await this.financeBridge.handleApApproved(event.eventId, {
        apDocumentId: docId,
        amount: Number(doc.openBalance),
        currency: doc.currency,
      });
      return { document: this.map(updated), eventId };
    }

    return { document: this.map(updated), eventId: null };
  }

  async markPaid(id: string) {
    const doc = await this.require(id);
    if (doc.status !== 'approved') {
      throw new BadRequestException('Only approved documents can be paid');
    }
    const claimed = await this.prisma.apDocument.updateMany({
      where: { id, status: 'approved' },
      data: {
        status: 'paid',
        settlementStatus: 'fully_paid',
        openBalance: 0,
      },
    });
    if (claimed.count !== 1) {
      throw new ConflictException('A/P document is no longer approved');
    }
    return this.map(await this.require(id));
  }

  // ── Payment ledger ────────────────────────────────────────────

  async listPayments(reversed?: string) {
    const where =
      reversed === 'true'
        ? { reversed: true }
        : reversed === 'false'
          ? { reversed: false }
          : undefined;
    const rows = await this.prisma.apPayment.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return { items: rows.map((row) => this.mapPayment(row)) };
  }

  async getPayment(id: string) {
    const row = await this.prisma.apPayment.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('A/P payment not found');
    return this.mapPayment(row);
  }

  async recordPayment(dto: RecordApPaymentDto, recordedById?: string) {
    if (!dto.allocations?.length) {
      throw new BadRequestException('Select at least one allocation');
    }

    const duplicate = await this.prisma.apPayment.findUnique({
      where: { operationId: dto.operationId },
    });
    if (duplicate && !duplicate.reversed) {
      throw new ConflictException(
        'Duplicate payment operation — already recorded',
      );
    }

    const docIds = [...new Set(dto.allocations.map((a) => a.documentId))];
    const docs = await this.prisma.apDocument.findMany({
      where: { id: { in: docIds } },
      include: { lines: true },
    });
    if (docs.length !== docIds.length) {
      throw new BadRequestException('Allocation references missing request');
    }
    for (const doc of docs) {
      if (doc.status !== 'approved') {
        throw new BadRequestException(
          `${doc.docNumber} is not approved (status=${doc.status})`,
        );
      }
    }

    const fund = await this.prisma.apFund.findUnique({
      where: { id: dto.fundId },
    });
    if (!fund || !fund.active) {
      throw new NotFoundException('Fund not found or inactive');
    }
    if (fund.currency !== dto.sourceCurrency) {
      throw new BadRequestException('Fund currency must match source currency');
    }
    if (money(fund.balance) < money(dto.sourceAmount)) {
      throw new BadRequestException('Insufficient fund balance');
    }

    const allocSum =
      Math.round(
        dto.allocations.reduce((s, a) => s + money(a.amount), 0) * 100,
      ) / 100;
    if (Math.abs(allocSum - money(dto.sourceAmount)) > 0.01) {
      throw new BadRequestException(
        'Allocation total must equal source amount',
      );
    }

    for (const alloc of dto.allocations) {
      const doc = docs.find((d) => d.id === alloc.documentId)!;
      if (alloc.currency !== doc.currency) {
        throw new BadRequestException(
          `Allocation currency must match document currency (${doc.docNumber})`,
        );
      }
      if (money(alloc.amount) > money(doc.openBalance) + 0.001) {
        throw new BadRequestException(
          `Over-allocation on ${doc.docNumber}`,
        );
      }
    }

    const allocations: ApAllocation[] = dto.allocations.map((a) => ({
      documentId: a.documentId,
      currency: a.currency,
      amount: money(a.amount),
    }));

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const payment = await tx.apPayment.create({
          data: {
            paidAt: dto.paidAt,
            method: dto.method,
            fundId: dto.fundId,
            sourceCurrency: dto.sourceCurrency,
            sourceAmount: money(dto.sourceAmount),
            fxRateUsed: dto.fxRateUsed ?? 4100,
            transactionRef:
              dto.transactionRef?.trim() || `TRX-${Date.now()}`,
            recordedById,
            allocations: allocations as unknown as Prisma.InputJsonValue,
            operationId: dto.operationId,
          },
        });

        const fundClaim = await tx.apFund.updateMany({
          where: {
            id: dto.fundId,
            active: true,
            balance: { gte: money(dto.sourceAmount) },
          },
          data: { balance: { decrement: money(dto.sourceAmount) } },
        });
        if (fundClaim.count !== 1) {
          throw new BadRequestException('Insufficient fund balance');
        }

        const updatedDocs = [];
        for (const alloc of allocations) {
          const live = await tx.apDocument.findUnique({
            where: { id: alloc.documentId },
            include: { lines: true },
          });
          if (!live || live.status !== 'approved') {
            throw new ConflictException('Allocation document is no longer approved');
          }
          const claimed = await tx.apDocument.updateMany({
            where: {
              id: live.id,
              status: 'approved',
              openBalance: { gte: alloc.amount },
            },
            data: { openBalance: { decrement: alloc.amount } },
          });
          if (claimed.count !== 1) {
            throw new ConflictException(`Over-allocation on ${live.docNumber}`);
          }
          const fresh = await tx.apDocument.findUniqueOrThrow({
            where: { id: live.id },
            include: { lines: true },
          });
          const nextOpen = money(fresh.openBalance);
          const settlementStatus =
            nextOpen <= 0
              ? 'fully_paid'
              : nextOpen < money(fresh.amount)
                ? 'partially_paid'
                : 'unpaid';
          const updated = await tx.apDocument.update({
            where: { id: fresh.id },
            data: {
              settlementStatus,
              status: nextOpen <= 0 ? 'paid' : fresh.status,
            },
            include: { lines: true },
          });
          updatedDocs.push(updated);
        }

        return { payment, updatedDocs };
      });

      return {
        payment: this.mapPayment(result.payment),
        documents: result.updatedDocs.map((d) => this.map(d)),
      };
    } catch (error) {
      rethrowUnique(error, 'Duplicate payment operation — already recorded');
    }
  }

  async reversePayment(id: string, reason: string, actorId?: string) {
    if (!reason?.trim()) {
      throw new BadRequestException('Reversal reason is required');
    }
    const pay = await this.prisma.apPayment.findUnique({ where: { id } });
    if (!pay) throw new NotFoundException('A/P payment not found');
    if (pay.reversed) {
      throw new BadRequestException('Payment already reversed');
    }

    const allocations = this.parseAllocations(pay.allocations);
    const fund = await this.prisma.apFund.findUnique({
      where: { id: pay.fundId },
    });
    if (!fund) throw new NotFoundException('Fund not found');

    const result = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.apPayment.updateMany({
        where: { id, reversed: false },
        data: {
          reversed: true,
          reverseReason: reason.trim(),
          reversedAt: new Date(),
          reversedById: actorId,
        },
      });
      if (claimed.count !== 1) {
        throw new ConflictException('Payment already reversed');
      }
      const payment = await tx.apPayment.findUniqueOrThrow({ where: { id } });

      await tx.apFund.update({
        where: { id: pay.fundId },
        data: { balance: { increment: money(pay.sourceAmount) } },
      });

      const updatedDocs = [];
      for (const alloc of allocations) {
        const doc = await tx.apDocument.findUnique({
          where: { id: alloc.documentId },
          include: { lines: true },
        });
        if (!doc) continue;
        const nextOpen = Math.min(
          money(doc.amount),
          Math.round((money(doc.openBalance) + alloc.amount) * 100) / 100,
        );
        const settlementStatus =
          nextOpen <= 0
            ? 'fully_paid'
            : nextOpen < money(doc.amount)
              ? 'partially_paid'
              : 'unpaid';
        const updated = await tx.apDocument.update({
          where: { id: doc.id },
          data: {
            openBalance: nextOpen,
            settlementStatus,
            status:
              doc.status === 'paid' && settlementStatus !== 'fully_paid'
                ? 'approved'
                : doc.status,
          },
          include: { lines: true },
        });
        updatedDocs.push(updated);
      }

      return { payment, updatedDocs };
    });

    return {
      payment: this.mapPayment(result.payment),
      documents: result.updatedDocs.map((d) => this.map(d)),
    };
  }

  private parseAllocations(value: Prisma.JsonValue): ApAllocation[] {
    if (!Array.isArray(value)) return [];
    return value
      .map((row) => {
        if (!row || typeof row !== 'object') return null;
        const r = row as Record<string, unknown>;
        const documentId = String(r.documentId ?? '');
        const currency = String(r.currency ?? 'USD');
        const amount = money(r.amount);
        if (!documentId || !(amount > 0)) return null;
        return { documentId, currency, amount };
      })
      .filter((a): a is ApAllocation => a != null);
  }

  private mapPayment(row: {
    id: string;
    paidAt: string;
    method: string;
    fundId: string;
    sourceCurrency: string;
    sourceAmount: Prisma.Decimal | number;
    fxRateUsed: Prisma.Decimal | number;
    transactionRef: string;
    recordedById: string | null;
    allocations: Prisma.JsonValue;
    reversed: boolean;
    reverseReason: string | null;
    reversedAt: Date | null;
    reversedById: string | null;
    operationId: string;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: row.id,
      paidAt: row.paidAt,
      method: row.method,
      fundId: row.fundId,
      sourceCurrency: row.sourceCurrency,
      sourceAmount: money(row.sourceAmount),
      fxRateUsed: Number(row.fxRateUsed),
      transactionRef: row.transactionRef,
      recordedById: row.recordedById,
      allocations: this.parseAllocations(row.allocations),
      reversed: row.reversed,
      reverseReason: row.reverseReason,
      reversedAt: row.reversedAt?.toISOString() ?? null,
      reversedById: row.reversedById,
      operationId: row.operationId,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }

  private async require(id: string) {
    const doc = await this.prisma.apDocument.findUnique({
      where: { id },
      include: { lines: true },
    });
    if (!doc) throw new NotFoundException('A/P document not found');
    return doc;
  }
}
