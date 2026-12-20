import { payrollWorker } from './payrollWorker.js';
import { notificationWorker } from './notificationWorker.js';
import { schedulerWorker } from './schedulerWorker.js';
import { transactionVerificationWorker } from './transactionVerificationWorker.js';
import { personalDataExportWorker } from './personalDataExportWorker.js';
import {
  closePersonalDataExportQueue,
  schedulePersonalDataExportCleanup,
} from '../services/personalDataExportService.js';
import { webhookNotificationService } from '../services/webhookNotificationService.js';
import { vestingReleaseNotificationScheduler } from './vestingReleaseNotificationScheduler.js';
import logger from '../utils/logger.js';

let webhookRetryInterval: ReturnType<typeof setInterval> | null = null;

export const startWorkers = () => {
  logger.info('Starting BullMQ workers...');

  if (payrollWorker.isRunning()) {
    logger.info('Payroll worker is running');
  }

  logger.info('Notification worker initialized');
  logger.info('Transaction verification worker initialized');
  void schedulePersonalDataExportCleanup().catch((error) => {
    logger.error('Failed to schedule personal data export cleanup', { error });
  });
  vestingReleaseNotificationScheduler.start();

  webhookRetryInterval = setInterval(async () => {
    try {
      await webhookNotificationService.processPendingRetries();
    } catch (error) {
      logger.error('Error processing pending webhook retries', { error });
    }
  }, 60000);
};

export const stopWorkers = async () => {
  logger.info('Stopping BullMQ workers...');

  if (webhookRetryInterval) {
    clearInterval(webhookRetryInterval);
    webhookRetryInterval = null;
  }
  vestingReleaseNotificationScheduler.stop();

  const closeResults = await Promise.allSettled([
    payrollWorker.close(),
    notificationWorker.close(),
    schedulerWorker.close(),
    transactionVerificationWorker.close(),
    personalDataExportWorker.close(),
    closePersonalDataExportQueue(),
  ]);

  for (const result of closeResults) {
    if (result.status === 'rejected') {
      logger.error('Error closing worker', { error: result.reason });
    }
  }

  logger.info('All BullMQ workers stopped');
};
