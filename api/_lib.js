// Shared helpers for the API routes. Files starting with "_" are not routes.
import { createHmac, timingSafeEqual } from "node:crypto";
import { get, put } from "@vercel/blob";

export const PUBLIC_FILE = "db/public.json";
const TOKEN_DAYS = 30;

function secret() {
  const s = process.env.ADMIN_PASSWORD;
  if (!s) throw Object.assign(new Error("ADMIN_PASSWORD is not set in Vercel → Settings → Environment Variables."), { status: 500 });
  return s;
}
const sign = (text) => createHmac("sha256", secret()).update(text).digest("base64url");

function same(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

export function checkPassword(pw) {
  return same(pw || "", secret());
}

export function makeToken() {
  const exp = Date.now() + TOKEN_DAYS * 864e5;
  return `${exp}.${sign("admin:" + exp)}`;
}

export function tokenOk(token) {
  if (!token || typeof token !== "string") return false;
  const [exp, sig] = token.split(".");
  if (!(+exp > Date.now())) return false;
  return same(sig || "", sign("admin:" + exp));
}

export function isOwner(request) {
  const h = request.headers.get("authorization") || "";
  return tokenOk(h.replace(/^Bearer\s+/i, ""));
}

// Drafts live in a file whose name can't be guessed without the password.
export const draftsFile = () => `db/drafts-${sign("drafts").slice(0, 24)}.json`;

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

export function fail(e) {
  const status = e && e.status ? e.status : 500;
  return json({ error: (e && e.message) || "Something went wrong." }, status);
}

export async function readJson(pathname, fresh) {
  const r = await get(pathname, { access: "public", useCache: !fresh });
  if (!r || r.statusCode !== 200 || !r.stream) return null;
  const text = await new Response(r.stream).text();
  try { return JSON.parse(text); } catch { return null; }
}

export function writeJson(pathname, obj) {
  return put(pathname, JSON.stringify(obj), {
    access: "public",
    addRandomSuffix: false,
    allowOverwrite: true,
    contentType: "application/json",
    cacheControlMaxAge: 60,
  });
}
