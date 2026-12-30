import { ForbiddenException } from '@nestjs/common';
import type { AppRole, JwtPayload } from '../../common/roles/types';
import { ApprovalsService } from './approvals.service';

const payload = (role: AppRole): JwtPayload => ({
  sub: 'user-me',
  email: 'me@example.test',
  employeeId: 'emp-me',
  roles: [role, 'employee'],
  teamIds: role === 'manager' ? ['emp-report'] : [],
});

function setup(type: string, requesterId: string) {
  const row = {
    id: 'apr',
    type,
    requesterId,
    status: 'pending',
    summary: null,
    note: null,
    relatedId: null,
    relatedType: null,
    decidedAt: null,
    decidedById: null,
    createdAt: new Date(),
  };
  const update = jest.fn().mockResolvedValue({ ...row, status: 'approved' });
  const prisma = {
    approvalRequest: {
      findUnique: jest.fn().mockResolvedValue(row),
      findMany: jest.fn().mockImplementation(({ where }: { where?: { requesterId?: { in?: string[] } } }) => {
        const ids = where?.requesterId?.in;
        if (ids && !ids.includes(row.requesterId)) return Promise.resolve([]);
        return Promise.resolve([row]);
      }),
      update,
    },
  };
  const notifications = { notifyEmployee: jest.fn() };
  const service = Object.assign(Object.create(ApprovalsService.prototype), {
    prisma,
    notifications,
    applyExpenseDecision: jest.fn(),
  }) as ApprovalsService;
  return { service, update };
}

describe('approval record rules', () => {
  it.each<[AppRole, string, string]>([
    ['manager', 'leave', 'emp-other'],
    ['manager', 'leave', 'emp-me'],
    ['hr', 'leave', 'emp-me'],
    ['finance_manager', 'leave', 'emp-other'],
    ['finance_manager', 'expense', 'emp-me'],
    ['finance_manager', 'expense', 'emp-other'],
    ['system_admin', 'leave', 'emp-me'],
  ])('%s cannot approve %s from %s', async (role, type, requester) => {
    const { service, update } = setup(type, requester);
    await expect(service.approve('apr', payload(role))).rejects.toThrow(
      ForbiddenException,
    );
    expect(update).not.toHaveBeenCalled();
  });

  it.each<[AppRole, string, string]>([
    ['manager', 'leave', 'emp-report'],
    ['hr', 'leave', 'emp-other'],
    ['system_admin', 'leave', 'emp-other'],
  ])('%s can approve %s from %s', async (role, type, requester) => {
    const { service, update } = setup(type, requester);
    await service.approve('apr', payload(role));
    expect(update).toHaveBeenCalled();
  });

  it('hides non-finance requests of other people from finance', async () => {
    const list = (type: string, who: string) =>
      setup(type, who).service.list(payload('finance_manager'));
    expect((await list('leave', 'emp-other')).items).toHaveLength(0);
    expect((await list('leave', 'emp-me')).items).toHaveLength(1);
    expect((await list('expense', 'emp-other')).items).toHaveLength(0);
  });
});
