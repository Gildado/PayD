import { Job, Worker } from 'bullmq';
import {
  PERSONAL_DATA_EXPORT_QUEUE_NAME,
  redisConnection,
} from '../config/queue.js';
import { personalDataExportService } from '../services/personalDataExportService.js';
import logger from '../utils/logger.js';

type PersonalDataExportJob = { exportId?: string };

export const personalDataExportWorker = new Worker<PersonalDataExportJob>(
  PERSONAL_DATA_EXPORT_QUEUE_NAME,
  async (job: Job<PersonalDataExportJob>) => {
    if (job.name === 'cleanup-expired') {
      const deleted = await personalDataExportService.deleteExpiredArchives();
      logger.info('Expired personal data exports deleted', { deleted });
      return { deleted };
    }

    if (!job.data.exportId) throw new Error('Personal data export job is missing its export ID');
    await personalDataExportService.generateArchive(
      job.data.exportId,
      job.attemptsMade,
      job.opts.attempts ?? 1
    );
    return { exportId: job.data.exportId };
  },
  { connection: redisConnection, concurrency: 2 }
);

personalDataExportWorker.on('failed', (job, error) => {
  logger.error('Personal data export worker job failed', {
    jobId: job?.id,
    error: error.message,
    attemptsMade: job?.attemptsMade,
  });
});
