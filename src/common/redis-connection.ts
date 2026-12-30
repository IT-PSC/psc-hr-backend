/** Resolve one Redis connection for queue workers, readiness and startup. */
export function redisConnectionOptions(env: NodeJS.ProcessEnv = process.env) {
  const connectionUrl = env.REDIS_URL?.trim();
  if (!connectionUrl) {
    return {
      host: env.REDIS_HOST ?? '127.0.0.1',
      port: Number(env.REDIS_PORT ?? 6379),
      password: env.REDIS_PASSWORD || undefined,
    };
  }

  try {
    const url = new URL(connectionUrl);
    if (!['redis:', 'rediss:'].includes(url.protocol) || !url.hostname) {
      throw new Error();
    }
    const database = url.pathname.slice(1);
    if (database && !/^\d+$/.test(database)) throw new Error();

    return {
      host: url.hostname.replace(/^\[|\]$/g, ''),
      port: Number(url.port || 6379),
      username: url.username ? decodeURIComponent(url.username) : undefined,
      password: url.password ? decodeURIComponent(url.password) : undefined,
      db: database ? Number(database) : undefined,
      tls: url.protocol === 'rediss:' ? {} : undefined,
    };
  } catch {
    throw new Error('REDIS_URL must be a valid redis:// or rediss:// connection URL');
  }
}
