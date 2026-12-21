export interface SchedulerOptions {
  intervalMs: number;
  tick: () => Promise<void>;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
  now?: () => number;
  onError?: (error: unknown, retryDelayMs: number) => void;
  onSlowTick?: (elapsedMs: number, intervalMs: number) => void;
}

export interface SimulatorScheduler {
  start(): Promise<void>;
  stop(): Promise<void>;
}

function getErrorName(error: unknown): string {
  return error instanceof Error ? error.name : "UnknownError";
}

export function createSimulatorScheduler(
  options: SchedulerOptions,
): SimulatorScheduler {
  if (!Number.isSafeInteger(options.intervalMs) || options.intervalMs <= 0) {
    throw new RangeError("Scheduler interval must be a positive safe integer");
  }

  const retryBaseDelayMs =
    options.retryBaseDelayMs ?? Math.min(options.intervalMs, 1_000);
  const retryMaxDelayMs = options.retryMaxDelayMs ?? 30_000;

  if (
    !Number.isSafeInteger(retryBaseDelayMs) ||
    retryBaseDelayMs <= 0 ||
    !Number.isSafeInteger(retryMaxDelayMs) ||
    retryMaxDelayMs < retryBaseDelayMs
  ) {
    throw new RangeError("Scheduler retry delays must be positive safe integers");
  }

  const now = options.now ?? Date.now;
  let stopping = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resolvePendingWait: (() => void) | undefined;
  let schedulerPromise: Promise<void> | undefined;
  let consecutiveFailures = 0;

  const wait = (delayMs: number): Promise<void> =>
    new Promise((resolve) => {
      resolvePendingWait = resolve;
      timer = setTimeout(() => {
        timer = undefined;
        resolvePendingWait = undefined;
        resolve();
      }, delayMs);
    });

  const run = async (): Promise<void> => {
    while (!stopping) {
      const startedAt = now();
      let failed = false;

      try {
        await options.tick();
        consecutiveFailures = 0;
      } catch (error) {
        failed = true;
        consecutiveFailures += 1;
        const exponent = Math.min(consecutiveFailures - 1, 30);
        const retryDelayMs = Math.min(
          retryMaxDelayMs,
          retryBaseDelayMs * 2 ** exponent,
        );

        if (options.onError) {
          options.onError(error, retryDelayMs);
        } else {
          console.error(
            `[SIMULATOR] Tick failed (${getErrorName(error)}); retrying in ${retryDelayMs}ms`,
          );
        }

        if (!stopping) {
          await wait(retryDelayMs);
        }
      }

      if (stopping) {
        break;
      }

      if (failed) {
        continue;
      }

      const elapsedMs = Math.max(0, now() - startedAt);
      if (elapsedMs > options.intervalMs) {
        options.onSlowTick?.(elapsedMs, options.intervalMs);
      }

      await wait(Math.max(0, options.intervalMs - elapsedMs));
    }
  };

  return {
    start(): Promise<void> {
      schedulerPromise ??= run();
      return schedulerPromise;
    },
    async stop(): Promise<void> {
      stopping = true;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
        const resolve = resolvePendingWait;
        resolvePendingWait = undefined;
        resolve?.();
      }
      await schedulerPromise;
    },
  };
}
