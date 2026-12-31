import type { PlatformSettings } from '@prisma/client';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { JwtPayload } from '../../common/roles/types';
import type { ApprovalsService } from '../approvals/approvals.service';
import { TimeService } from './time.service';

describe('Attendance punch timing and checkout location', () => {
  const service = new TimeService({} as PrismaService, {} as ApprovalsService);
  const day = {
    employeeId: 'employee-1',
    date: '2026-12-31',
    status: 'late',
    checkIn: new Date('2026-12-31T08:42:12+07:00'),
    checkOut: new Date('2026-12-31T16:18:47+07:00'),
  };

  it('calculates minutes using the times displayed for both punches', () => {
    expect(service['calculatePunchTiming'](day, ['08:00', '17:00'], null)).toMatchObject({
      lateCheckInMinutes: 42,
      earlyCheckOutMinutes: 42,
    });
  });

  it('uses the next calendar day for an overnight shift end', () => {
    expect(service['calculatePunchTiming']({
      ...day,
      checkIn: new Date('2026-12-31T22:42:12+07:00'),
      checkOut: new Date('2027-01-01T05:18:47+07:00'),
    }, ['22:00', '06:00'], null)).toMatchObject({
      lateCheckInMinutes: 42,
      earlyCheckOutMinutes: 42,
    });
  });

  it('enforces checkout location policy and persists its own geofence result', async () => {
    jest.useFakeTimers().setSystemTime(day.checkOut);
    try {
      const settings = { checkInAllowLocation: true, locationRequired: 'block' } as PlatformSettings;
      const office = { name: 'Office', latitude: 11.55, longitude: 104.92, radiusMetres: 100 };
      const row = { ...day, id: 'punch-id', checkOut: null, checkInMeta: { method: 'button' } };
      const updateMany = jest.fn().mockResolvedValue({ count: 1 });
      const prisma = {
        attendanceDay: {
          findUnique: jest.fn().mockResolvedValue(row),
          updateMany,
          findUniqueOrThrow: jest.fn().mockImplementation(() => ({
            ...row, ...updateMany.mock.calls[0][0].data,
          })),
        },
        officeLocation: { findMany: jest.fn().mockResolvedValue([office]) },
        platformSettings: { findUnique: jest.fn().mockResolvedValue(settings) },
        rosterEntry: { findFirst: jest.fn().mockResolvedValue(null) },
      };
      const time = new TimeService(prisma as unknown as PrismaService, {} as ApprovalsService);
      const user = { employeeId: day.employeeId, roles: ['employee'] } as JwtPayload;

      await expect(time.checkOut(user)).rejects.toThrow('An accurate location is required');
      expect(updateMany).not.toHaveBeenCalled();
      const result = await time.checkOut(user, { method: 'button' }, {
        latitude: office.latitude, longitude: office.longitude, accuracy: 15,
      });
      expect(result.checkInMeta).toEqual(row.checkInMeta);
      expect(result.checkOutMeta).toMatchObject({ officeName: 'Office', insideGeofence: true });
      expect(result.checkOutMeta).not.toHaveProperty('outsidePosition');
    } finally {
      jest.useRealTimers();
    }
  });
});
