import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { getGemini } from "../../src/config/ai.js";
import { env } from "../../src/config/env.js";
import { moderateChatMessage } from "../../src/services/moderation.service.js";

it("keeps the local 8s timeout while sending a valid Gemini server deadline", async () => {
  // Exercise the installed SDK's header conversion without calling Google.
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
    candidates: [{
      finishReason: "STOP",
      content: { role: "model", parts: [{ text: '{"allowed":true,"category":"safe"}' }] },
    }],
  }));
  try {
    env.GEMINI_API_KEY = randomUUID();
    env.GEMINI_MODEL = "test-model";
    env.GEMINI_TIMEOUT_MS = 8_000;
    expect(getGemini().timeout).toBe(8_000);
    await expect(moderateChatMessage("Great batting!")).resolves.toEqual({ allowed: true, category: "safe" });
    expect(fetch).toHaveBeenCalledOnce();
    const headers = new Headers(fetch.mock.calls[0][1]?.headers);
    expect(headers.get("X-Server-Timeout")).toBe("10");
  } finally {
    fetch.mockRestore();
  }
});
