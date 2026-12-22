import { describe, expect, it } from "vitest";
import { createAppStore } from "../app/store";
import match, {
  initializeMatch, receiveBall, refreshDetails, resetMatch, showCachedScore, updateCommentary,
} from "../features/match/matchSlice";
import { selectLastSix } from "../features/match/matchSelectors";
import { ball, snapshot } from "./fixtures";

const initial = match(undefined, initializeMatch(snapshot()));

describe("scoreboard state", () => {
  it("starts public and empty with a serializable Redux store", () => {
    const store = createAppStore();
    const state = store.getState();
    expect(state.auth).toMatchObject({ status: "anonymous", token: null, user: null });
    expect(state.match.initialization).toBe("idle");
    expect(state.connection.status).toBe("DISCONNECTED");
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });

  it("initializes the current innings and replaces display-only cache with an authoritative snapshot", () => {
    const cached = match(undefined, showCachedScore({
      match: snapshot().match, matchRunId: "old", innings: 2, score: ball(90).score, lastProcessedSeq: 90,
    }));
    expect(match(cached, initializeMatch(snapshot()))).toEqual(initial);
    expect(initial).toMatchObject({
      matchRunId: "run1", score: { totalRuns: 41, overs: "5.5" }, innings: 1,
      striker: { id: "p1" }, currentBowler: { id: "p3" }, lastProcessedSeq: 40,
    });
  });

  it("updates score and cursor together and rejects a duplicate, foreign match or gap", () => {
    const event = ball(41);
    const next = match(initial, receiveBall(event));
    expect(next.score).toEqual(event.score);
    expect(next.lastProcessedSeq).toBe(41);
    expect(next.currentBowler).toBeNull();
    for (const invalid of [event, ball(43), ball(42, { matchId: "other" })]) {
      expect(match(next, receiveBall(invalid))).toBe(next);
    }
  });

  it("uses the authoritative snapshot on an illegal delivery", () => {
    const wide = ball(41, {
      isLegal: false, batterRuns: 0, extraRuns: 1, totalRuns: 1, extraType: "WIDE",
      score: { totalRuns: 42, wickets: 2, legalBalls: 35, overs: "5.5", runRate: 7.2 },
    });
    const state = match(initial, receiveBall(wide));
    expect(state.score).toEqual(wide.score);
    expect(state.lastProcessedSeq).toBe(41);
  });

  it("invalidates dismissed players until an equal-sequence snapshot arrives", () => {
    const event = ball(41, { isWicket: true, dismissedPlayer: ball(41).batter });
    const state = match(initial, receiveBall(event));
    expect(state.striker).toBeNull();
    const fresh = snapshot(41);
    fresh.currentInnings!.striker = { id: "new", name: "New batter", battingOrder: 5 };
    expect(match(state, refreshDetails(fresh)).striker?.id).toBe("new");
  });

  it("rejects stale snapshots and does not let details requests skip ahead", () => {
    const next = match(initial, receiveBall(ball(41)));
    expect(match(next, initializeMatch(snapshot()))).toBe(next);
    expect(match(next, initializeMatch(snapshot(44, "other")))).toBe(next);
    expect(match(next, refreshDetails(snapshot(42)))).toBe(next);
    expect(match(next, refreshDetails(snapshot(40)))).toBe(next);
  });

  it("changes innings and clears run-specific history without resetting the match cursor", () => {
    const chase = match(initial, receiveBall(ball(41, { innings: 2 })));
    expect(chase.innings).toBe(2);
    expect(chase.battingTeam).toBeNull();
    const next = match(chase, receiveBall(ball(42, { matchRunId: "run2" })));
    expect(next).toMatchObject({ matchRunId: "run2", innings: 1, lastProcessedSeq: 42, chaseTarget: null });
    expect(next.recentDeliveries.map((item) => item.seq)).toEqual([42]);
    expect(match(next, resetMatch()).score).toBeNull();
  });

  it("keeps the latest 200 deliveries and selects the last six in order", () => {
    let state = initial;
    for (let seq = 41; seq <= 250; seq++) state = match(state, receiveBall(ball(seq)));
    expect(state.recentDeliveries).toHaveLength(200);
    expect(state.recentDeliveries[0].seq).toBe(51);
    const root = { ...createAppStore().getState(), match: state };
    expect(selectLastSix(root).map((item) => item.seq)).toEqual([245, 246, 247, 248, 249, 250]);
  });

  it("updates commentary without moving the ball cursor", () => {
    const state = match(initial, updateCommentary({ matchId: "demo", seq: 40, commentary: "Four" }));
    expect(state.recentDeliveries[0].commentary).toBe("Four");
    expect(state.lastProcessedSeq).toBe(40);
  });
});
