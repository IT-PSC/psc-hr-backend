import type { PrismaService } from '../../common/prisma/prisma.service';
import type { JwtPayload } from '../../common/roles/types';
import type { NotificationsService } from '../notifications/notifications.service';
import { PerformanceService } from './performance.service';

describe('Performance review visibility and updates', () => {
  const employee = { employeeId: 'employee-1', roles: ['employee'] } as JwtPayload;
  const review = {
    id: 'review-1',
    employeeId: 'employee-1',
    status: 'manager_review',
    rating: 4,
    managerComment: 'Manager assessment',
    createdAt: new Date('2026-12-01T00:00:00Z'),
    updatedAt: new Date('2026-12-02T00:00:00Z'),
  };

  const makeService = (prisma: unknown) => new PerformanceService(
    prisma as PrismaService,
    {} as NotificationsService,
  );

  it('shows manager feedback to the employee after release', async () => {
    const findMany = jest.fn().mockResolvedValue([
      review,
      { ...review, id: 'review-2', status: 'pending_ack' },
    ]);
    const service = makeService({ performanceReview: { findMany } });

    const { items } = await service.listReviews(employee);
    expect(items[0].rating).toBeUndefined();
    expect(items[0].managerComment).toBeUndefined();
    expect(items[1]).toMatchObject({ rating: 4, managerComment: 'Manager assessment' });
  });

  it('uses the cycle rating scale for a self-review', async () => {
    const service = makeService({
      performanceReview: {
        findUnique: jest.fn().mockResolvedValue({
          ...review, status: 'draft', cycle: { ratingScale: 3, status: 'open' },
        }),
      },
    });

    await expect(service.updateReview(review.id, { selfRating: 4 }, employee))
      .rejects.toThrow('Review rating must be between 1 and 3');
  });

  it('rejects a save if the review changed before the update', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 0 });
    const transaction = { performanceReview: { updateMany } };
    const service = makeService({
      performanceReview: {
        findUnique: jest.fn().mockResolvedValue({ ...review, status: 'draft' }),
      },
      $transaction: jest.fn().mockImplementation((callback) => callback(transaction)),
    });

    await expect(service.updateReview(review.id, { selfRating: 4 }, employee))
      .rejects.toThrow('The review changed');
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: review.id, updatedAt: review.updatedAt },
    }));
  });
  it('assigns only participants without reviews when an HR cycle is saved', async () => {
    const cycle = {
      id: 'cycle-1',
      status: 'open',
      startDate: '2026-10-01',
      endDate: '2026-12-31',
      ratingScale: 5,
      participantIds: ['employee-1', 'employee-2'],
    };
    const notify = jest.fn().mockResolvedValue(undefined);
    const createManyAndReturn = jest.fn().mockResolvedValue([{ employeeId: 'employee-2' }]);
    const transaction = {
      performanceCycle: {
        findUnique: jest.fn().mockResolvedValue(cycle),
        update: jest.fn().mockResolvedValue(cycle),
      },
      performanceReview: {
        findMany: jest.fn().mockResolvedValue([{ employeeId: 'employee-1' }]),
        createManyAndReturn,
      },
      employee: {
        findMany: jest.fn().mockResolvedValue([{ id: 'employee-2', managerId: 'manager-1' }]),
      },
    };
    const prisma = {
      $transaction: jest.fn().mockImplementation((callback) => callback(transaction)),
    };
    const service = new PerformanceService(prisma as unknown as PrismaService, {
      recordForEmployees: notify,
    } as unknown as NotificationsService);

    await service.updateCycle(cycle.id, { status: 'open' }, { roles: ['hr'], sub: 'hr-user' } as JwtPayload);

    expect(createManyAndReturn).toHaveBeenCalledWith(expect.objectContaining({
      skipDuplicates: true,
      data: [expect.objectContaining({
        employeeId: 'employee-2', reviewerId: 'manager-1', dueDate: cycle.endDate, status: 'draft',
      })],
    }));
    expect(notify).toHaveBeenCalledWith(transaction, ['employee-2'], 'hr-user',
      expect.objectContaining({ link: '/performance?view=reviews&cycleId=cycle-1' }));
  });

});
