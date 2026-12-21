import { spawn } from "node:child_process";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { MatchRunStatus } from "../../src/generated/prisma/enums.js";
import { prisma } from "../../src/config/prisma.js";
import { acquireSimulatorOwnership } from "../../src/simulator/advisoryLock.js";
import { ensureActiveMatchRun } from "../../src/simulator/matchLifecycle.service.js";
import { simulateNextDelivery } from "../../src/simulator/delivery.service.js";
import {
  completeFirstRunWithHistoricalBall,
  createSimulatorFixture,
  deleteSimulatorFixture,
  type SimulatorFixture,
} from "./fixture.js";

const fixtures: SimulatorFixture[] = [];

async function createFixture(
  options: Parameters<typeof createSimulatorFixture>[0] = {},
): Promise<SimulatorFixture> {
  const fixture = await createSimulatorFixture(options);
  fixtures.push(fixture);
  return fixture;
}

afterEach(async () => {
  const fixturesToDelete = fixtures.splice(0);
  await Promise.all(fixturesToDelete.map(deleteSimulatorFixture));
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("ensureActiveMatchRun", () => {
  it("resumes an active run without resetting innings state", async () => {
    const fixture = await createFixture();
    await simulateNextDelivery(fixture.matchId, {
      delivery: { type: "RUNS", batterRuns: 2 },
    });
    const before = await prisma.innings.findUniqueOrThrow({
      where: { id: fixture.inningsId },
    });

    const activeRun = await ensureActiveMatchRun(fixture.matchId);
    const after = await prisma.innings.findUniqueOrThrow({
      where: { id: fixture.inningsId },
    });

    expect(activeRun).toEqual({
      id: fixture.matchRunId,
      runNumber: 1,
      created: false,
    });
    expect(after).toMatchObject({
      totalRuns: before.totalRuns,
      wickets: before.wickets,
      legalBalls: before.legalBalls,
      strikerId: before.strikerId,
      nonStrikerId: before.nonStrikerId,
      bowlerId: before.bowlerId,
      nextBatterIndex: before.nextBatterIndex,
    });
  });

  it("creates the next run after completion without resetting match sequence or history", async () => {
    const fixture = await createFixture();
    const historicalSeq = await completeFirstRunWithHistoricalBall(fixture);

    const nextRun = await ensureActiveMatchRun(fixture.matchId);
    const result = await simulateNextDelivery(fixture.matchId, {
      delivery: { type: "RUNS", batterRuns: 1 },
    });
    const [match, historicalBall, newRun, inningCount, ballCount] =
      await Promise.all([
        prisma.match.findUniqueOrThrow({
          where: { id: fixture.matchId },
          select: { currentSeq: true },
        }),
        prisma.ball.findUniqueOrThrow({
          where: {
            matchId_seq: { matchId: fixture.matchId, seq: historicalSeq },
          },
        }),
        prisma.matchRun.findUniqueOrThrow({ where: { id: nextRun.id } }),
        prisma.innings.count({ where: { matchId: fixture.matchId } }),
        prisma.ball.count({ where: { matchId: fixture.matchId } }),
      ]);

    expect(nextRun).toMatchObject({ runNumber: 2, created: true });
    expect(result).toMatchObject({
      matchRunId: nextRun.id,
      seq: historicalSeq + 1,
      innings: 1,
    });
    expect(match.currentSeq).toBe(historicalSeq + 1);
    expect(historicalBall).toMatchObject({
      seq: historicalSeq,
      scoreAfter: 2,
    });
    expect(newRun.status).toBe(MatchRunStatus.LIVE);
    expect(inningCount).toBe(2);
    expect(ballCount).toBe(2);
  });

  it("prevents duplicate active runs during concurrent initialization", async () => {
    const fixture = await createFixture();
    await completeFirstRunWithHistoricalBall(fixture);

    const activeRuns = await Promise.all(
      Array.from({ length: 5 }, () => ensureActiveMatchRun(fixture.matchId)),
    );
    const [liveRunCount, inningsCount] = await Promise.all([
      prisma.matchRun.count({
        where: { matchId: fixture.matchId, status: MatchRunStatus.LIVE },
      }),
      prisma.innings.count({
        where: {
          matchRun: { matchId: fixture.matchId, runNumber: 2 },
        },
      }),
    ]);

    expect(new Set(activeRuns.map((run) => run.id)).size).toBe(1);
    expect(activeRuns.filter((run) => run.created)).toHaveLength(1);
    expect(liveRunCount).toBe(1);
    expect(inningsCount).toBe(1);
  });

  it("returns 404 for a missing match", async () => {
    await expect(
      ensureActiveMatchRun(`missing-${Date.now()}`),
    ).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("simulator ownership and process recovery", () => {
  it("allows one dedicated PostgreSQL owner and supports release and reacquisition", async () => {
    const fixture = await createFixture();
    const firstOwner = await acquireSimulatorOwnership(fixture.matchId);

    expect(firstOwner).not.toBeNull();
    if (!firstOwner) {
      throw new Error("First simulator should acquire ownership");
    }

    const competingOwner = await acquireSimulatorOwnership(fixture.matchId);
    expect(competingOwner).toBeNull();

    await firstOwner.release();
    expect(firstOwner.isOwned()).toBe(false);

    const nextOwner = await acquireSimulatorOwnership(fixture.matchId);
    expect(nextOwner).not.toBeNull();
    await nextOwner?.release();
  });

  it("runs a bounded child-process simulation through a match loop and releases its lock", async () => {
    const fixture = await createFixture({ maxOvers: 1 });
    const output: string[] = [];
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "src/simulator/simulator.runner.ts"],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          DATABASE_URL:
            process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL,
          SIMULATION_MATCH_ID: fixture.matchId,
          SIMULATION_INTERVAL_MS: "50",
        },
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    child.stdout?.on("data", (chunk: Buffer) => output.push(chunk.toString()));
    child.stderr?.on("data", (chunk: Buffer) => output.push(chunk.toString()));

    let childError: Error | undefined;
    child.once("error", (error) => {
      childError = error;
    });

    const stopChild = async (): Promise<void> => {
      if (child.exitCode !== null || child.signalCode !== null) {
        return;
      }

      const exited = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          reject(new Error("Simulator child did not stop in time"));
        }, 12_000);
        child.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
        child.once("error", (error) => {
          clearTimeout(timer);
          reject(error);
        });
      });

      child.kill("SIGTERM");
      await exited;
    };

    try {
      const deadline = Date.now() + 35_000;
      let secondRunBallCount = 0;

      while (Date.now() < deadline) {
        if (childError) {
          throw childError;
        }
        if (child.exitCode !== null || child.signalCode !== null) {
          throw new Error(`Simulator exited early: ${output.join("")}`);
        }

        const secondRun = await prisma.matchRun.findFirst({
          where: { matchId: fixture.matchId, runNumber: 2 },
          select: { id: true },
        });
        if (secondRun) {
          const secondInnings = await prisma.innings.findFirst({
            where: { matchRunId: secondRun.id, inningsNumber: 1 },
            select: { id: true },
          });
          if (secondInnings) {
            const overs = await prisma.over.findMany({
              where: { inningsId: secondInnings.id },
              select: { id: true },
            });
            secondRunBallCount = await prisma.ball.count({
              where: { overId: { in: overs.map((over) => over.id) } },
            });
            if (secondRunBallCount > 0) {
              break;
            }
          }
        }

        await new Promise((resolve) => setTimeout(resolve, 50));
      }

      expect(secondRunBallCount).toBeGreaterThan(0);
      expect(output.join("")).toContain("[MATCH_START] run=2");
    } finally {
      await stopChild();
    }

    const reacquired = await acquireSimulatorOwnership(fixture.matchId);
    expect(reacquired).not.toBeNull();
    await reacquired?.release();
  }, 60_000);
});
