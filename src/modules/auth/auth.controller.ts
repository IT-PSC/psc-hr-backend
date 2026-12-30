import { Body, Controller, ForbiddenException, Get, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import type { CookieOptions, Request, Response } from 'express';
import { AuthAttemptsService } from './auth-attempts.service';
import {
  ApiBearerAuth,
  ApiBody,
  ApiExtraModels,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  getSchemaPath,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import type { JwtPayload } from '../../common/roles/types';
import { AuthService } from './auth.service';
import { LoginDto } from './dto/login.dto';
import {
  RefreshDto,
  TwoFactorConfirmDto,
  TwoFactorConfirmEnrollDto,
  TwoFactorEnrollDto,
  TwoFactorVerifyDto,
} from './dto/two-factor.dto';
import {
  AuthUserDto,
  LoginChallengeDto,
  LoginSuccessDto,
} from './dto/auth-response.dto';

@ApiTags('Authentication & Sessions')
@ApiExtraModels(LoginSuccessDto, LoginChallengeDto)
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService, private readonly attempts: AuthAttemptsService) {}

  private browserSession(req: Request) {
    if (req.get('X-PSC-Browser-Session') !== '1') return false;
    const allowed = (process.env.CORS_ORIGIN ?? 'http://localhost:5173').split(',').map((item) => item.trim());
    const origin = req.get('Origin');
    if (!origin || !allowed.includes(origin)) throw new ForbiddenException('Invalid browser session origin');
    return true;
  }

  private cookieOptions(): CookieOptions {
    const secure = process.env.NODE_ENV === 'production';
    return { httpOnly: true, secure, sameSite: secure ? 'none' : 'lax', path: '/api/auth' };
  }

  private cookieToken(req: Request) {
    return /(?:^|;\s*)psc_refresh=([a-f0-9]{96})(?=;|$)/.exec(req.headers.cookie ?? '')?.[1];
  }

  private respond<T extends { requires2FA: boolean }>(result: T, browser: boolean, response: Response) {
    if (!browser || !('refreshToken' in result) || typeof result.refreshToken !== 'string') return result;
    const { refreshToken, ...publicResult } = result;
    response.cookie('psc_refresh', refreshToken, {
      ...this.cookieOptions(), maxAge: Number(process.env.JWT_REFRESH_DAYS ?? 30) * 86_400_000,
    });
    return publicResult;
  }

  @Public()
  @Post('login')
  @ApiOperation({
    summary: 'Email and password login (public)',
    description:
      '**Public.** No JWT. Successful login returns `accessToken` and `refreshToken` for every role. ' +
      'Production rejects demo seed credentials. ' +
      'Example body: `{ "email": "employee@psc.local", "password": "Password123!" }`.',
  })
  @ApiOkResponse({
    description:
      'Token pair for the signed-in user.',
    schema: {
      oneOf: [
        { $ref: getSchemaPath(LoginSuccessDto) },
        { $ref: getSchemaPath(LoginChallengeDto) },
      ],
    },
  })
  @ApiUnauthorizedResponse({ description: 'Invalid email or password' })
  async login(@Body() dto: LoginDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const browser = this.browserSession(req);
    await this.attempts.check('login-ip', req.ip ?? 'unknown', 100);
    await this.attempts.check('login-account', dto.email.trim().toLowerCase(), 10);
    return this.respond(await this.auth.login(dto), browser, res);
  }

  @Public()
  @Post('2fa/verify')
  @ApiOperation({
    summary: 'Complete login after a 2FA challenge (public)',
    description:
      '**Public.** Exchange the `challengeToken` from login plus the 6-digit authenticator code for tokens. ' +
      'Local non-production environments may accept the demo OTP. Set `rememberDevice: true` to receive a `deviceToken` valid for 30 days; ' +
      'send that token on a later login to skip 2FA. ' +
      'Example: `{ "challengeToken": "<from login>", "code": "123456", "rememberDevice": true }`.',
  })
  @ApiOkResponse({ type: LoginSuccessDto })
  @ApiUnauthorizedResponse({
    description: 'Invalid or expired challenge, or wrong code',
  })
  async verify2fa(@Body() dto: TwoFactorVerifyDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const browser = this.browserSession(req);
    await this.attempts.check('2fa-ip', req.ip ?? 'unknown', 50);
    await this.attempts.check('2fa-challenge', dto.challengeToken, 8);
    return this.respond(await this.auth.verify2fa(dto), browser, res);
  }

  @Public()
  @Post('refresh')
  @ApiOperation({
    summary: 'Rotate refresh token (public)',
    description:
      '**Public.** Send the current `refreshToken`. The server deletes it and returns a new access token and refresh token. ' +
      'Reuse of an already-rotated token fails with 401. ' +
      'Example: `{ "refreshToken": "<refreshToken from login or 2FA verify>" }`.',
  })
  @ApiOkResponse({ type: LoginSuccessDto })
  @ApiUnauthorizedResponse({ description: 'Invalid or expired refresh token' })
  async refresh(@Body() dto: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const browser = this.browserSession(req);
    const token = browser ? this.cookieToken(req) : dto.refreshToken;
    if (!token) throw new UnauthorizedException('Missing refresh token');
    return this.respond(await this.auth.refresh(token), browser, res);
  }

  @ApiBearerAuth()
  @Post('logout')
  @ApiBody({
    type: RefreshDto,
    required: false,
    description:
      'Optional. Omit refreshToken to revoke every refresh token for the current user.',
  })
  @ApiOperation({
    summary: 'Invalidate refresh tokens',
    description:
      '**Bearer required.** Body `{ "refreshToken": "<token>" }` revokes that refresh token. ' +
      'An empty body revokes every refresh token for the signed-in user. Access tokens are not blocklisted; they expire on their own.',
  })
  @ApiOkResponse({
    description: 'Refresh token(s) removed',
    schema: { example: { ok: true } },
  })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT' })
  async logout(@CurrentUser() user: JwtPayload, @Body() body: RefreshDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const browser = this.browserSession(req);
    const result = await this.auth.logout(browser ? this.cookieToken(req) : body.refreshToken, user.sub);
    if (browser) res.clearCookie('psc_refresh', this.cookieOptions());
    return result;
  }

  @ApiBearerAuth()
  @Get('me')
  @ApiOperation({
    summary: 'Current user profile',
    description:
      '**Bearer required.** Returns the user id, email, employee id, AppRole list, and name from the access token subject. ' +
      'Roles are only `system_admin`, `hr`, `finance_manager`, `manager`, and `employee`.',
  })
  @ApiOkResponse({ type: AuthUserDto })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT' })
  me(@CurrentUser() user: JwtPayload) {
    return this.auth.me(user.sub);
  }

  @ApiBearerAuth()
  @Post('2fa/setup')
  @ApiOperation({
    summary: 'Start TOTP enrollment for the signed-in user',
    description:
      '**Bearer required.** Creates a pending authenticator secret. Confirm with POST /auth/2fa/confirm.',
  })
  @ApiUnauthorizedResponse({ description: 'Missing or invalid JWT' })
  setup2fa(@CurrentUser() user: JwtPayload) {
    return this.auth.setup2fa(user.sub);
  }

  @ApiBearerAuth()
  @Post('2fa/confirm')
  @ApiOperation({ summary: 'Confirm TOTP enrollment for the signed-in user' })
  confirm2fa(
    @CurrentUser() user: JwtPayload,
    @Body() dto: TwoFactorConfirmDto,
  ) {
    return this.auth.confirm2fa(user.sub, dto.code);
  }

  @Public()
  @Post('2fa/enroll')
  @ApiOperation({
    summary: 'Start TOTP enrollment during a login challenge',
  })
  async enroll2fa(@Body() dto: TwoFactorEnrollDto, @Req() req: Request) {
    this.browserSession(req);
    await this.attempts.check('2fa-ip', req.ip ?? 'unknown', 50);
    await this.attempts.check('2fa-enroll', dto.challengeToken, 8);
    return this.auth.enroll2fa(dto.challengeToken);
  }

  @Public()
  @Post('2fa/confirm-enroll')
  @ApiOperation({
    summary: 'Confirm TOTP enrollment and complete login',
  })
  async confirmEnroll(@Body() dto: TwoFactorConfirmEnrollDto, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const browser = this.browserSession(req);
    await this.attempts.check('2fa-ip', req.ip ?? 'unknown', 50);
    await this.attempts.check('2fa-challenge', dto.challengeToken, 8);
    return this.respond(await this.auth.confirmEnroll2fa(dto.challengeToken, dto.code), browser, res);
  }
}
