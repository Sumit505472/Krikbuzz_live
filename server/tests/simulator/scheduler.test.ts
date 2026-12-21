import { afterEach, describe, expect, it, vi } from "vitest";
import { createSimulatorScheduler } from "../../src/simulator/scheduler.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("createSimulatorScheduler", () => {
  it("runs immediately and accounts for tick execution time", async () => {
    vi.useFakeTimers();
    const tick = vi.fn(async () => undefined);
    const scheduler = createSimulatorScheduler({ intervalMs: 2_000, tick });

    scheduler.start();
    expect(tick).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1_999);
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(tick).toHaveBeenCalledTimes(2);

    await scheduler.stop();
  });

  it("never overlaps ticks, even when a tick exceeds the interval", async () => {
    vi.useFakeTimers();
    let activeTicks = 0;
    let maximumActiveTicks = 0;
    const tick = vi.fn(async () => {
      activeTicks += 1;
      maximumActiveTicks = Math.max(maximumActiveTicks, activeTicks);
      await new Promise<void>((resolve) => setTimeout(resolve, 150));
      activeTicks -= 1;
    });
    const scheduler = createSimulatorScheduler({
      intervalMs: 100,
      tick,
    });

    scheduler.start();
    await vi.advanceTimersByTimeAsync(450);
    expect(tick.mock.calls.length).toBeGreaterThan(1);
    expect(maximumActiveTicks).toBe(1);
    const stopPromise = scheduler.stop();
    await vi.advanceTimersByTimeAsync(150);
    await stopPromise;
  });

  it("clears pending timers and waits for an active tick during shutdown", async () => {
    vi.useFakeTimers();
    let finishTick: (() => void) | undefined;
    const tick = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishTick = resolve;
        }),
    );
    const scheduler = createSimulatorScheduler({ intervalMs: 1_000, tick });

    scheduler.start();
    let stopped = false;
    const stopPromise = scheduler.stop().then(() => {
      stopped = true;
    });

    await Promise.resolve();
    expect(stopped).toBe(false);
    finishTick?.();
    await stopPromise;

    expect(stopped).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
    expect(tick).toHaveBeenCalledTimes(1);
  });

  it("recovers from temporary failures with bounded exponential backoff", async () => {
    vi.useFakeTimers();
    const tick = vi
      .fn<() => Promise<void>>()
      .mockRejectedValueOnce(new Error("temporary database failure"))
      .mockResolvedValue(undefined);
    const onError = vi.fn();
    const scheduler = createSimulatorScheduler({
      intervalMs: 1_000,
      retryBaseDelayMs: 100,
      retryMaxDelayMs: 250,
      tick,
      onError,
    });

    scheduler.start();
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(99);
    expect(tick).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(tick).toHaveBeenCalledTimes(2);
    expect(onError).toHaveBeenCalledWith(
      expect.any(Error),
      100,
    );

    await scheduler.stop();
  });

  it("reports deliveries that exceed the configured interval", async () => {
    vi.useFakeTimers();
    const onSlowTick = vi.fn();
    const tick = vi.fn(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 125));
    });
    const scheduler = createSimulatorScheduler({
      intervalMs: 100,
      tick,
      onSlowTick,
    });

    scheduler.start();
    await vi.advanceTimersByTimeAsync(125);
    expect(onSlowTick).toHaveBeenCalledWith(125, 100);
    await scheduler.stop();
  });
});
