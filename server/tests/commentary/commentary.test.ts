import { describe, expect, it } from "vitest";
import {
  generateDeterministicCommentary,
  isSignificantCommentaryEvent,
} from "../../src/services/commentary.service.js";

describe("deterministic commentary", () => {
  it("uses authoritative ball and chase values", () => {
    const text = generateDeterministicCommentary({
      batterName: "Virat Kohli",
      bowlerName: "Jasprit Bumrah",
      dismissedName: null,
      batterRuns: 6,
      extraRuns: 0,
      extraType: null,
      isLegal: true,
      isWicket: false,
      totalRuns: 6,
      score: 142,
      wickets: 3,
      target: 185,
      ballsRemaining: 33,
      over: 14,
      deliveryNumber: 3,
      overCompleted: false,
      inningsCompleted: false,
    });
    expect(text).toContain("Six!");
    expect(text).toContain("142/3");
    expect(text).toContain("43 runs needed from 33 balls");
  });

  it("marks boundaries, wickets, milestones and over endings as key events", () => {
    expect(isSignificantCommentaryEvent({
      batterRuns: 4, isWicket: false, score: 54, previousScore: 50,
      overCompleted: false, inningsCompleted: false,
    })).toBe(true);
    expect(isSignificantCommentaryEvent({
      batterRuns: 1, isWicket: true, score: 55, previousScore: 54,
      overCompleted: false, inningsCompleted: false,
    })).toBe(true);
    expect(isSignificantCommentaryEvent({
      batterRuns: 1, isWicket: false, score: 100, previousScore: 99,
      overCompleted: false, inningsCompleted: false,
    })).toBe(true);
  });
});
