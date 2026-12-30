import Redis from 'ioredis';
import { redisConnectionOptions } from './redis-connection';

export function assertProductionConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV !== 'production') return;

  const jwt = env.JWT_SECRET ?? '';
  if (!jwt || jwt.includes('change-me') || jwt.includes('dev-only') || jwt === 'your-jwt-secret-here') {
    throw new Error('JWT_SECRET must be set to a non-default value in production');
  }

  const databaseUrl = env.DATABASE_URL ?? '';
  if (!databaseUrl || databaseUrl.includes('postgres:postgres@')) {
    throw new Error('DATABASE_URL must not use default Postgres credentials in production');
  }

  if ((env.AUTH_DEMO_2FA ?? 'false').toLowerCase() === 'true') {
    throw new Error('AUTH_DEMO_2FA cannot be enabled in production');
  }

  if ((env.REDIS_ENABLED ?? 'true').toLowerCase() === 'false') {
    throw new Error('REDIS_ENABLED must be true in production');
  }

  if ((env.ALLOW_DEMO_SEED ?? 'false').toLowerCase() === 'true') {
    throw new Error('ALLOW_DEMO_SEED cannot be enabled in production');
  }
}

/** Production must reach the configured Redis before accepting traffic. */
export async function assertProductionRedis(
  env: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  if (env.NODE_ENV !== 'production') return;
  if ((env.REDIS_ENABLED ?? 'true').toLowerCase() === 'false') {
    throw new Error('REDIS_ENABLED must be true in production');
  }

  const client = new Redis({
    ...redisConnectionOptions(env),
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    connectTimeout: 1500,
    commandTimeout: 1500,
    retryStrategy: () => null,
  });
  client.on('error', () => undefined);
  try {
    await client.connect();
    const pong = await client.ping();
    if (pong !== 'PONG') {
      throw new Error('Redis ping failed in production');
    }
  } catch (err) {
    throw new Error('Production boot requires a reachable Redis. Check REDIS_URL or REDIS_HOST and REDIS_PORT.', { cause: err });
  } finally {
    client.disconnect();
  }
}
