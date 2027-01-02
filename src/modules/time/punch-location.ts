import { BadRequestException } from '@nestjs/common';
import type { Prisma, PlatformSettings } from '@prisma/client';

export interface PunchPosition {
  latitude: number;
  longitude: number;
  accuracy: number;
}

export interface PunchOffice {
  name: string;
  latitude: number;
  longitude: number;
  radiusMetres: number;
}

export function punchMetadata(
  settings: PlatformSettings | null,
  offices: PunchOffice[],
  input: Record<string, unknown> = {},
  position?: PunchPosition,
  action: 'in' | 'out' = 'in',
): Prisma.InputJsonObject {
  const method = input.method ?? 'button';
  if (method !== 'button' && method !== 'qr') {
    throw new BadRequestException('Unsupported attendance method');
  }

  const locationEnabled = settings?.checkInAllowLocation ?? false;
  if (
    (action === 'in' && method === 'button' && settings?.checkInAllowButton === false && !locationEnabled) ||
    (method === 'qr' && settings?.checkInAllowQr === false)
  ) {
    throw new BadRequestException('This attendance method is disabled');
  }

  if (!locationEnabled) return { method };

  if (!position || position.accuracy > 100) {
    if (settings?.locationRequired === 'block') {
      throw new BadRequestException('An accurate location is required to record attendance');
    }
    const locationStatus = position ? 'low_accuracy'
      : input.locationStatus === 'denied' || input.locationStatus === 'timeout'
        ? input.locationStatus
        : 'unavailable';
    return { method, locationStatus };
  }

  const radians = Math.PI / 180;
  const distances = offices.map((office) => {
    const dLat = (office.latitude - position.latitude) * radians;
    const dLon = (office.longitude - position.longitude) * radians;
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos(position.latitude * radians) * Math.cos(office.latitude * radians) *
      Math.sin(dLon / 2) ** 2;
    const metres = 12_742_000 * Math.asin(Math.sqrt(Math.min(1, a)));
    return { office, metres };
  }).sort((a, b) => a.metres - b.metres);
  const accuracyBucket = position.accuracy <= 20 ? '≤20m' : '≤100m';
  const hit = distances.find(({ office, metres }) => metres <= office.radiusMetres) ?? distances[0];
  if (!hit) return { method, locationStatus: 'ok', accuracyBucket };

  const inside = hit.metres <= hit.office.radiusMetres;
  const outsideReason = typeof input.outsideReason === 'string' ? input.outsideReason.trim() : '';
  if (!inside && settings?.outsidePolicy === 'block') {
    throw new BadRequestException('Attendance is blocked outside the office radius');
  }
  if (!inside && !outsideReason) {
    throw new BadRequestException('A reason is required when punching outside the office');
  }

  return {
    method,
    locationStatus: 'ok',
    accuracyBucket,
    officeName: hit.office.name,
    insideGeofence: inside,
    distanceRoundedM: Math.round(hit.metres / 10) * 10,
    ...(inside ? {
      officePosition: { latitude: hit.office.latitude, longitude: hit.office.longitude },
    } : {
      outsideReason: outsideReason.slice(0, 1000),
      outsidePosition: { latitude: position.latitude, longitude: position.longitude, accuracy: position.accuracy },
    }),
  };
}
