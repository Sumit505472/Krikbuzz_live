import { getGemini } from "../config/ai.js";
import { withTimeout } from "../utils/withTimeout.js";

interface JsonRequest {
  systemInstruction: string;
  contents: string;
  responseJsonSchema: Record<string, unknown>;
  timeoutMs?: number;
}

export async function generateJson(request: JsonRequest): Promise<unknown> {
  const { client, model, timeout } = getGemini();
  const timeoutMs = request.timeoutMs ?? timeout;
  const response = await withTimeout(
    client.models.generateContent({
      model,
      contents: request.contents,
      config: {
        systemInstruction: request.systemInstruction,
        responseMimeType: "application/json",
        responseJsonSchema: request.responseJsonSchema,
        automaticContinuation: false,
        abortSignal: AbortSignal.timeout(timeoutMs),
      },
    }),
    timeoutMs,
    "Gemini request timed out",
  );
  if (response.candidates?.length !== 1 || response.candidates[0].finishReason !== "STOP") {
    throw new Error("Incomplete Gemini response");
  }
  const text = response.text;
  if (!text) throw new Error("Missing Gemini output");
  return JSON.parse(text);
}
