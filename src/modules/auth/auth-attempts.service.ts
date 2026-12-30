import { HttpException, Injectable, OnModuleDestroy, ServiceUnavailableException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import Redis from 'ioredis';
import { redisConnectionOptions } from '../../common/redis-connection';

const WINDOW_SECONDS = 300;
const increment = "local count = redis.call('INCR', KEYS[1]); if count == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]); end; return count";

@Injectable()
export class AuthAttemptsService implements OnModuleDestroy {
  private readonly redis = process.env.REDIS_ENABLED?.toLowerCase() === 'true'
    ? new Redis({ ...redisConnectionOptions(), commandTimeout: 2500, maxRetriesPerRequest: 1, lazyConnect: true })
    : null;
  private readonly local = new Map<string, { count: number; until: number }>();

  onModuleDestroy() {
    this.redis?.disconnect();
  }

  async check(scope: string, value: string, limit: number) {
    const key = `psc:auth-attempts:${scope}:${createHash('sha256').update(value).digest('hex')}`;
    let count: number;
    if (this.redis) {
      try {
        count = Number(await this.redis.eval(increment, 1, key, WINDOW_SECONDS));
      } catch {
        throw new ServiceUnavailableException('Authentication is temporarily unavailable');
      }
    } else {
      const now = Date.now();
      let entry = this.local.get(key);
      if (!entry || entry.until <= now) {
        if (this.local.size >= 10_000) {
          for (const [id, item] of this.local) if (item.until <= now) this.local.delete(id);
          if (this.local.size >= 10_000) throw new HttpException('Too many authentication attempts', 429);
        }
        entry = { count: 0, until: now + WINDOW_SECONDS * 1000 };
        this.local.set(key, entry);
      }
      count = ++entry.count;
    }
    if (count > limit) throw new HttpException('Too many authentication attempts. Try again in a few minutes.', 429);
  }
}
