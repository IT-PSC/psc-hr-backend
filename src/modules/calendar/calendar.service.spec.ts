import type { PrismaService } from '../../common/prisma/prisma.service';
import type { JwtPayload } from '../../common/roles/types';
import { CalendarService } from './calendar.service';

describe('Employee calendar', () => {
  it('queries only personal leave and shifts while keeping public holidays', async () => {
    const employeeId = 'emp-self';
    const user: JwtPayload = {
      sub: 'user-self',
      email: 'employee@example.test',
      employeeId,
      roles: ['employee'],
      teamIds: ['emp-peer'],
    };
    const prisma = {
      publicHoliday: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'holiday', name: 'Public holiday', date: '2026-11-09' },
        ]),
      },
      leaveRequest: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'leave',
            employeeId,
            startDate: new Date('2026-11-07'),
            endDate: new Date('2026-11-09'),
            status: 'approved',
          },
        ]),
      },
      rosterEntry: { findMany: jest.fn().mockResolvedValue([]) },
      leaveBlackout: { findMany: jest.fn() },
    };

    const calendar = new CalendarService(prisma as unknown as PrismaService);
    const result = await calendar.events(user, '2026-11-08', '2026-11-09');

    expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ employeeId }) }),
    );
    expect(prisma.rosterEntry.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: expect.objectContaining({ employeeId }) }),
    );
    expect(prisma.leaveBlackout.findMany).not.toHaveBeenCalled();
    expect(result.items).toEqual([
      expect.objectContaining({ type: 'leave', date: '2026-11-08', employeeId }),
      expect.objectContaining({ type: 'holiday', date: '2026-11-09' }),
      expect.objectContaining({ type: 'leave', date: '2026-11-09', employeeId }),
    ]);
  });
});
