import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { BlockList } from 'node:net';
import { PrismaService } from '../../common/prisma/prisma.service';
import { buildIpAllowlist, parseIpRanges } from '../../common/ip-ranges';

@Injectable()
export class AttendanceNetworkGuard implements CanActivate {
  private readonly officeAddresses: BlockList | null;

  constructor(config: ConfigService, private readonly prisma: PrismaService) {
    const ranges = parseIpRanges(config.get<string>('ATTENDANCE_IP_ALLOWLIST'), 'ATTENDANCE_IP_ALLOWLIST');
    const required = config.get<string>('ATTENDANCE_REQUIRE_OFFICE_IP') === 'true';
    if (required && !ranges.length) {
      throw new Error('ATTENDANCE_REQUIRE_OFFICE_IP requires ATTENDANCE_IP_ALLOWLIST');
    }

    this.officeAddresses = buildIpAllowlist(ranges);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const platform = await this.prisma.platformSettings.findUnique({
      where: { id: 'default' }, select: { attendanceIpAllowlist: true },
    });
    const adminAddresses = buildIpAllowlist(
      parseIpRanges(platform?.attendanceIpAllowlist.join(','), 'Office IP allowlist'),
    );
    const { ip } = context.switchToHttp().getRequest<Request>();
    const allows = (list: BlockList | null) =>
      list === null || Boolean(ip && (list.check(ip, 'ipv4') || list.check(ip, 'ipv6')));
    if (allows(this.officeAddresses) && allows(adminAddresses)) return true;
    throw new ForbiddenException('Connect to the office Wi-Fi to check in or check out.');
  }
}
