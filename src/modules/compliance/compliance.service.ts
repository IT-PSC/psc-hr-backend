import { Injectable, NotFoundException } from '@nestjs/common';
import { dateKeyInPhnomPenh, daysBetween, todayInPhnomPenh } from '../../common/dates';
import { PrismaService } from '../../common/prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import {
  COMPLIANCE_ALERT_DAYS,
  daysLabel,
  deriveRegisterStatus,
  gapStatusFromDays,
} from './compliance-status';
import {
  CreateComplianceItemDto,
  UpdateComplianceItemDto,
} from './dto/compliance.dto';

const ACTIVE = ['active', 'probation', 'on_leave'];
const DATE_CATEGORIES = new Set([
  'register',
  'document',
  'contract',
  'probation',
]);

type Gap = {
  id: string;
  title: string;
  titleKm: string;
  category: string;
  status: 'overdue' | 'due' | 'upcoming';
  link: string;
  detail: string;
  dueDate?: string;
  daysRemaining?: number;
};

@Injectable()
export class ComplianceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(status?: string, category?: string) {
    await this.refreshRegisterStatuses();
    const rows = await this.prisma.complianceItem.findMany({
      where: {
        status: status || undefined,
        category: category || undefined,
      },
      orderBy: [{ dueDate: 'asc' }, { title: 'asc' }],
    });
    return { items: rows.map((row) => this.map(row)) };
  }

  async create(dto: CreateComplianceItemDto) {
    const today = todayInPhnomPenh();
    const dueDate = dto.dueDate?.slice(0, 10) || null;
    const status = deriveRegisterStatus(dueDate, dto.status, today);
    const row = await this.prisma.complianceItem.create({
      data: {
        title: dto.title.trim(),
        titleKm: dto.titleKm,
        category: dto.category,
        dueDate,
        status,
      },
    });
    await this.notifyDueAlerts().catch(() => undefined);
    return this.map(row);
  }

  async update(id: string, dto: UpdateComplianceItemDto) {
    const existing = await this.prisma.complianceItem.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Compliance item not found');
    const today = todayInPhnomPenh();
    const dueDate =
      dto.dueDate === undefined
        ? existing.dueDate
        : dto.dueDate?.slice(0, 10) || null;
    const requested = dto.status ?? existing.status;
    const status = deriveRegisterStatus(dueDate, requested, today);
    const row = await this.prisma.complianceItem.update({
      where: { id },
      data: {
        title: dto.title?.trim(),
        titleKm: dto.titleKm,
        category: dto.category,
        dueDate,
        status,
      },
    });
    await this.notifyDueAlerts().catch(() => undefined);
    return this.map(row);
  }

  async remove(id: string) {
    const existing = await this.prisma.complianceItem.findUnique({
      where: { id },
    });
    if (!existing) throw new NotFoundException('Compliance item not found');
    await this.prisma.complianceItem.delete({ where: { id } });
    return { id, deleted: true };
  }

  async liveGaps() {
    await this.refreshRegisterStatuses();
    const today = todayInPhnomPenh();
    const [employees, contracts, files, probation, policies, acks, register] =
      await Promise.all([
        this.prisma.employee.findMany({
          where: { status: { in: ACTIVE } },
          select: {
            id: true,
            employeeCode: true,
            firstName: true,
            lastName: true,
            nssfNumber: true,
          },
        }),
        this.prisma.employmentContract.findMany({
          where: { status: { in: ['active', 'pending_signature'] } },
          select: {
            id: true,
            employeeId: true,
            title: true,
            endDate: true,
            status: true,
          },
        }),
        this.prisma.storedFile.findMany({
          where: { deletedAt: null, expiryDate: { not: null } },
          select: {
            id: true,
            employeeId: true,
            originalName: true,
            expiryDate: true,
          },
        }),
        this.prisma.probationCase.findMany({
          where: { status: { in: ['pending_eval', 'active', 'extended'] } },
          select: { id: true, employeeId: true, endDate: true, status: true },
        }),
        this.prisma.policyDocument.findMany({
          where: { published: true },
          select: { id: true, title: true, titleKm: true },
        }),
        this.prisma.policyAcknowledgement.findMany({
          select: { policyId: true, employeeId: true },
        }),
        this.prisma.complianceItem.findMany({
          where: { status: { not: 'completed' } },
        }),
      ]);

    const nameOf = new Map(
      employees.map((employee) => [
        employee.id,
        `${employee.firstName} ${employee.lastName}`.trim(),
      ]),
    );
    const activeIds = new Set(employees.map((employee) => employee.id));
    const gaps: Gap[] = [];

    for (const item of register) {
      if (!item.dueDate) continue;
      const days = daysBetween(today, item.dueDate.slice(0, 10));
      if (days > COMPLIANCE_ALERT_DAYS) continue;
      const status = gapStatusFromDays(days);
      gaps.push({
        id: `register-${item.id}`,
        title:
          days < 0
            ? `Register overdue: ${item.title}`
            : `Register due: ${item.title}`,
        titleKm:
          days < 0
            ? `បញ្ជីហួសកំណត់: ${item.titleKm || item.title}`
            : `បញ្ជីដល់កំណត់: ${item.titleKm || item.title}`,
        category: 'register',
        status,
        link: '/compliance',
        detail: `${item.dueDate} · ${daysLabel(days)}`,
        dueDate: item.dueDate,
        daysRemaining: days,
      });
    }

    for (const file of files) {
      if (!file.expiryDate || !file.employeeId || !activeIds.has(file.employeeId)) {
        continue;
      }
      const expiry = dateKeyInPhnomPenh(file.expiryDate);
      const days = daysBetween(today, expiry);
      if (days > COMPLIANCE_ALERT_DAYS) continue;
      const name = nameOf.get(file.employeeId) ?? file.employeeId;
      gaps.push({
        id: `doc-${file.id}`,
        title:
          days < 0
            ? `Expired document: ${file.originalName}`
            : `Document expiring: ${file.originalName}`,
        titleKm:
          days < 0
            ? `ឯកសារផុតកំណត់: ${file.originalName}`
            : `ឯកសារជិតផុតកំណត់: ${file.originalName}`,
        category: 'document',
        status: gapStatusFromDays(days),
        link: `/employees/${file.employeeId}`,
        detail: `${name} · ${expiry} · ${daysLabel(days)}`,
        dueDate: expiry,
        daysRemaining: days,
      });
    }

    for (const contract of contracts) {
      if (!contract.endDate || !activeIds.has(contract.employeeId)) continue;
      const days = daysBetween(today, contract.endDate.slice(0, 10));
      if (days > COMPLIANCE_ALERT_DAYS) continue;
      const name = nameOf.get(contract.employeeId) ?? contract.employeeId;
      gaps.push({
        id: `contract-exp-${contract.id}`,
        title:
          days < 0
            ? `Contract expired: ${name}`
            : `Contract expiring: ${name}`,
        titleKm:
          days < 0
            ? `កិច្ចសន្យាផុតកំណត់: ${name}`
            : `កិច្ចសន្យាជិតផុតកំណត់: ${name}`,
        category: 'contract',
        status: gapStatusFromDays(days),
        link: `/employees/${contract.employeeId}`,
        detail: `${contract.title} · ${contract.endDate} · ${daysLabel(days)}`,
        dueDate: contract.endDate,
        daysRemaining: days,
      });
    }

    const covered = new Set(
      contracts
        .filter(
          (contract) =>
            !contract.endDate || contract.endDate >= today,
        )
        .map((contract) => contract.employeeId),
    );
    for (const employee of employees) {
      if (covered.has(employee.id)) continue;
      const name = nameOf.get(employee.id) ?? employee.id;
      gaps.push({
        id: `contract-${employee.id}`,
        title: `Missing contract: ${name}`,
        titleKm: `ខ្វះកិច្ចសន្យា: ${name}`,
        category: 'contract',
        status: 'due',
        link: `/employees/${employee.id}`,
        detail: employee.employeeCode,
      });
    }

    for (const item of probation) {
      if (!activeIds.has(item.employeeId)) continue;
      const days = daysBetween(today, item.endDate.slice(0, 10));
      if (days > 14) continue;
      const name = nameOf.get(item.employeeId) ?? item.employeeId;
      gaps.push({
        id: `probation-${item.id}`,
        title:
          days < 0
            ? `Probation overdue: ${name}`
            : `Probation ending: ${name}`,
        titleKm:
          days < 0
            ? `សាកល្បងហួសកំណត់: ${name}`
            : `សាកល្បងជិតបញ្ចប់: ${name}`,
        category: 'probation',
        status: gapStatusFromDays(days),
        link: '/probation',
        detail: `${item.endDate} · ${daysLabel(days)}`,
        dueDate: item.endDate,
        daysRemaining: days,
      });
    }

    for (const employee of employees) {
      if (employee.nssfNumber?.trim()) continue;
      const name = nameOf.get(employee.id) ?? employee.id;
      gaps.push({
        id: `nssf-${employee.id}`,
        title: `Missing NSSF number: ${name}`,
        titleKm: `ខ្វះលេខ NSSF: ${name}`,
        category: 'nssf',
        status: 'upcoming',
        link: `/employees/${employee.id}`,
        detail: employee.employeeCode,
      });
    }

    const ackKey = new Set(
      acks.map((ack) => `${ack.policyId}:${ack.employeeId}`),
    );
    for (const policy of policies) {
      for (const employee of employees) {
        if (ackKey.has(`${policy.id}:${employee.id}`)) continue;
        gaps.push({
          id: `policy-${policy.id}-${employee.id}`,
          title: `Unsigned policy: ${policy.title}`,
          titleKm: `មិនទាន់ទទួលស្គាល់: ${policy.titleKm || policy.title}`,
          category: 'policy',
          status: 'due',
          link: '/policies',
          detail: nameOf.get(employee.id) ?? employee.employeeCode,
        });
      }
    }

    const rank = { overdue: 0, due: 1, upcoming: 2 };
    gaps.sort((a, b) => {
      const dateA = DATE_CATEGORIES.has(a.category) && a.dueDate ? 0 : 1;
      const dateB = DATE_CATEGORIES.has(b.category) && b.dueDate ? 0 : 1;
      if (dateA !== dateB) return dateA - dateB;
      const statusDiff = rank[a.status] - rank[b.status];
      if (statusDiff) return statusDiff;
      return (a.daysRemaining ?? 999) - (b.daysRemaining ?? 999);
    });
    const items = gaps.slice(0, 120);
    return {
      generatedAt: new Date().toISOString(),
      today,
      total: gaps.length,
      returned: items.length,
      overdue: gaps.filter((gap) => gap.status === 'overdue').length,
      dueSoon: gaps.filter(
        (gap) => DATE_CATEGORIES.has(gap.category) && gap.status === 'due',
      ).length,
      expiring: gaps.filter(
        (gap) =>
          DATE_CATEGORIES.has(gap.category) &&
          gap.daysRemaining != null &&
          gap.daysRemaining >= 0 &&
          gap.daysRemaining <= COMPLIANCE_ALERT_DAYS,
      ).length,
      items,
    };
  }

  async notifyDueAlerts() {
    await this.refreshRegisterStatuses();
    const gaps = await this.liveGaps();
    const alerts = gaps.items.filter(
      (gap) =>
        DATE_CATEGORIES.has(gap.category) &&
        gap.dueDate &&
        (gap.status === 'overdue' || gap.status === 'due' || (gap.daysRemaining ?? 99) <= COMPLIANCE_ALERT_DAYS),
    );
    if (!alerts.length) return { sent: 0 };
    const recipients = await this.complianceRecipients();
    let sent = 0;
    for (const userId of recipients) {
      for (const gap of alerts) {
        await this.notifications.createInternal({
          userId,
          dedupKey: `compliance:${gap.id}:${gap.status}:${gap.dueDate}`,
          title: gap.title,
          titleKm: gap.titleKm,
          message: gap.detail,
          messageKm: gap.detail,
          type: gap.status === 'overdue' ? 'warning' : 'info',
          link: '/compliance',
          meta: {
            source: 'compliance',
            gapId: gap.id,
            dueDate: gap.dueDate,
            daysRemaining: gap.daysRemaining,
          },
        });
        sent += 1;
      }
    }
    return { sent };
  }

  private async refreshRegisterStatuses() {
    const today = todayInPhnomPenh();
    const rows = await this.prisma.complianceItem.findMany({
      where: { status: { not: 'completed' } },
      select: { id: true, dueDate: true, status: true },
    });
    for (const row of rows) {
      const next = deriveRegisterStatus(row.dueDate, row.status, today);
      if (next === row.status) continue;
      await this.prisma.complianceItem.update({
        where: { id: row.id },
        data: { status: next },
      });
    }
  }

  private async complianceRecipients() {
    const users = await this.prisma.user.findMany({
      where: {
        active: true,
        roles: { some: { role: { in: ['hr', 'system_admin'] } } },
      },
      select: { id: true },
    });
    return users.map((user) => user.id);
  }

  private map(row: {
    id: string;
    title: string;
    titleKm: string | null;
    category: string;
    dueDate: string | null;
    status: string;
    createdAt: Date;
    updatedAt: Date;
  }) {
    return {
      id: row.id,
      title: row.title,
      titleKm: row.titleKm,
      category: row.category,
      dueDate: row.dueDate,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  }
}
