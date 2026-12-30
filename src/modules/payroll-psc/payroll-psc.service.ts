import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  EVENT_PAYROLL_PSC_APPROVED,
  IntegrationEventsService,
} from '../../common/events/integration-events.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { FinanceBridgeService } from '../finance/finance-bridge.service';
import {
  CreatePayrollRunDto,
  PayrollLineDto,
} from './dto/payroll.dto';

const EDITABLE = new Set(['draft', 'returned']);
const SUBMITTABLE = new Set(['draft', 'returned']);
const APPROVABLE = new Set(['awaiting_md_approval', 'submitted']);

@Injectable()
export class PayrollPscService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: IntegrationEventsService,
    private readonly financeBridge: FinanceBridgeService,
  ) {}

  private mapRun(
    run: Prisma.PscPayrollRunGetPayload<{ include: { lines: true } }>,
  ) {
    const lines = run.lines.map((l) => ({
      id: l.id,
      runId: l.runId,
      employeeId: l.employeeId,
      personLabel: l.personLabel,
      taxOnly: l.taxOnly,
      gross: Number(l.gross),
      employeeTax: Number(l.employeeTax),
      companyTax: Number(l.companyTax),
      netPay: Number(l.netPay),
      snapshot: l.snapshot,
    }));
    return {
      id: run.id,
      periodYm: run.periodYm,
      month: run.periodYm,
      status: run.status,
      settlementStatus: run.settlementStatus,
      currency: run.currency,
      totalAmount: Number(run.totalAmount),
      branchCode: run.branchCode,
      revision: run.revision,
      notes: run.notes,
      submittedAt: run.submittedAt?.toISOString() ?? null,
      submittedById: run.submittedById,
      approvedAt: run.approvedAt?.toISOString() ?? null,
      approvedById: run.approvedById,
      paidAt: run.paidAt?.toISOString() ?? null,
      paidById: run.paidById,
      financePreparedById: run.financePreparedById,
      financePreparedAt: run.financePreparedAt?.toISOString() ?? null,
      financeVerifiedById: run.financeVerifiedById,
      financeVerifiedAt: run.financeVerifiedAt?.toISOString() ?? null,
      bankFileGeneratedAt: run.bankFileGeneratedAt?.toISOString() ?? null,
      createdAt: run.createdAt.toISOString(),
      updatedAt: run.updatedAt.toISOString(),
      lines,
    };
  }

  private sumNet(lines: PayrollLineDto[]): number {
    return Math.round(lines.reduce((s, l) => s + Number(l.netPay), 0) * 100) / 100;
  }

  async runs(status?: string) {
    const rows = await this.prisma.pscPayrollRun.findMany({
      where: status ? { status } : undefined,
      include: { lines: true },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((r) => this.mapRun(r));
  }

  async getRun(id: string) {
    const run = await this.prisma.pscPayrollRun.findUnique({
      where: { id },
      include: { lines: true },
    });
    if (!run) throw new NotFoundException('Payroll run not found');
    return this.mapRun(run);
  }

  private audit(action: string, runId: string, actorId?: string, detail?: string) {
    return this.prisma.auditLog.create({
      data: { module: 'payroll', action, targetId: runId, actorId, detail },
    });
  }

  private async submitterId(run: { id: string; submittedById: string | null }) {
    if (run.submittedById) return run.submittedById;
    const log = await this.prisma.auditLog.findFirst({
      where: { module: 'payroll', action: 'submit', targetId: run.id },
      orderBy: { createdAt: 'desc' },
    });
    return log?.actorId ?? null;
  }

  private denySameActor(
    actorId: string | undefined,
    otherId: string | null | undefined,
    message: string,
  ) {
    if (actorId && otherId && actorId === otherId) {
      throw new ForbiddenException(message);
    }
  }

  async createDraft(dto: CreatePayrollRunDto, actorId?: string) {
    const lines = dto.lines ?? [];
    const totalAmount =
      dto.totalAmount ?? (lines.length ? this.sumNet(lines) : 0);
    const run = await this.prisma.pscPayrollRun.create({
      data: {
        periodYm: dto.periodYm,
        totalAmount,
        status: 'draft',
        settlementStatus: 'unpaid',
        currency: 'USD',
        branchCode: dto.branchCode,
        notes: dto.notes,
        lines: lines.length
          ? {
              create: lines.map((l) => ({
                employeeId: l.employeeId,
                personLabel: l.personLabel,
                taxOnly: l.taxOnly ?? false,
                gross: l.gross,
                employeeTax: l.employeeTax,
                companyTax: l.companyTax,
                netPay: l.netPay,
                snapshot: (l.snapshot as Prisma.InputJsonValue) ?? undefined,
              })),
            }
          : undefined,
      },
      include: { lines: true },
    });
    await this.audit('create', run.id, actorId, `${run.periodYm}, total ${totalAmount}`);
    return this.mapRun(run);
  }

  async replaceLines(runId: string, lines: PayrollLineDto[], actorId?: string) {
    const run = await this.prisma.pscPayrollRun.findUnique({
      where: { id: runId },
    });
    if (!run) throw new NotFoundException('Payroll run not found');
    if (!EDITABLE.has(run.status)) {
      throw new BadRequestException(`Cannot edit lines in status ${run.status}`);
    }
    const totalAmount = this.sumNet(lines);
    const updated = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.pscPayrollRun.updateMany({
        where: { id: runId, status: { in: [...EDITABLE] } },
        data: {
          totalAmount,
          revision: run.revision + 1,
          status: run.status === 'returned' ? 'draft' : run.status,
        },
      });
      if (claimed.count !== 1) {
        throw new ConflictException('Payroll run is no longer editable');
      }
      await tx.pscPayrollLine.deleteMany({ where: { runId } });
      await tx.pscPayrollLine.createMany({
        data: lines.map((l) => ({
          runId,
          employeeId: l.employeeId,
          personLabel: l.personLabel,
          taxOnly: l.taxOnly ?? false,
          gross: l.gross,
          employeeTax: l.employeeTax,
          companyTax: l.companyTax,
          netPay: l.netPay,
          snapshot: (l.snapshot as Prisma.InputJsonValue) ?? undefined,
        })),
      });
      return tx.pscPayrollRun.findUniqueOrThrow({
        where: { id: runId },
        include: { lines: true },
      });
    });
    await this.audit('lines_replaced', runId, actorId, `${lines.length} lines, total ${totalAmount}`);
    return this.mapRun(updated);
  }

  async submit(runId: string, actorId?: string) {
    const run = await this.prisma.pscPayrollRun.findUnique({
      where: { id: runId },
      include: { lines: true },
    });
    if (!run) throw new NotFoundException('Payroll run not found');
    if (!SUBMITTABLE.has(run.status)) {
      throw new BadRequestException(`Cannot submit from status ${run.status}`);
    }
    if (run.lines.length === 0 && Number(run.totalAmount) <= 0) {
      throw new BadRequestException('Add lines or totalAmount before submit');
    }
    const claimed = await this.prisma.pscPayrollRun.updateMany({
      where: { id: runId, status: { in: [...SUBMITTABLE] } },
      data: {
        status: 'awaiting_md_approval',
        submittedAt: new Date(),
        submittedById: actorId,
      },
    });
    if (claimed.count !== 1) {
      throw new ConflictException('Payroll run is no longer submittable');
    }
    const updated = await this.prisma.pscPayrollRun.findUniqueOrThrow({
      where: { id: runId },
      include: { lines: true },
    });
    await this.audit('submit', runId, actorId, `${updated.periodYm} submitted for MD approval`);
    return this.mapRun(updated);
  }

  async returnRun(runId: string, note?: string, actorId?: string) {
    const run = await this.prisma.pscPayrollRun.findUnique({
      where: { id: runId },
      include: { lines: true },
    });
    if (!run) throw new NotFoundException('Payroll run not found');
    if (run.status !== 'awaiting_md_approval' && run.status !== 'submitted') {
      throw new BadRequestException(`Cannot return from status ${run.status}`);
    }
    const claimed = await this.prisma.pscPayrollRun.updateMany({
      where: {
        id: runId,
        status: { in: ['awaiting_md_approval', 'submitted'] },
      },
      data: {
        status: 'returned',
        notes: note ?? run.notes,
        revision: run.revision + 1,
      },
    });
    if (claimed.count !== 1) {
      throw new ConflictException('Payroll run is no longer awaiting approval');
    }
    const updated = await this.prisma.pscPayrollRun.findUniqueOrThrow({
      where: { id: runId },
      include: { lines: true },
    });
    await this.audit('return', runId, actorId, note);
    return this.mapRun(updated);
  }

  async approveMd(runId: string, actorId?: string) {
    const run = await this.prisma.pscPayrollRun.findUnique({
      where: { id: runId },
      include: { lines: true },
    });
    if (!run) throw new NotFoundException('Payroll run not found');
    if (run.status === 'md_approved' || run.status === 'paid') {
      throw new BadRequestException(`Run already ${run.status}`);
    }
    if (!APPROVABLE.has(run.status)) {
      throw new BadRequestException(
        `Run must be awaiting_md_approval (got ${run.status})`,
      );
    }

    this.denySameActor(
      actorId,
      await this.submitterId(run),
      'Submitter cannot MD-approve the same payroll run',
    );

    const amount =
      run.lines.length > 0
        ? run.lines.reduce((s, l) => s + Number(l.netPay), 0)
        : Number(run.totalAmount);

    const claimed = await this.prisma.pscPayrollRun.updateMany({
      where: { id: runId, status: { in: [...APPROVABLE] } },
      data: {
        status: 'md_approved',
        approvedAt: new Date(),
        approvedById: actorId,
        totalAmount: amount,
      },
    });
    if (claimed.count !== 1) {
      throw new ConflictException('Payroll run is no longer awaiting MD approval');
    }
    const updated = await this.prisma.pscPayrollRun.findUniqueOrThrow({
      where: { id: runId },
      include: { lines: true },
    });

    await this.audit('md_approve', runId, actorId, `${run.periodYm}, total ${amount}`);

    const eventId = `payroll.psc.approved:${runId}`;
    const event = await this.events.emit(
      eventId,
      EVENT_PAYROLL_PSC_APPROVED,
      runId,
      {
        payrollRunId: runId,
        periodYm: run.periodYm,
        amount,
        currency: run.currency,
        actorId: actorId ?? null,
      },
    );

    await this.financeBridge.handlePayrollApproved(event.eventId, {
      payrollRunId: runId,
      amount,
      currency: run.currency,
      periodYm: run.periodYm,
    });

    return { run: this.mapRun(updated), eventId };
  }

  private assertFinanceActor(roles: string[]) {
    if (!roles.includes('finance_manager') && !roles.includes('system_admin')) {
      throw new ForbiddenException('Only Finance can confirm payroll payment');
    }
  }

  async preparePayment(runId: string, actorId?: string, roles: string[] = []) {
    this.assertFinanceActor(roles);
    const run = await this.prisma.pscPayrollRun.findUnique({ where: { id: runId } });
    if (!run) throw new NotFoundException('Payroll run not found');
    if (run.status !== 'md_approved') {
      throw new BadRequestException('Only md_approved runs can be prepared for payment');
    }
    const updated = await this.prisma.pscPayrollRun.update({
      where: { id: runId },
      data: {
        financePreparedById: actorId,
        financePreparedAt: new Date(),
        financeVerifiedById: null,
        financeVerifiedAt: null,
      },
      include: { lines: true },
    });
    await this.audit('finance_prepare', runId, actorId, run.periodYm);
    return this.mapRun(updated);
  }

  async verifyPayment(runId: string, actorId?: string, roles: string[] = []) {
    this.assertFinanceActor(roles);
    const run = await this.prisma.pscPayrollRun.findUnique({ where: { id: runId } });
    if (!run) throw new NotFoundException('Payroll run not found');
    if (run.status !== 'md_approved') {
      throw new BadRequestException('Only md_approved runs can be verified');
    }
    if (!run.financePreparedById) {
      throw new BadRequestException('Prepare the payment batch before verification');
    }
    this.denySameActor(
      actorId,
      run.financePreparedById,
      'Preparer cannot verify the same payroll payment',
    );
    const updated = await this.prisma.pscPayrollRun.update({
      where: { id: runId },
      data: {
        financeVerifiedById: actorId,
        financeVerifiedAt: new Date(),
      },
      include: { lines: true },
    });
    await this.audit('finance_verify', runId, actorId, run.periodYm);
    return this.mapRun(updated);
  }

  async recordBankFile(runId: string, actorId?: string, roles: string[] = []) {
    this.assertFinanceActor(roles);
    const run = await this.prisma.pscPayrollRun.findUnique({ where: { id: runId } });
    if (!run) throw new NotFoundException('Payroll run not found');
    if (run.status !== 'md_approved' && run.status !== 'paid') {
      throw new BadRequestException('Bank file can be recorded only after MD approval');
    }
    if (!run.financeVerifiedById) {
      throw new BadRequestException('Verify the batch before generating a bank file');
    }
    const updated = await this.prisma.pscPayrollRun.update({
      where: { id: runId },
      data: { bankFileGeneratedAt: new Date() },
      include: { lines: true },
    });
    await this.audit('bank_file', runId, actorId, run.periodYm);
    return this.mapRun(updated);
  }

  async markPaid(runId: string, actorId?: string, roles: string[] = []) {
    this.assertFinanceActor(roles);
    const run = await this.prisma.pscPayrollRun.findUnique({
      where: { id: runId },
      include: { lines: true },
    });
    if (!run) throw new NotFoundException('Payroll run not found');
    if (run.status === 'paid') {
      throw new BadRequestException('Run already paid');
    }
    if (run.status !== 'md_approved') {
      throw new BadRequestException('Only md_approved runs can be marked paid');
    }
    if (!run.financeVerifiedById) {
      throw new BadRequestException('Finance must verify the batch before payment');
    }
    this.denySameActor(
      actorId,
      run.financePreparedById,
      'Preparer cannot release the same payroll payment',
    );
    this.denySameActor(
      actorId,
      run.approvedById,
      'MD approver cannot confirm payroll payment',
    );
    this.denySameActor(
      actorId,
      await this.submitterId(run),
      'Submitter cannot confirm payroll payment',
    );
    const claimed = await this.prisma.pscPayrollRun.updateMany({
      where: { id: runId, status: 'md_approved' },
      data: {
        status: 'paid',
        settlementStatus: 'fully_paid',
        paidAt: new Date(),
        paidById: actorId,
      },
    });
    if (claimed.count !== 1) {
      throw new ConflictException('Payroll run is no longer awaiting payment');
    }
    const updated = await this.prisma.pscPayrollRun.findUniqueOrThrow({
      where: { id: runId },
      include: { lines: true },
    });
    await this.audit('mark_paid', runId, actorId, `${updated.periodYm}, total ${Number(updated.totalAmount)}`);
    return this.mapRun(updated);
  }
}
