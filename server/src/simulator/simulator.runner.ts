import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { env } from "../config/env.js";
import { connectDatabase, disconnectDatabase, prisma } from "../config/prisma.js";
import { acquireSimulatorOwnership } from "./advisoryLock.js";
import { closePublisher } from "../realtime/publisher.js";
import { closeSummaryQueue } from "../queue/summary.queue.js";
import { closeCommentaryQueue } from "../queue/commentary.queue.js";
import { simulateAndPublishDelivery } from "./delivery.service.js";
import { ensureActiveMatchRun } from "./matchLifecycle.service.js";
import { createSimulatorScheduler } from "./scheduler.js";
import type { SimulatorScheduler } from "./scheduler.js";
import type { SimulatorOwnership } from "./advisoryLock.js";
import type { SimulatedDeliveryResult } from "./types.js";

const SHUTDOWN_TIMEOUT_MS = 15_000;

export class SimulatorOwnershipUnavailableError extends Error {
  constructor(matchId: string) {
    super(`Another simulator process already owns match ${matchId}`);
    this.name = "SimulatorOwnershipUnavailableError";
  }
}

export interface SimulatorHandle {
  done: Promise<void>;
  stop(): Promise<void>;
}

export interface SimulatorConfig {
  matchId: string;
  intervalMs: number;
}

function getErrorName(error: unknown): string {
  return error instanceof Error ? error.name : "UnknownError";
}

async function connectAndAcquireOwnership(
  matchId: string,
): Promise<SimulatorOwnership | null> {
  const retryDelaysMs = [500, 1_000, 2_000, 4_000];
  let lastError: unknown;

  for (let attempt = 0; attempt <= retryDelaysMs.length; attempt += 1) {
    try {
      await connectDatabase();
      return await acquireSimulatorOwnership(matchId);
    } catch (error) {
      lastError = error;
      const retryDelayMs = retryDelaysMs[attempt];
      if (retryDelayMs === undefined) {
        break;
      }

      console.warn(
        `[SIMULATOR] PostgreSQL startup unavailable (${getErrorName(error)}); verify database connectivity, retrying in ${retryDelayMs}ms`,
      );
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
    }
  }

  throw lastError;
}

function formatOutcome(result: SimulatedDeliveryResult): string {
  const outcome = result.delivery.outcome;
  if (outcome.type !== "RUNS") {
    return outcome.type;
  }

  switch (outcome.batterRuns) {
    case 0:
      return "DOT";
    case 1:
      return "SINGLE";
    case 2:
      return "DOUBLE";
    case 3:
      return "TRIPLE";
    case 4:
      return "FOUR";
    case 6:
      return "SIX";
  }
}

async function logMatchWinner(matchRunId: string): Promise<void> {
  const matchRun = await prisma.matchRun.findUnique({
    where: { id: matchRunId },
    select: { winner: { select: { abbreviation: true } } },
  });

  if (!matchRun) {
    throw new Error("Completed match run could not be reloaded for logging");
  }

  console.log(`[MATCH_END] winner=${matchRun.winner?.abbreviation ?? "TIE"}`);
}

async function runSimulatorTick(
  matchId: string,
  ownership: SimulatorOwnership,
  isFirstTick: { value: boolean },
): Promise<void> {
  if (!ownership.isOwned()) {
    throw new Error("Simulator no longer owns its match lock");
  }

  // Both operations reload persisted state, so a failed/ambiguous commit is never replayed blindly.
  const matchRun = await ensureActiveMatchRun(matchId);
  if (isFirstTick.value) {
    console.log(`[SIMULATOR] Started match=${matchId} run=${matchRun.runNumber}`);
    isFirstTick.value = false;
  } else if (matchRun.created) {
    console.log(`[MATCH_START] run=${matchRun.runNumber}`);
  }

  const result = await simulateAndPublishDelivery(matchId);

  console.log(
    `[BALL] seq=${result.seq} innings=${result.innings} score=${result.scoreboard.totalRuns}/${result.scoreboard.wickets} overs=${result.scoreboard.overs} outcome=${formatOutcome(result)}`,
  );

  if (result.overCompleted && result.completedOverRuns !== undefined) {
    console.log(
      `[OVER_END] over=${result.over} runs=${result.completedOverRuns}`,
    );
  }

  if (result.inningsCompleted) {
    const target =
      result.innings === 1
        ? result.scoreboard.totalRuns + 1
        : result.scoreboard.target;
    console.log(
      `[INNINGS_END] score=${result.scoreboard.totalRuns}/${result.scoreboard.wickets} target=${target ?? "n/a"}`,
    );
  }

  if (result.matchCompleted) {
    await logMatchWinner(result.matchRunId);
  }

  if (!ownership.isOwned()) {
    throw new Error("Simulator ownership was lost during the delivery tick");
  }
}

export async function startSimulator(
  config: SimulatorConfig = {
    matchId: env.SIMULATION_MATCH_ID,
    intervalMs: env.SIMULATION_INTERVAL_MS,
  },
): Promise<SimulatorHandle> {
  let ownership: SimulatorOwnership | null;
  try {
    ownership = await connectAndAcquireOwnership(config.matchId);
  } catch (error) {
    await disconnectDatabase();
    throw error;
  }

  if (!ownership) {
    await disconnectDatabase();
    throw new SimulatorOwnershipUnavailableError(config.matchId);
  }

  let scheduler: SimulatorScheduler | undefined;
  let stopPromise: Promise<void> | undefined;
  let unsubscribeOwnershipLoss: (() => void) | undefined;
  const isFirstTick = { value: true };

  const stop = (): Promise<void> => {
    stopPromise ??= (async () => {
      const forceExitTimer = setTimeout(() => {
        console.error("[SIMULATOR] Shutdown timed out; forcing process exit");
        process.exit(1);
      }, SHUTDOWN_TIMEOUT_MS);

      try {
        await scheduler?.stop();
      } finally {
        unsubscribeOwnershipLoss?.();
        try {
          await ownership.release();
        } finally {
          try {
            await Promise.all([closePublisher(), disconnectDatabase(), closeSummaryQueue(), closeCommentaryQueue()]);
          } finally {
            clearTimeout(forceExitTimer);
          }
        }
      }
    })();

    return stopPromise;
  };

  scheduler = createSimulatorScheduler({
    intervalMs: config.intervalMs,
    tick: () => runSimulatorTick(config.matchId, ownership, isFirstTick),
    onError: (error, retryDelayMs) => {
      console.error(
        `[SIMULATOR] Tick failed (${getErrorName(error)}); reloading persisted state and retrying in ${retryDelayMs}ms`,
      );
    },
    onSlowTick: (elapsedMs, intervalMs) => {
      console.warn(
        `[SIMULATOR] Delivery exceeded interval elapsedMs=${elapsedMs} intervalMs=${intervalMs}`,
      );
    },
  });

  unsubscribeOwnershipLoss = ownership.onLost((error) => {
    console.error(
      `[SIMULATOR] Ownership lost match=${config.matchId} (${getErrorName(error)}); stopping`,
    );
    process.exitCode = 1;
    void stop().catch((shutdownError: unknown) => {
      console.error(
        `[SIMULATOR] Ownership-loss shutdown failed (${getErrorName(shutdownError)})`,
      );
    });
  });

  const done = scheduler.start();
  return { done, stop };
}

async function main(): Promise<void> {
  let handle: SimulatorHandle | undefined;
  let shutdownRequested = false;
  let shutdownInProgress = false;

  const requestShutdown = (reason: string, fatal: boolean): void => {
    shutdownRequested = true;
    if (fatal) {
      process.exitCode = 1;
    }

    if (shutdownInProgress) {
      return;
    }
    shutdownInProgress = true;
    console.log(`[SIMULATOR] ${reason}; shutting down`);

    if (handle) {
      void handle.stop().catch((error: unknown) => {
        console.error(
          `[SIMULATOR] Shutdown failed (${getErrorName(error)})`,
        );
        process.exitCode = 1;
      });
    }
  };

  const onSignal = (signal: NodeJS.Signals): void => {
    requestShutdown(`${signal} received`, false);
  };
  const onUnhandledRejection = (error: unknown): void => {
    console.error(
      `[SIMULATOR] Unhandled rejection (${getErrorName(error)})`,
    );
    requestShutdown("Unhandled rejection", true);
  };
  const onUncaughtException = (error: Error): void => {
    console.error(
      `[SIMULATOR] Uncaught exception (${getErrorName(error)})`,
    );
    requestShutdown("Uncaught exception", true);
  };

  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);
  process.on("unhandledRejection", onUnhandledRejection);
  process.on("uncaughtException", onUncaughtException);

  try {
    handle = await startSimulator();
    if (shutdownRequested) {
      void handle.stop();
    }
    await handle.done;
  } catch (error) {
    const message =
      error instanceof SimulatorOwnershipUnavailableError
        ? error.message
        : getErrorName(error);
    console.error(`[SIMULATOR] Startup failed (${message})`);
    process.exitCode = 1;
  } finally {
    if (handle) {
      try {
        await handle.stop();
      } catch (error) {
        console.error(
          `[SIMULATOR] Cleanup failed (${getErrorName(error)})`,
        );
        process.exitCode = 1;
      }
    }
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    process.off("unhandledRejection", onUnhandledRejection);
    process.off("uncaughtException", onUncaughtException);
  }
}

const entryPath = process.argv[1];
if (
  entryPath &&
  pathToFileURL(resolve(entryPath)).href === import.meta.url
) {
  void main();
}
