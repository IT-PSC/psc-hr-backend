import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { ExportService } from '../../modules/queue/export.service';
import { QUEUE_EXPORTS } from '../../modules/queue/queue.constants';
import { QueueService } from '../../modules/queue/queue.service';

@Processor(QUEUE_EXPORTS)
export class ExportsProcessor extends WorkerHost {
  private readonly logger = new Logger(ExportsProcessor.name);

  constructor(
    private readonly exports: ExportService,
    private readonly queues: QueueService,
  ) {
    super();
  }

  async process(
    job: Job<{
      type: string;
      requestedBy: string;
      filters?: Record<string, unknown>;
    }>,
  ): Promise<void> {
    await this.queues.markJob(String(job.id), 'active', undefined, QUEUE_EXPORTS);
    const { type, requestedBy, filters } = job.data;
    try {
      const result = await this.exports.run({ type, requestedBy, filters });
      await this.queues.markJob(String(job.id), 'completed', {
        result,
      }, QUEUE_EXPORTS);
      this.logger.log(
        `export job=${job.id} type=${type} file=${result.fileId}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await this.queues.markJob(String(job.id), 'failed', { error: msg }, QUEUE_EXPORTS);
      throw err;
    }
  }
}
