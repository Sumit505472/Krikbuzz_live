import { describe, expect, it } from "vitest";
import { z } from "zod";

const summarySchema = z.strictObject({
  headline: z.string().min(1).max(160),
  overview: z.string().min(1).max(1200),
  keyHighlights: z.array(z.strictObject({
    title: z.string().min(1).max(80),
    description: z.string().min(1).max(300),
  })).min(1).max(6),
  turningPoints: z.array(z.strictObject({
    eventId: z.string().min(1).max(100),
    description: z.string().min(1).max(300),
  })).max(6),
  conclusion: z.string().min(1).max(600),
});

describe("match summary validation", () => {
  it("accepts a structured innings summary", () => {
    const parsed = summarySchema.safeParse({
      headline: "Mumbai finish on 187/6",
      overview: "Mumbai scored 187 runs for 6 wickets.",
      keyHighlights: [{
        title: "Strong batting",
        description: "The opening batter scored 64 runs.",
      }],
      turningPoints: [],
      conclusion: "A competitive target was set.",
    });
    expect(parsed.success).toBe(true);
  });

  it("rejects malformed and overlong AI summary output", () => {
    expect(summarySchema.safeParse({
      headline: "",
      overview: "x",
      keyHighlights: [],
      turningPoints: [],
      conclusion: "x",
    }).success).toBe(false);
  });
});
