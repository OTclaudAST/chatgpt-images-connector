import { Buffer } from "node:buffer";

const MODELS = {
  flare: "gpt-image-2.6-flare",
  sunburst: "gpt-image-2.6-sunburst",
} as const;

const SIZES = {
  square: "1024x1024",
  landscape: "1536x1024",
  portrait: "1024x1536",
  auto: "auto",
} as const;

export interface ImageOptions {
  prompt: string;
  model: keyof typeof MODELS;
  shape: keyof typeof SIZES;
  quality: "low" | "medium" | "high";
  transparent: boolean;
}

/** An error whose message is safe and useful to show in the chat. */
export class UserFacingError extends Error {}

// Supabase cuts a request off at 150s. Stop earlier, leaving time to save the image and reply.
const TIMEOUT_MS = 125_000;

/** Creates an image, or edits `sourceUrls` when any are given. Returns PNG bytes. */
export async function requestImage(options: ImageOptions, sourceUrls: string[] = []): Promise<Uint8Array> {
  const apiKey = Deno.env.get("OPENAI_API_KEY")?.trim();
  if (!apiKey) {
    throw new UserFacingError("OPENAI_API_KEY is not set in the Supabase project's Edge Function secrets.");
  }
  const baseUrl = Deno.env.get("OPENAI_BASE_URL") ?? "https://api.openai.com/v1";
  const editing = sourceUrls.length > 0;

  let status: number;
  let body;
  try {
    const response = await fetch(`${baseUrl}/images/${editing ? "edits" : "generations"}`, {
      method: "POST",
      headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: MODELS[options.model],
        prompt: options.prompt,
        size: SIZES[options.shape],
        quality: options.quality,
        background: options.transparent ? "transparent" : "auto",
        output_format: "png",
        ...(editing && { images: sourceUrls.map((image_url) => ({ image_url })) }),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    body = await response.json().catch(() => null);
  } catch (error) {
    if (error instanceof DOMException && error.name === "TimeoutError") {
      throw new UserFacingError(
        "OpenAI took too long, so the request was stopped. It may still be billed. " +
          "Try the flare model, a lower quality, or a simpler prompt.",
      );
    }
    console.error("OpenAI request failed", error);
    throw new UserFacingError("Could not reach OpenAI. Try again in a moment.");
  }

  const base64 = body?.data?.[0]?.b64_json;
  if (status === 200 && base64) return Buffer.from(base64, "base64");

  console.error("OpenAI error", status, body?.error?.type, body?.error?.code);
  throw new UserFacingError(explain(status, body?.error));
}

function explain(status: number, error?: { message?: string; code?: string; type?: string }): string {
  if (status === 401) {
    return "OpenAI rejected the API key. Check OPENAI_API_KEY in the Supabase project's Edge Function secrets.";
  }
  if (error?.code === "moderation_blocked") {
    return "OpenAI's safety system blocked this request. Change the prompt or the source image before trying again.";
  }
  if (error?.type === "insufficient_quota" || error?.code === "insufficient_quota") {
    return "The OpenAI account has no API credit left. Add some at platform.openai.com under Billing. " +
      "A ChatGPT subscription does not include API credit.";
  }
  if (status === 429) return "OpenAI's rate limit was reached. Wait a minute and try again.";
  if (status >= 500) return "OpenAI had a server error. Try again in a moment.";
  return `OpenAI refused the request (${status}): ${error?.message ?? "no reason given"}`;
}
