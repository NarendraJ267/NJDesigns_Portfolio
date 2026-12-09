// POST { url } → removes an uploaded file (owner only)
import { del } from "@vercel/blob";
import { isOwner, json, fail } from "./_lib.js";

export async function POST(request) {
  try {
    if (!isOwner(request)) return json({ error: "Please sign in again." }, 401);
    const { url } = await request.json().catch(() => ({}));
    let u;
    try { u = new URL(url); } catch { return json({ error: "Invalid file." }, 400); }
    if (!u.hostname.endsWith(".blob.vercel-storage.com") || !u.pathname.startsWith("/media/")) {
      return json({ error: "Invalid file." }, 400);
    }
    await del(url);
    return json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
