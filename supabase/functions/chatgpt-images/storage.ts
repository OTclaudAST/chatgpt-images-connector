import { createClient } from "@supabase/supabase-js";

const BUCKET = "chatgpt-images";
export const LINK_DAYS = 7;

function bucket() {
  const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
  const key = keys.default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const client = createClient(Deno.env.get("SUPABASE_URL")!, key, {
    auth: { persistSession: false },
    // Without a limit, a storage outage would hold up an image that is already paid for.
    global: { fetch: (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(10_000) }) },
  });
  return { storage: client.storage, files: client.storage.from(BUCKET) };
}

/** Saves a PNG in the private bucket and returns its id. */
export async function saveImage(prompt: string, png: Uint8Array): Promise<string> {
  const time = new Date().toISOString().replace(/\D/g, "").slice(0, 14);
  const words = prompt.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "") || "image";
  const id = `${time}-${crypto.randomUUID().slice(0, 8)}-${words}.png`;

  const { storage, files } = bucket();
  const upload = () => files.upload(id, png, { contentType: "image/png" });
  let { error } = await upload();
  if (error && /bucket not found/i.test(error.message)) {
    // First image ever: create the bucket. A parallel request may have just done the same.
    const created = await storage.createBucket(BUCKET, { public: false });
    if (created.error && !/already exists/i.test(created.error.message)) throw created.error;
    ({ error } = await upload());
  }
  if (error) throw error;
  return id;
}

/** Makes a temporary link to a saved image. */
export async function linkTo(id: string, seconds = LINK_DAYS * 86_400): Promise<string> {
  const { data, error } = await bucket().files.createSignedUrl(id, seconds);
  if (error) throw error;
  return data.signedUrl;
}

/** Lists the newest saved images with fresh links. */
export async function recentImages(limit: number) {
  const { files } = bucket();
  const { data, error } = await files.list("", { limit, sortBy: { column: "created_at", order: "desc" } });
  if (error) throw error;
  return Promise.all(data.map(async ({ name, created_at }) => ({
    image_id: name,
    created_at,
    url: await linkTo(name),
  })));
}
