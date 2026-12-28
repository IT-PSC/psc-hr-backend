export const DEMO_2FA_CODE = '123456';
export const DEMO_SEED_PASSWORD = 'Password123!';
export const DEMO_SEED_EMAIL_SUFFIX = '@psc.local';

export function isProductionEnv(
  nodeEnv = process.env.NODE_ENV,
): boolean {
  return nodeEnv === 'production';
}

/** Demo OTP and seed credentials are local/UAT only. */
export function isDemoAuthAllowed(
  nodeEnv = process.env.NODE_ENV,
  demoFlag = process.env.AUTH_DEMO_2FA,
): boolean {
  if (isProductionEnv(nodeEnv)) return false;
  return (demoFlag ?? 'true').toLowerCase() !== 'false';
}

export function isDemoSeedCredential(email: string, password: string): boolean {
  return (
    email.trim().toLowerCase().endsWith(DEMO_SEED_EMAIL_SUFFIX) &&
    password === DEMO_SEED_PASSWORD
  );
}
