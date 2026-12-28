import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import type { StringValue } from 'ms';
import { PrismaService } from '../../common/prisma/prisma.service';
import { reportingTeamIds } from '../../common/roles/reporting-team';
import type { AppRole, JwtPayload } from '../../common/roles/types';
import { LoginDto } from './dto/login.dto';
import { TwoFactorVerifyDto } from './dto/two-factor.dto';
import {
  DEMO_2FA_CODE,
  isDemoAuthAllowed,
  isDemoSeedCredential,
} from './demo-auth';
import {
  decryptSecret,
  encryptSecret,
  generateTotpSecret,
  otpauthUrl,
  verifyTotp,
} from './totp';

const ROLES_REQUIRING_2FA: AppRole[] = [
  'system_admin',
  'hr',
  'finance_manager',
];
const TRUSTED_DEVICE_DAYS = 30;

export interface AuthUserDto {
  id: string;
  email: string;
  employeeId: string | null;
  roles: AppRole[];
  firstName: string | null;
  lastName: string | null;
}

type LoginResult =
  | {
      requires2FA: false;
      accessToken: string;
      refreshToken: string;
      user: AuthUserDto;
      deviceToken?: string;
    }
  | {
      requires2FA: true;
      challengeToken: string;
      demoCodeHint?: string;
      enrollmentRequired?: boolean;
    };

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async login(dto: LoginDto): Promise<LoginResult> {
    const user = await this.findActiveUserByEmail(dto.email);
    const ok = await bcrypt.compare(dto.password, user.passwordHash);
    if (!ok) {
      await this.prisma.auditLog.create({
        data: {
          module: 'auth',
          action: 'login_failed',
          actorId: user.id,
          targetId: user.id,
          detail: 'invalid password',
        },
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    if (
      !isDemoAuthAllowed() &&
      isDemoSeedCredential(dto.email, dto.password)
    ) {
      await this.prisma.auditLog.create({
        data: {
          module: 'auth',
          action: 'login_failed',
          actorId: user.id,
          targetId: user.id,
          detail: 'demo seed credential rejected',
        },
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    const roles = user.roles.map((r) => r.role as AppRole);
    const needs2fa =
      user.twoFactorEnabled ||
      roles.some((r) => ROLES_REQUIRING_2FA.includes(r));

    if (needs2fa) {
      const trusted = await this.isTrustedDevice(user.id, dto.deviceToken);
      if (!trusted) {
        const challengeToken = await this.jwt.signAsync(
          { sub: user.id, purpose: '2fa' },
          {
            secret: this.config.getOrThrow<string>('JWT_SECRET'),
            expiresIn: '10m' as StringValue,
          },
        );
        const enrollmentRequired = !user.twoFactorSecret && !isDemoAuthAllowed();
        return {
          requires2FA: true,
          challengeToken,
          ...(isDemoAuthAllowed() && !user.twoFactorSecret
            ? { demoCodeHint: DEMO_2FA_CODE }
            : {}),
          ...(enrollmentRequired ? { enrollmentRequired: true } : {}),
        };
      }
    }

    return this.issueTokens(user.id, false);
  }

  async verify2fa(dto: TwoFactorVerifyDto): Promise<LoginResult> {
    const payload = await this.readChallenge(dto.challengeToken);
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
    });
    if (!user || !user.active) {
      throw new UnauthorizedException('Invalid or expired challenge');
    }

    const valid = this.isValidSecondFactor(user, dto.code);
    if (!valid) {
      await this.prisma.auditLog.create({
        data: {
          module: 'auth',
          action: '2fa_failed',
          actorId: payload.sub,
          targetId: payload.sub,
          detail: 'invalid verification code',
        },
      });
      throw new UnauthorizedException('Invalid verification code');
    }
    return this.issueTokens(payload.sub, dto.rememberDevice === true);
  }

  async refresh(refreshToken: string): Promise<LoginResult> {
    const tokenHash = this.hashToken(refreshToken);
    const row = await this.prisma.refreshToken.findFirst({
      where: { tokenHash, expiresAt: { gt: new Date() } },
    });
    if (!row) throw new UnauthorizedException('Invalid refresh token');
    await this.prisma.refreshToken.delete({ where: { id: row.id } });
    return this.issueTokens(row.userId, false);
  }

  async logout(refreshToken?: string, userId?: string) {
    if (refreshToken) {
      const tokenHash = this.hashToken(refreshToken);
      await this.prisma.refreshToken.deleteMany({ where: { tokenHash } });
    } else if (userId) {
      await this.prisma.refreshToken.deleteMany({ where: { userId } });
    }
    if (userId) {
      await this.prisma.auditLog.create({
        data: {
          module: 'auth',
          action: 'logout',
          actorId: userId,
          targetId: userId,
        },
      });
    }
    return { ok: true };
  }

  async me(userId: string): Promise<AuthUserDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { roles: true, employee: true },
    });
    if (!user || !user.active) {
      throw new UnauthorizedException('User not found');
    }
    return this.toUserDto(user);
  }

  async setup2fa(userId: string) {
    return this.beginEnrollment(userId);
  }

  async enroll2fa(challengeToken: string) {
    const payload = await this.readChallenge(challengeToken);
    return this.beginEnrollment(payload.sub);
  }

  async confirm2fa(userId: string, code: string) {
    return this.finishEnrollment(userId, code);
  }

  async confirmEnroll2fa(challengeToken: string, code: string) {
    const payload = await this.readChallenge(challengeToken);
    await this.finishEnrollment(payload.sub, code);
    return this.issueTokens(payload.sub, false);
  }

  private async beginEnrollment(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.active) {
      throw new UnauthorizedException('User not found');
    }
    const secret = generateTotpSecret();
    await this.prisma.user.update({
      where: { id: userId },
      data: { twoFactorPendingSecret: this.seal(secret) },
    });
    return {
      ok: true,
      secret,
      otpauthUrl: otpauthUrl(user.email, secret),
      message: 'Scan or enter the authenticator secret, then confirm with a 6-digit code.',
    };
  }

  private async finishEnrollment(userId: string, code: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.twoFactorPendingSecret) {
      throw new BadRequestException('Start 2FA setup before confirming');
    }
    const secret = this.open(user.twoFactorPendingSecret);
    if (!verifyTotp(secret, code)) {
      throw new UnauthorizedException('Invalid verification code');
    }
    await this.prisma.user.update({
      where: { id: userId },
      data: {
        twoFactorEnabled: true,
        twoFactorSecret: this.seal(secret),
        twoFactorPendingSecret: null,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        module: 'auth',
        action: '2fa_enrolled',
        actorId: user.employeeId ?? user.id,
        targetId: user.id,
      },
    });
    return { ok: true, twoFactorEnabled: true };
  }

  private isValidSecondFactor(
    user: {
      twoFactorSecret: string | null;
    },
    code: string,
  ): boolean {
    if (user.twoFactorSecret) {
      return verifyTotp(this.open(user.twoFactorSecret), code);
    }
    return isDemoAuthAllowed() && code.trim() === DEMO_2FA_CODE;
  }

  private async readChallenge(challengeToken: string) {
    let payload: { sub: string; purpose?: string };
    try {
      payload = await this.jwt.verifyAsync(challengeToken, {
        secret: this.config.getOrThrow<string>('JWT_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired challenge');
    }
    if (payload.purpose !== '2fa') {
      throw new BadRequestException('Invalid challenge token');
    }
    return payload;
  }

  private seal(secret: string) {
    return encryptSecret(secret, this.encryptionKey());
  }

  private open(payload: string) {
    return decryptSecret(payload, this.encryptionKey());
  }

  private encryptionKey() {
    return (
      this.config.get<string>('TOTP_ENCRYPTION_KEY') ||
      this.config.getOrThrow<string>('JWT_SECRET')
    );
  }

  private async isTrustedDevice(
    userId: string,
    deviceToken?: string,
  ): Promise<boolean> {
    if (!deviceToken || !deviceToken.trim()) return false;
    const tokenHash = this.hashToken(deviceToken.trim());
    const row = await this.prisma.trustedDevice.findFirst({
      where: {
        userId,
        tokenHash,
        expiresAt: { gt: new Date() },
      },
    });
    return Boolean(row);
  }

  private async issueTokens(
    userId: string,
    rememberDevice = false,
  ): Promise<Extract<LoginResult, { requires2FA: false }>> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        roles: true,
        employee: true,
      },
    });
    if (!user || !user.active) {
      throw new UnauthorizedException('User not found');
    }

    const roles = user.roles.map((r) => r.role as AppRole);
    const teamIds = user.employeeId
      ? reportingTeamIds(
          await this.prisma.employee.findMany({
            select: { id: true, managerId: true },
          }),
          user.employeeId,
        )
      : [];
    const payload: JwtPayload = {
      sub: user.id,
      email: user.email,
      employeeId: user.employeeId,
      roles,
      firstName: user.employee?.firstName,
      lastName: user.employee?.lastName,
      departmentId: user.employee?.departmentId,
      teamIds,
    };

    const accessToken = await this.jwt.signAsync(payload, {
      secret: this.config.getOrThrow<string>('JWT_SECRET'),
      expiresIn: (this.config.get<string>('JWT_EXPIRES_IN') ??
        '8h') as StringValue,
    });

    const refreshToken = randomBytes(48).toString('hex');
    const days = Number(this.config.get('JWT_REFRESH_DAYS') ?? 30);
    await this.prisma.refreshToken.create({
      data: {
        userId: user.id,
        tokenHash: this.hashToken(refreshToken),
        expiresAt: new Date(Date.now() + days * 24 * 60 * 60 * 1000),
      },
    });

    await this.prisma.auditLog.create({
      data: {
        module: 'auth',
        action: 'session_issued',
        actorId: user.employeeId ?? user.id,
        targetId: user.id,
        detail: user.email,
      },
    });

    let deviceToken: string | undefined;
    if (rememberDevice) {
      deviceToken = randomBytes(32).toString('hex');
      await this.prisma.trustedDevice.create({
        data: {
          userId: user.id,
          tokenHash: this.hashToken(deviceToken),
          label: 'remembered-browser',
          expiresAt: new Date(
            Date.now() + TRUSTED_DEVICE_DAYS * 24 * 60 * 60 * 1000,
          ),
        },
      });
    }

    return {
      requires2FA: false,
      accessToken,
      refreshToken,
      user: this.toUserDto(user),
      ...(deviceToken ? { deviceToken } : {}),
    };
  }

  private async findActiveUserByEmail(email: string) {
    const user = await this.prisma.user.findUnique({
      where: { email: email.toLowerCase() },
      include: {
        roles: true,
        employee: true,
      },
    });
    if (!user || !user.active) {
      throw new UnauthorizedException('Invalid email or password');
    }
    return user;
  }

  private toUserDto(user: {
    id: string;
    email: string;
    employeeId: string | null;
    roles: { role: string }[];
    employee?: { firstName: string; lastName: string } | null;
  }): AuthUserDto {
    return {
      id: user.id,
      email: user.email,
      employeeId: user.employeeId,
      roles: user.roles.map((r) => r.role as AppRole),
      firstName: user.employee?.firstName ?? null,
      lastName: user.employee?.lastName ?? null,
    };
  }

  private hashToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }
}
