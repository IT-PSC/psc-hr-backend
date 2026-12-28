import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { can, filterByScope, getScope } from '../../common/roles/can';
import { presentEmployeeRecord } from '../../common/roles/employee-directory-privacy';
import type { CurrentUser, JwtPayload, Module } from '../../common/roles/types';
import { FilesService } from '../files/files.service';
import { NotificationsService } from '../notifications/notifications.service';
import { loadAuthUser } from '../auth/load-auth-user';
import {
  EXPORT_TYPES,
  isExportType,
  toCsv,
  type ExportType,
} from './export-csv';

export { EXPORT_TYPES, csvCell, isExportType, toCsv } from './export-csv';

const TYPE_MODULE: Record<ExportType, Module> = {
  employees: 'employees',
  leave: 'leave',
  attendance: 'attendance',
  payroll: 'payroll',
  payslips: 'payslip',
};

const ROW_CAP = 2000;

@Injectable()
export class ExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
    private readonly notifications: NotificationsService,
  ) {}

  private toCurrentUser(payload: JwtPayload): CurrentUser {
    return {
      employeeId: payload.employeeId ?? '',
      roles: payload.roles ?? [],
      departmentId: payload.departmentId,
      teamIds: payload.teamIds,
    };
  }

  async run(input: {
    type: string;
    requestedBy: string;
    filters?: Record<string, unknown>;
  }) {
    if (!isExportType(input.type)) {
      throw new BadRequestException(
        `Unsupported export type. Use ${EXPORT_TYPES.join(', ')}.`,
      );
    }

    const payload = await loadAuthUser(this.prisma, input.requestedBy);
    const user = this.toCurrentUser(payload);
    if (!can(user, 'reports', 'export')) {
      throw new ForbiddenException('Missing permission: reports:export');
    }

    const module = TYPE_MODULE[input.type];
    const viewAction = input.type === 'employees' && can(user, 'employees', 'export')
      ? 'export'
      : 'view';
    if (!can(user, module, viewAction) && !can(user, module, 'view')) {
      throw new ForbiddenException(`Missing permission: ${module}:view`);
    }

    const filters = input.filters ?? {};
    const requestedEmployeeId =
      typeof filters.employeeId === 'string' ? filters.employeeId : undefined;
    if (requestedEmployeeId) {
      await this.assertEmployeeInExportScope(
        user,
        module,
        viewAction === 'export' && can(user, module, 'export') ? 'export' : 'view',
        requestedEmployeeId,
      );
    }

    const csv = await this.buildCsv(input.type, user, payload, filters);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `export-${input.type}-${stamp}.csv`;
    const stored = await this.files.storeGenerated({
      originalName: fileName,
      mimeType: 'text/csv',
      buffer: Buffer.from(csv, 'utf8'),
      uploadedById: payload.sub,
      employeeId: payload.employeeId ?? undefined,
      docType: 'export',
      visibility: 'hr_only',
    });

    await this.prisma.auditLog.create({
      data: {
        module: 'reports',
        action: 'export',
        actorId: payload.employeeId ?? payload.sub,
        targetId: stored.id,
        detail: `${input.type}; scope=${getScope(user, 'reports', 'export') ?? 'none'}; rows generated`,
      },
    });

    await this.notifications.createInternal({
      userId: payload.sub,
      title: `Export ready: ${input.type}`,
      titleKm: `នាំចេញរួចរាល់៖ ${input.type}`,
      message: `Your ${input.type} export is ready to download.`,
      messageKm: `ការនាំចេញ ${input.type} របស់អ្នករួចរាល់ហើយ។`,
      type: 'success',
      link: `/files/${stored.id}`,
      meta: { fileId: stored.id, exportType: input.type },
    });

    return { fileId: stored.id, fileName, type: input.type };
  }

  private async assertEmployeeInExportScope(
    user: CurrentUser,
    module: Module,
    action: 'view' | 'export',
    employeeId: string,
  ) {
    const employee = await this.prisma.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, departmentId: true, managerId: true },
    });
    if (
      !employee ||
      !can(user, module, action, {
        employeeId: employee.id,
        departmentId: employee.departmentId ?? undefined,
        managerId: employee.managerId,
      })
    ) {
      throw new ForbiddenException('Cannot export this employee record');
    }
  }

  private async scopedEmployees(user: CurrentUser, action: 'view' | 'export') {
    const rows = await this.prisma.employee.findMany({
      include: { department: true, position: true },
      orderBy: { employeeCode: 'asc' },
      take: ROW_CAP,
    });
    const mapped = rows.map((e) => ({
      id: e.id,
      employeeId: e.id,
      employeeCode: e.employeeCode,
      firstName: e.firstName,
      lastName: e.lastName,
      email: e.email,
      phone: e.phone,
      departmentId: e.departmentId ?? undefined,
      department: e.department?.name ?? '',
      position: e.position?.name ?? '',
      managerId: e.managerId,
      status: e.status,
      startDate: e.startDate?.toISOString().slice(0, 10) ?? '',
      dateOfBirth: e.dateOfBirth?.toISOString().slice(0, 10) ?? null,
      idNumber: e.idNumber,
      nssfNumber: e.nssfNumber,
      address: e.address,
      baseSalary: e.baseSalary != null ? Number(e.baseSalary) : null,
      allowances: e.allowances != null ? Number(e.allowances) : null,
      deductions: e.deductions != null ? Number(e.deductions) : null,
      bankAccount: e.bankAccount,
      bankName: e.bankName,
    }));
    const useExport = action === 'export' && can(user, 'employees', 'export');
    return filterByScope(
      user,
      'employees',
      useExport ? 'export' : 'view',
      mapped,
    ).map((row) =>
      presentEmployeeRecord(user, row as Record<string, unknown>, row.id, {
        employeeId: row.id,
        departmentId: row.departmentId,
        managerId: row.managerId,
      }),
    );
  }

  private filterEmployeeId<T extends { employeeId?: string; id?: string }>(
    rows: T[],
    employeeId?: string,
  ) {
    if (!employeeId) return rows;
    return rows.filter((row) => (row.employeeId ?? row.id) === employeeId);
  }

  private async buildCsv(
    type: ExportType,
    user: CurrentUser,
    payload: JwtPayload,
    filters: Record<string, unknown>,
  ): Promise<string> {
    const employeeId =
      typeof filters.employeeId === 'string' ? filters.employeeId : undefined;
    const month = typeof filters.month === 'string' ? filters.month : undefined;

    if (type === 'employees') {
      const action = can(user, 'employees', 'export') ? 'export' : 'view';
      const rows = this.filterEmployeeId(
        await this.scopedEmployees(user, action),
        employeeId,
      );
      return toCsv(
        [
          'id',
          'employeeCode',
          'firstName',
          'lastName',
          'email',
          'phone',
          'department',
          'position',
          'status',
          'startDate',
          'dateOfBirth',
          'idNumber',
          'nssfNumber',
          'address',
          'baseSalary',
          'allowances',
          'deductions',
          'bankAccount',
          'bankName',
        ],
        rows.map((row) => [
          row.id,
          row.employeeCode,
          row.firstName,
          row.lastName,
          row.email,
          row.phone ?? '',
          row.department,
          row.position,
          row.status,
          row.startDate,
          row.dateOfBirth ?? '',
          row.idNumber ?? '',
          row.nssfNumber ?? '',
          row.address ?? '',
          row.baseSalary ?? '',
          row.allowances ?? '',
          row.deductions ?? '',
          row.bankAccount ?? '',
          row.bankName ?? '',
        ]),
      );
    }

    if (type === 'leave') {
      const rows = await this.prisma.leaveRequest.findMany({
        where: {
          ...(employeeId ? { employeeId } : {}),
        },
        include: {
          leaveType: true,
          employee: { select: { departmentId: true, managerId: true } },
        },
        orderBy: { submittedAt: 'desc' },
        take: ROW_CAP,
      });
      const scoped = filterByScope(
        user,
        'leave',
        'view',
        rows.map((r) => ({
          ...r,
          departmentId: r.employee.departmentId ?? undefined,
          managerId: r.employee.managerId,
        })),
      );
      const canSeeReason = (rowEmployeeId: string) =>
        rowEmployeeId === payload.employeeId || can(user, 'leave', 'edit');
      return toCsv(
        [
          'id',
          'employeeId',
          'leaveType',
          'startDate',
          'endDate',
          'days',
          'status',
          'reason',
        ],
        scoped.map((r) => [
          r.id,
          r.employeeId,
          r.leaveType.name,
          r.startDate.toISOString().slice(0, 10),
          r.endDate.toISOString().slice(0, 10),
          Number(r.days),
          r.status,
          canSeeReason(r.employeeId) ? r.reason : '',
        ]),
      );
    }

    if (type === 'attendance') {
      const rows = await this.prisma.attendanceDay.findMany({
        where: {
          ...(employeeId ? { employeeId } : {}),
          ...(month ? { date: { startsWith: month } } : {}),
        },
        include: {
          employee: { select: { departmentId: true, managerId: true } },
        },
        orderBy: [{ date: 'desc' }, { employeeId: 'asc' }],
        take: ROW_CAP,
      });
      const scoped = filterByScope(
        user,
        'attendance',
        'view',
        rows.map((r) => ({
          ...r,
          departmentId: r.employee.departmentId ?? undefined,
          managerId: r.employee.managerId,
        })),
      );
      return toCsv(
        ['employeeId', 'date', 'status', 'hoursWorked', 'overtimeHours'],
        scoped.map((r) => [
          r.employeeId,
          r.date,
          r.status,
          r.hoursWorked != null ? Number(r.hoursWorked) : '',
          r.overtimeHours != null ? Number(r.overtimeHours) : '',
        ]),
      );
    }

    if (type === 'payroll') {
      if (!can(user, 'payroll', 'view')) {
        throw new ForbiddenException('Missing permission: payroll:view');
      }
      const runs = await this.prisma.pscPayrollRun.findMany({
        include: { lines: true },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      const includeLines = can(user, 'payroll', 'export');
      if (!includeLines) {
        return toCsv(
          ['id', 'periodYm', 'status', 'settlementStatus', 'totalAmount', 'currency'],
          runs.map((run) => [
            run.id,
            run.periodYm,
            run.status,
            run.settlementStatus,
            Number(run.totalAmount),
            run.currency,
          ]),
        );
      }
      const rows: unknown[][] = [];
      for (const run of runs) {
        for (const line of run.lines) {
          if (employeeId && line.employeeId !== employeeId) continue;
          rows.push([
            run.id,
            run.periodYm,
            run.status,
            line.employeeId ?? '',
            line.personLabel ?? '',
            Number(line.gross),
            Number(line.employeeTax),
            Number(line.companyTax),
            Number(line.netPay),
          ]);
        }
      }
      return toCsv(
        [
          'runId',
          'periodYm',
          'status',
          'employeeId',
          'personLabel',
          'gross',
          'employeeTax',
          'companyTax',
          'netPay',
        ],
        rows,
      );
    }

    const slips = await this.prisma.payslip.findMany({
      where: {
        ...(employeeId ? { employeeId } : {}),
        ...(month ? { month } : {}),
      },
      orderBy: [{ month: 'desc' }, { employeeId: 'asc' }],
      take: ROW_CAP,
    });
    const employeeIds = [...new Set(slips.map((s) => s.employeeId))];
    const employees = await this.prisma.employee.findMany({
      where: { id: { in: employeeIds } },
      select: { id: true, departmentId: true, managerId: true },
    });
    const byId = new Map(employees.map((e) => [e.id, e]));
    const unpublishedOk = can(user, 'payroll', 'view');
    const visible = slips.filter((s) => {
      if (unpublishedOk) return true;
      return (
        s.employeeId === payload.employeeId &&
        (s.published || s.status === 'paid' || s.status === 'published')
      );
    });
    const scoped = filterByScope(
      user,
      'payslip',
      'view',
      visible.map((s) => ({
        ...s,
        departmentId: byId.get(s.employeeId)?.departmentId ?? undefined,
        managerId: byId.get(s.employeeId)?.managerId ?? null,
      })),
    );
    return toCsv(
      [
        'id',
        'employeeId',
        'month',
        'baseSalary',
        'allowances',
        'overtime',
        'deductions',
        'netPay',
        'status',
        'published',
      ],
      scoped.map((s) => [
        s.id,
        s.employeeId,
        s.month,
        Number(s.baseSalary),
        Number(s.allowances),
        Number(s.overtime),
        Number(s.deductions),
        Number(s.netPay),
        s.status,
        s.published,
      ]),
    );
  }
}
