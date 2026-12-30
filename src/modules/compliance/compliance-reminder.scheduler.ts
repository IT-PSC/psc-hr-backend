import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ComplianceService } from './compliance.service';

const HOUR_MS = 60 * 60 * 1000;

@Injectable()
export class ComplianceReminderScheduler
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(ComplianceReminderScheduler.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly compliance: ComplianceService) {}

  onModuleInit() {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), HOUR_MS);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.compliance.notifyDueAlerts();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`compliance reminder scan failed: ${message}`);
    } finally {
      this.running = false;
    }
  }
}
