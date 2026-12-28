import { isDemoAuthAllowed, isDemoSeedCredential } from './demo-auth';
import {
  assertProductionConfig,
  assertProductionRedis,
} from '../../common/production-guards';
import {
  decryptSecret,
  encryptSecret,
  generateTotpSecret,
  totpAt,
  verifyTotp,
} from './totp';

describe('production auth hardening', () => {
  it('allows demo 2FA only outside production', () => {
    expect(isDemoAuthAllowed('development', 'true')).toBe(true);
    expect(isDemoAuthAllowed('production', 'true')).toBe(false);
    expect(isDemoAuthAllowed('development', 'false')).toBe(false);
  });

  it('recognizes local seed credentials', () => {
    expect(isDemoSeedCredential('admin@psc.local', 'Password123!')).toBe(true);
    expect(isDemoSeedCredential('admin@psc.local', 'rotated-secret')).toBe(false);
  });

  it('refuses production boot with demo secrets or disabled Redis', () => {
    expect(() =>
      assertProductionConfig({
        NODE_ENV: 'production',
        JWT_SECRET: 'dev-only-change-me-psc-hr-backend',
        DATABASE_URL: 'postgresql://app:secret@db:5432/psc_hr',
        REDIS_ENABLED: 'true',
      }),
    ).toThrow(/JWT_SECRET/);
    expect(() =>
      assertProductionConfig({
        NODE_ENV: 'production',
        JWT_SECRET: 'a-real-production-secret-value',
        DATABASE_URL: 'postgresql://postgres:postgres@db:5432/psc_hr',
        REDIS_ENABLED: 'true',
      }),
    ).toThrow(/DATABASE_URL/);
    expect(() =>
      assertProductionConfig({
        NODE_ENV: 'production',
        JWT_SECRET: 'a-real-production-secret-value',
        DATABASE_URL: 'postgresql://app:secret@db:5432/psc_hr',
        REDIS_ENABLED: 'false',
      }),
    ).toThrow(/REDIS_ENABLED/);
  });

  it('skips the production Redis ping outside production', async () => {
    await expect(
      assertProductionRedis({ NODE_ENV: 'development', REDIS_ENABLED: 'true' }),
    ).resolves.toBeUndefined();
  });

  it('verifies and encrypts TOTP secrets', () => {
    const secret = generateTotpSecret();
    const code = totpAt(secret);
    expect(verifyTotp(secret, code)).toBe(true);
    expect(verifyTotp(secret, '000000')).toBe(false);
    const sealed = encryptSecret(secret, 'unit-test-key');
    expect(decryptSecret(sealed, 'unit-test-key')).toBe(secret);
  });
});
