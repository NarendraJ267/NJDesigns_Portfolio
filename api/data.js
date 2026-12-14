// GET  /api/data           → published projects + Journey (for every visitor, cached ~30 s)
// GET  /api/data?owner=1   → the same plus drafts, always fresh (owner only)
// POST /api/data { ops }   → save changes (owner only)
//      ops: [{ coll: "projects" | "drafts" | "site", id, data }]   data: null deletes
import { PUBLIC_FILE, draftsFile, isOwner, readJson, writeJson, json, fail } from "./_lib.js";

const COLLS = ["projects", "drafts", "site"];
const ID = /^[\w-]{1,80}$/;
const pub = (p) => ({ projects: (p && p.projects) || {}, site: (p && p.site) || {} });

export async function GET(request) {
  try {
    const owner = new URL(request.url).searchParams.get("owner") === "1";
    if (owner) {
      if (!isOwner(request)) return json({ error: "Please sign in again." }, 401);
      const [p, d] = await Promise.all([readJson(PUBLIC_FILE, true), readJson(draftsFile(), true)]);
      return json({ ...pub(p), drafts: (d && d.drafts) || {} });
    }
    const p = await readJson(PUBLIC_FILE, false);
    return json(pub(p), 200, { "cache-control": "public, max-age=0, s-maxage=30, stale-while-revalidate=300" });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(request) {
  try {
    if (!isOwner(request)) return json({ error: "Please sign in again." }, 401);
    const raw = await request.text();
    if (raw.length > 2_000_000) return json({ error: "That change is too large." }, 413);
    const { ops } = JSON.parse(raw || "{}");
    if (!Array.isArray(ops) || !ops.length) return json({ error: "Nothing to save." }, 400);
    for (const op of ops) {
      if (!op || !COLLS.includes(op.coll) || !ID.test(op.id || "")) return json({ error: "Invalid change." }, 400);
    }

    const needPub = ops.some((o) => o.coll !== "drafts"), needDr = ops.some((o) => o.coll === "drafts");
    const [p, d] = await Promise.all([
      needPub ? readJson(PUBLIC_FILE, true) : null,
      needDr ? readJson(draftsFile(), true) : null,
    ]);
    const P = pub(p), D = { drafts: (d && d.drafts) || {} };

    for (const { coll, id, data } of ops) {
      const target = coll === "drafts" ? D.drafts : P[coll];
      if (data === null || data === undefined) delete target[id];
      else target[id] = data;
    }

    await Promise.all([
      needPub ? writeJson(PUBLIC_FILE, { ...P, updated: Date.now() }) : null,
      needDr ? writeJson(draftsFile(), { ...D, updated: Date.now() }) : null,
    ]);
    return json({ ok: true });
  } catch (e) {
    return fail(e);
  }
}
