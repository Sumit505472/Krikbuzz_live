// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("../services/matchApi", () => ({
  useGetSummariesQuery: () => ({
    currentData: {
      matchId: "demo",
      summaries: [{
        id: "summary-1",
        runNumber: 1,
        matchRunId: "first",
        matchId: "demo",
        inningsId: null,
        type: "MATCH",
        status: "COMPLETED",
        source: "DETERMINISTIC",
        headline: "Delhi win the match",
        overview: "Delhi completed the chase successfully.",
        keyHighlights: [{ title: "Top chase", description: "Delhi reached the target." }],
        turningPoints: [{ eventId: "dismissal:1", description: "A key wicket fell." }],
        conclusion: "Delhi win by 6 wickets.",
        statistics: {},
        model: null,
        asOfSequence: 120,
        createdAt: "2026-12-25T00:00:00.000Z",
        updatedAt: "2026-12-25T00:00:00.000Z",
      }],
    },
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));

import { MatchSummaryPanel } from "../components/summary/MatchSummary";

describe("match summaries", () => {
  it("keeps archived summaries out of the current match after rollover", () => {
    const html = renderToStaticMarkup(<MatchSummaryPanel matchId="demo" runId="second" />);
    expect(html).toContain("View previous matches");
    expect(html).not.toContain("Delhi win the match");
    expect(html).toContain("Summaries will appear");
  });

  it("renders deterministic match summary and turning-point timeline", () => {
    const html = renderToStaticMarkup(<MatchSummaryPanel matchId="demo" runId="first" />);
    expect(html).toContain("Match Summary");
    expect(html).toContain("Delhi win the match");
    expect(html).toContain("Top chase");
    expect(html).toContain("A key wicket fell.");
    expect(html).toContain("Deterministic fallback");
  });
});
