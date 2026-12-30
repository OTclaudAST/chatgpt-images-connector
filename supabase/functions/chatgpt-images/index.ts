// A connector (MCP server) that lets Claude create and edit images with OpenAI's image models.
import { createHash, timingSafeEqual } from "node:crypto";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { type ImageOptions, requestImage, UserFacingError } from "./openai.ts";
import { makePreview } from "./preview.ts";
import { LINK_DAYS, linkTo, recentImages, saveImage } from "./storage.ts";
import { VIEWER_HTML } from "./viewer.ts";

const VIEWER_URI = "ui://chatgpt-images/viewer.html";
const VIEWER_TYPE = "text/html;profile=mcp-app";
const viewerMeta = { ui: { resourceUri: VIEWER_URI } };

const imageOptions = {
  model: z.enum(["flare", "sunburst"]).default("flare")
    .describe("flare is faster. sunburst is slower, with finer detail and more precise edits."),
  quality: z.enum(["low", "medium", "high"]).default("medium")
    .describe("Higher quality costs more and takes longer. Use low for drafts."),
  transparent: z.boolean().default(false).describe("Transparent background, for logos, stickers and cut-outs."),
};

type ToolResult = {
  content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

/** Turns any failure into a message Claude can pass on. Unexpected details go to the logs only. */
async function reportErrors(work: () => Promise<ToolResult>): Promise<ToolResult> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof UserFacingError)) console.error(error);
    const text = error instanceof UserFacingError
      ? error.message
      : "The connector hit an unexpected error. Details are in the Supabase Edge Function logs.";
    return { isError: true, content: [{ type: "text", text }] };
  }
}

async function deliver(options: ImageOptions, sourceUrls: string[] = []): Promise<ToolResult> {
  const png = await requestImage(options, sourceUrls);

  // Save before making the preview: the preview uses the most CPU time, and Supabase stops a
  // worker that uses too much. A saved image can still be found with list_images.
  let saved: { image_id: string; url: string } | undefined;
  try {
    const image_id = await saveImage(options.prompt, png);
    saved = { image_id, url: await linkTo(image_id) };
  } catch (error) {
    console.error("Saving failed", error);
  }

  const preview = makePreview(png);
  const text = saved
    ? `Image ready.\nimage_id: ${saved.image_id}\nFull-size PNG: ${saved.url}\n\n` +
      `Give the user the full-size link as a Markdown link. It works for ${LINK_DAYS} days. ` +
      `To change this image, call edit_image with the image_id.`
    : "The image was created, but saving it to Supabase Storage failed. At most a preview is available. " +
      "Check the project's storage space and the Edge Function logs before making more images.";
  return {
    content: [
      ...(preview ? [{ type: "image" as const, data: preview, mimeType: "image/jpeg" }] : []),
      { type: "text", text },
    ],
    ...(saved && { structuredContent: { ...saved, prompt: options.prompt } }),
    ...(!saved && !preview && { isError: true }),
  };
}

function createServer() {
  const server = new McpServer({ name: "chatgpt-images", title: "ChatGPT Images", version: "1.0.0" });

  server.registerTool("generate_image", {
    title: "Generate image",
    description: "Create a new image from a text description with OpenAI's image model (ChatGPT Images). " +
      "Each call makes one image and charges the user's OpenAI account a few US cents, " +
      "so make several only when asked. Usually takes 10 to 90 seconds.",
    inputSchema: z.object({
      prompt: z.string().min(1).max(32_000)
        .describe("What to draw: subject, style, setting, lighting, and the exact wording of any text in the image."),
      shape: z.enum(["square", "landscape", "portrait"]).default("square"),
      ...imageOptions,
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    _meta: viewerMeta,
  }, (options) => reportErrors(() => deliver(options)));

  server.registerTool("edit_image", {
    title: "Edit image",
    description: "Change an existing image, or combine up to 4 images into one, with OpenAI's image model. " +
      "Sources are images made by this connector (image_ids) or public https links (image_urls). " +
      "A photo attached to the chat can't be sent directly: ask the user for a public link to it. " +
      "The original is kept. Charges the user's OpenAI account a few US cents per call.",
    inputSchema: z.object({
      prompt: z.string().min(1).max(32_000).describe("What to change, and what must stay the same."),
      image_ids: z.array(z.string().regex(/^[a-z0-9-]+\.png$/)).max(4).default([])
        .describe("image_id values from earlier results or list_images."),
      image_urls: z.array(z.url({ protocol: /^https$/ })).max(4).default([])
        .describe("Public https links to PNG, JPEG or WebP images."),
      shape: z.enum(["auto", "square", "landscape", "portrait"]).default("auto"),
      ...imageOptions,
    }),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    _meta: viewerMeta,
  }, ({ image_ids, image_urls, ...options }) =>
    reportErrors(async () => {
      const count = image_ids.length + image_urls.length;
      if (count < 1 || count > 4) throw new UserFacingError("Give 1 to 4 source images in image_ids or image_urls.");
      // OpenAI downloads saved images through links that expire after 10 minutes.
      const saved = await Promise.all(image_ids.map((id) =>
        linkTo(id, 600).catch((error) => {
          console.error("No link for source image", error);
          throw new UserFacingError(`Could not open saved image "${id}". Use list_images to see what is saved.`);
        })
      ));
      return deliver(options, [...saved, ...image_urls]);
    }));

  server.registerTool("list_images", {
    title: "List saved images",
    description: `List the newest images made with this connector, with fresh links that work for ${LINK_DAYS} days.`,
    inputSchema: z.object({ limit: z.number().int().min(1).max(50).default(10) }),
    annotations: { readOnlyHint: true, openWorldHint: false },
  }, ({ limit }) =>
    reportErrors(async () => {
      const images = await recentImages(limit);
      return { content: [{ type: "text", text: images.length ? JSON.stringify(images) : "No images saved yet." }] };
    }));

  server.registerResource("viewer", VIEWER_URI, { mimeType: VIEWER_TYPE }, () => ({
    contents: [{ uri: VIEWER_URI, mimeType: VIEWER_TYPE, text: VIEWER_HTML }],
  }));

  return server;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest();

/** Returns a refusal, or null when the request carries the right key. */
function checkKey(request: Request): Response | null {
  const expected = Deno.env.get("CONNECTOR_KEY")?.trim() ?? "";
  if (expected.length < 20) {
    return Response.json({ error: "Set CONNECTOR_KEY (20 or more characters) in Edge Function secrets." }, { status: 503 });
  }
  const sent = request.headers.get("x-api-key") ??
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  // Comparing hashes keeps the comparison constant-time for any length.
  if (timingSafeEqual(sha256(sent.trim()), sha256(expected))) return null;
  return Response.json({ error: "Wrong or missing connector key." }, { status: 401 });
}

// Streaming keeps the connection open while OpenAI is working.
const handler = createMcpHandler(createServer, { responseMode: "sse" });

Deno.serve((request) => checkKey(request) ?? handler.fetch(request));
