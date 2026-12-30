import { Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { redisConnectionOptions } from './common/redis-connection';
import { PrismaService } from './common/prisma/prisma.service';

@Injectable()
export class AppService {
  constructor(private readonly prisma: PrismaService) {}

  async health() {
    let database = 'down';
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      database = 'up';
    } catch {
      database = 'down';
    }

    const redisEnabled =
      (process.env.REDIS_ENABLED ?? 'true').toLowerCase() !== 'false';
    let redis: 'up' | 'down' | 'disabled' = redisEnabled ? 'down' : 'disabled';
    if (redisEnabled) {
      const client = new Redis({
        ...redisConnectionOptions(),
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
        redis = pong === 'PONG' ? 'up' : 'down';
      } catch {
        redis = 'down';
      } finally {
        client.disconnect();
      }
    }

    const ok = database === 'up' && redis !== 'down';
    return {
      status: ok ? 'ok' : 'degraded',
      service: 'psc-hr-backend',
      database,
      redis,
      timestamp: new Date().toISOString(),
    };
  }
}
