import { Prisma } from '@prisma/client';
import { demoProfileIds } from './demo-field-examples';

export async function seedDemoPunchLocations(
  tx: Prisma.TransactionClient,
  reference: string,
) {
  const office = await tx.officeLocation.findUnique({
    where: { id: 'office-hq' },
  });
  if (!office) return;
  const first = new Date(reference + 'T00:00:00Z');
  first.setUTCMonth(first.getUTCMonth() - 6, 1);
  const records = await tx.attendanceDay.findMany({
    where: {
      employeeId: { in: demoProfileIds },
      date: { gte: first.toISOString().slice(0, 10), lte: reference },
      status: 'present',
      hoursWorked: 8,
      checkInMeta: { equals: Prisma.DbNull },
      checkOutMeta: { equals: Prisma.DbNull },
    },
    select: { id: true, date: true, checkIn: true, checkOut: true },
  });
  const officeMeta = {
    method: 'button',
    locationStatus: 'demo',
    officeName: office.name,
    insideGeofence: true,
    officePosition: {
      latitude: Number(office.latitude),
      longitude: Number(office.longitude),
    },
    distanceRoundedM: 0,
  };
  const oldMeta = {
    method: 'button',
    locationStatus: 'demo',
    officeName: office.name,
    insideGeofence: true,
    distanceRoundedM: 0,
  };
  await tx.attendanceDay.updateMany({
    where: {
      employeeId: { in: demoProfileIds },
      date: { gte: first.toISOString().slice(0, 10), lte: reference },
      checkInMeta: { equals: oldMeta },
      checkOutMeta: { equals: oldMeta },
    },
    data: { checkInMeta: officeMeta, checkOutMeta: officeMeta },
  });
  const ids = records
    .filter(
      ({ date, checkIn, checkOut }) =>
        checkIn?.toISOString() === date + 'T01:00:00.000Z' &&
        checkOut?.toISOString() === date + 'T09:00:00.000Z',
    )
    .map(({ id }) => id);
  await tx.attendanceDay.updateMany({
    where: {
      id: { in: ids },
      checkInMeta: { equals: Prisma.DbNull },
      checkOutMeta: { equals: Prisma.DbNull },
    },
    data: { checkInMeta: officeMeta, checkOutMeta: officeMeta },
  });
}
