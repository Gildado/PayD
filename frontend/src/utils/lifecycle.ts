// SPDX-License-Identifier: MIT

export type ShutdownOutcome = 'drained' | 'requeued_on_timeout' | 'already_shutting_down';

export interface PayrollJob {
  id: string;
  runId: string;
  tenantId: string;
  attempt: number;
}

export interface JobQueueAdapter {
  requeue(job: PayrollJob, reason: 'shutdown_timeout' | 'worker_error'): Promise<void>;
  isCompleted(jobId: string, runId: string): Promise<boolean>;
}

export interface LifecycleShutdownOptions {
  /** Maximum time to wait for in-flight jobs before requeueing (ms). */
  drainTimeoutMs: number;
  /** Optional hook to record metrics/audit logs on shutdown. */
  onEvent?: (event: string, meta?: Record<string, unknown>) => void;
}

export class ShutdownCoordinator {
  private draining = false;
  private readonly inFlight = new Map<string, Promise<void>>();
  private shutdownPromise: Promise<ShutdownOutcome> | null = null;

  isDraining(): boolean {
    return this.draining;
  }

  trackJob(job: PayrollJob, work: Promise<void>): Promise<void> {
    if (this.draining) {
      return Promise.reject(new Error(`REJECTED_DRAINING: ${job.id}`));
    }
    const tracked = work.finally(() => {
      this.inFlight.delete(job.runId);
    });
    this.inFlight.set(job.runId, tracked);
    return tracked;
  }

  async handleSigterm(
    queue: JobQueueAdapter,
    jobs: PayrollJob[],
    options: LifecycleShutdownOptions,
  ): Promise<ShutdownOutcome> {
    if (this.shutdownPromise) {
      return this.shutdownPromise;
    }

    this.draining = true;
    options.onEvent?.('sigterm_received', { inFlightCount: this.inFlight.size });

    this.shutdownPromise = (async (): Promise<ShutdownOutcome> => {
      if (this.inFlight.size === 0) {
        options.onEvent?.('shutdown_drained_idle');
        return 'drained';
      }

      const pendingRuns = Array.from(this.inFlight.values());
      let timeoutId: ReturnType<typeof setTimeout> | undefined;

      const timeoutPromise = new Promise<'timeout'>((resolve) => {
        timeoutId = setTimeout(() => resolve('timeout'), options.drainTimeoutMs);
      });

      const raceResult = await Promise.race([
        Promise.allSettled(pendingRuns).then(() => 'completed' as const),
        timeoutPromise,
      ]);

      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }

      if (raceResult === 'completed') {
        options.onEvent?.('shutdown_drained_inflight');
        return 'drained';
      }

      // Timeout reached: requeue only jobs that have not already completed.
      for (const job of jobs) {
        if (!this.inFlight.has(job.runId)) continue;
        const completed = await queue.isCompleted(job.id, job.runId);
        if (!completed) {
          await queue.requeue(
            { ...job, attempt: job.attempt + 1 },
            'shutdown_timeout',
          );
          options.onEvent?.('job_requeued_on_shutdown_timeout', {
            jobId: job.id,
            runId: job.runId,
            nextAttempt: job.attempt + 1,
          });
        }
      }

      return 'requeued_on_timeout';
    })();

    return this.shutdownPromise;
  }
}