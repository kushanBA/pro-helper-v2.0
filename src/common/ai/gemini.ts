import { env } from "../../config/env.ts";
import { AppError } from "../errors/app-error.ts";

const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${env.GEMINI_MODEL}:generateContent`;
const TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 3;
const RETRY_STATUSES = new Set([429, 500, 503]); // rate-limited / transient / overloaded

// Minimal shape of the parts of the Gemini response we read.
type GeminiResponse = {
  candidates?: { content?: { parts?: { text?: string }[] } }[];
};

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function isAiConfigured(): boolean {
  return Boolean(env.GEMINI_API_KEY);
}

// One request attempt. Returns the parsed JSON, or null if the failure is
// worth retrying (overloaded / timeout / transient network error).
async function attempt(prompt: string): Promise<{ ok: true; value: unknown } | { ok: false }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${ENDPOINT}?key=${env.GEMINI_API_KEY}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      if (RETRY_STATUSES.has(response.status)) return { ok: false }; // retryable
      throw new AppError(502, "AI service returned an error"); // e.g. 400/403: don't retry
    }

    const data = (await response.json()) as GeminiResponse;
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof text !== "string") throw new AppError(502, "AI service returned no result");
    return { ok: true, value: JSON.parse(text) };
  } catch (err) {
    if (err instanceof AppError) throw err;
    return { ok: false }; // timeout / network / bad JSON: retryable
  } finally {
    clearTimeout(timeout);
  }
}

// Sends the prompt to Gemini in JSON mode and returns the parsed JSON value.
// Retries transient "busy" errors. Caller validates the shape of the result.
export async function generateJson(prompt: string): Promise<unknown> {
  if (!env.GEMINI_API_KEY) {
    throw new AppError(503, "AI suggestions are not configured");
  }

  for (let i = 1; i <= MAX_ATTEMPTS; i++) {
    const result = await attempt(prompt);
    if (result.ok) return result.value;
    if (i < MAX_ATTEMPTS) await delay(400 * i); // brief backoff before retrying
  }

  throw new AppError(502, "AI service is busy, please try again");
}
