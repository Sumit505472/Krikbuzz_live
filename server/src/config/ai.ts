import { GoogleGenAI } from "@google/genai";
import { env } from "./env.js";

let client: GoogleGenAI | undefined;

export function getGemini() {
  const { GEMINI_API_KEY: apiKey, GEMINI_MODEL: model, GEMINI_TIMEOUT_MS: timeout } = env;
  if (!apiKey || !model) throw new Error("Gemini is not configured");

  client ??= new GoogleGenAI({
    apiKey,
    // The SDK also sends this as X-Server-Timeout. Gemini rejects values below
    // ten seconds. The per-request abort signal still enforces our local timeout.
    httpOptions: { timeout: Math.max(timeout, 10_000), retryOptions: { attempts: 1 } },
  });
  return { client, model, timeout };
}
