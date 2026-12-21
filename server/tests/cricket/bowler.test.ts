import { describe, expect, it } from "vitest";
import {
  selectNextBowler,
  type BowlingPlayer,
} from "../../src/cricket/bowler.js";

const fiveBowlers: BowlingPlayer[] = Array.from({ length: 5 }, (_, index) => ({
  id: `bowler-${index + 1}`,
  canBowl: true,
}));

describe("selectNextBowler", () => {
  it("selects only players with canBowl enabled", () => {
    const selected = selectNextBowler({
      eligiblePlayers: [
        { id: "non-bowler", canBowl: false },
        { id: "eligible", canBowl: true },
      ],
      previousBowlerId: null,
      completedOversPerBowler: new Map(),
      maxInningsOvers: 1,
      rng: () => 0,
    });

    expect(selected.id).toBe("eligible");
  });

  it("never selects the previous over's bowler", () => {
    const selected = selectNextBowler({
      eligiblePlayers: fiveBowlers,
      previousBowlerId: "bowler-1",
      completedOversPerBowler: new Map([["bowler-1", 1]]),
      maxInningsOvers: 5,
      rng: () => 0,
    });

    expect(selected.id).not.toBe("bowler-1");
  });

  it("excludes bowlers who have reached the per-innings quota", () => {
    const completed = new Map<string, number>([
      ["bowler-1", 1],
      ["bowler-2", 1],
    ]);
    const selected = selectNextBowler({
      eligiblePlayers: fiveBowlers,
      previousBowlerId: "bowler-2",
      completedOversPerBowler: completed,
      maxInningsOvers: 5,
      rng: () => 0,
    });

    expect(selected.id).not.toBe("bowler-1");
    expect(selected.id).not.toBe("bowler-2");
  });

  it("uses a proportional quota for shorter innings", () => {
    const completed = new Map<string, number>();
    let previousBowlerId: string | null = null;

    for (let over = 0; over < 10; over += 1) {
      const selected = selectNextBowler({
        eligiblePlayers: fiveBowlers,
        previousBowlerId,
        completedOversPerBowler: completed,
        maxInningsOvers: 10,
        rng: () => 0,
      });

      completed.set(selected.id, (completed.get(selected.id) ?? 0) + 1);
      previousBowlerId = selected.id;
    }

    expect([...completed.values()].reduce((total, overs) => total + overs, 0)).toBe(
      10,
    );
    expect([...completed.values()].every((overs) => overs <= 2)).toBe(true);
  });

  it("reports when no eligible bowler is available", () => {
    expect(() =>
      selectNextBowler({
        eligiblePlayers: [{ id: "non-bowler", canBowl: false }],
        previousBowlerId: null,
        completedOversPerBowler: new Map(),
        maxInningsOvers: 1,
      }),
    ).toThrow("No eligible bowling players are available");
  });

  it("completes a 20-over allocation without consecutive or over-quota bowlers", () => {
    const completed = new Map<string, number>();
    const selectedByOver: string[] = [];
    let previousBowlerId: string | null = null;

    for (let over = 0; over < 20; over += 1) {
      const selected = selectNextBowler({
        eligiblePlayers: fiveBowlers,
        previousBowlerId,
        completedOversPerBowler: completed,
        maxInningsOvers: 20,
        rng: () => 0.37,
      });

      selectedByOver.push(selected.id);
      completed.set(selected.id, (completed.get(selected.id) ?? 0) + 1);
      previousBowlerId = selected.id;
    }

    expect([...completed.values()].reduce((total, overs) => total + overs, 0)).toBe(
      20,
    );
    expect([...completed.values()].every((overs) => overs <= 4)).toBe(true);
    expect(
      selectedByOver.every(
        (bowlerId, index) =>
          index === 0 || bowlerId !== selectedByOver[index - 1],
      ),
    ).toBe(true);
  });

  it("filters choices that would make the remaining over allocation impossible", () => {
    const selected = selectNextBowler({
      eligiblePlayers: fiveBowlers.slice(0, 3),
      previousBowlerId: "bowler-3",
      completedOversPerBowler: new Map([
        ["bowler-1", 0],
        ["bowler-2", 1],
        ["bowler-3", 2],
      ]),
      maxInningsOvers: 6,
      rng: () => 0,
    });

    expect(selected.id).toBe("bowler-1");
  });

  it("throws a meaningful error when the bowling pool cannot cover all overs", () => {
    expect(() =>
      selectNextBowler({
        eligiblePlayers: fiveBowlers.slice(0, 4),
        previousBowlerId: null,
        completedOversPerBowler: new Map(),
        maxInningsOvers: 20,
      }),
    ).toThrow(/only 16 can be assigned/);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -0.01, 1])(
    "rejects invalid injected RNG values %s",
    (value) => {
      expect(() =>
        selectNextBowler({
          eligiblePlayers: fiveBowlers,
          previousBowlerId: null,
          completedOversPerBowler: new Map(),
          maxInningsOvers: 20,
          rng: () => value,
        }),
      ).toThrow(RangeError);
    },
  );

  it("does not mutate player or bowling-usage inputs", () => {
    const players = Object.freeze(
      fiveBowlers.map((player) => Object.freeze({ ...player })),
    );
    const usage = new Map<string, number>([["bowler-1", 1]]);
    const usageBefore = new Map(usage);

    selectNextBowler({
      eligiblePlayers: players,
      previousBowlerId: "bowler-1",
      completedOversPerBowler: usage,
      maxInningsOvers: 5,
      rng: () => 0,
    });

    expect(players[0].id).toBe("bowler-1");
    expect(usage).toEqual(usageBefore);
  });
});
