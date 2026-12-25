import { describe, expect, it } from "vitest";
import { classifyQuestion, normalizeQuestion } from "../../src/services/matchAssistant.service.js";

describe("match assistant classification", () => {
  it("normalizes punctuation and whitespace", () => {
    expect(normalizeQuestion("  Who!!  has  the--top scorer? ")).toBe("who has the top scorer");
  });

  it("classifies status, batting, bowling and out-of-scope questions", () => {
    expect(classifyQuestion("What is the current score?")).toBe("MATCH_STATUS");
    expect(classifyQuestion("Who is the highest run scorer?")).toBe("BATTING_STATS");
    expect(classifyQuestion("Who has the best economy?")).toBe("BOWLING_STATS");
    expect(classifyQuestion("What happened in the last six deliveries?")).toBe("RECENT_EVENTS");
    expect(classifyQuestion("What is the weather in Paris?")).toBe("OUT_OF_SCOPE");
  });

  it("identifies match analysis questions", () => {
    expect(classifyQuestion("How difficult is the remaining chase?")).toBe("MATCH_ANALYSIS");
  });
});
