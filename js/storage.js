/*
 * NJDesigns storage layer
 * -----------------------
 * The site talks to one API: NJStore.use("user" | "db" | "assets" | "downloads").
 * Which backend answers depends on the environment the page is running in:
 *
 *   claude  – published as a Claude artifact. Data goes to Claude's shared
 *             artifact database and asset store (window.claude.use).
 *   vercel  – served from your website on Vercel. Projects and the Journey
 *             are saved through the /api routes to Vercel Blob, so everyone
 *             who opens the link sees them. Only the signed-in owner
 *             (password = ADMIN_PASSWORD on Vercel) can add or change things.
 *   local   – opened by double-clicking index.html (file://).
 *             Data goes to this browser's IndexedDB: projects, drafts and the
 *             Journey as documents, uploaded images/videos/PDFs as Blobs.
 *
 * Choosing the environment (first match wins):
 *   1. URL parameter      ?env=claude | ?env=vercel | ?env=local
 *   2. <html data-env="claude|vercel|local|auto">
 *   3. auto – "claude" inside Claude, "local" for file://, otherwise "vercel".
 *
 * Editing in the local environment is on for file://, localhost and 127.0.0.1.
 * On any other host add ?edit=1 once (remembered for the tab) to edit.
 */
(function () {
  "use strict";

  const qs = new URLSearchParams(location.search);
  const hasClaude = () => !!(window.claude && typeof window.claude.use === "function");

  function pickEnv() {
    const want = (qs.get("env") || document.documentElement.dataset.env || "auto").toLowerCase();
    if (want === "claude") return hasClaude() ? "claude" : "local"; // can't use Claude outside Claude
    if (want === "local") return "local";
    if (want === "vercel") return "vercel";
    if (hasClaude()) return "claude";
    // Opened by double-clicking the file → this browser only. Served from a website → Vercel.
    return location.protocol === "file:" ? "local" : "vercel";
  }
  const ENV = pickEnv();

  /* ------------------------------------------------------------------ */
  /* Local backend: IndexedDB                                            */
  /* ------------------------------------------------------------------ */
  const DB_NAME = "njdesigns", DB_VER = 1, DOCS = "docs", FILES = "files";
  let dbp = null;
  function idb() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      if (!window.indexedDB) return rej(new Error("This browser has no IndexedDB storage."));
      const r = indexedDB.open(DB_NAME, DB_VER);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains(DOCS)) d.createObjectStore(DOCS);
        if (!d.objectStoreNames.contains(FILES)) d.createObjectStore(FILES);
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error || new Error("Couldn’t open local storage."));
    });
    return dbp;
  }
  async function tx(store, mode, fn) {
    const d = await idb();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode), s = t.objectStore(store);
      let out;
      Promise.resolve(fn(s)).then(v => { out = v; });
      t.oncomplete = () => res(out);
      t.onerror = t.onabort = () => rej(t.error || new Error("Local storage error."));
    });
  }
  const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  /* Asset URLs. Blob URLs only live for one page load, so documents store a
     stable reference ("njasset:<id>") and we swap in a fresh blob URL on read. */
  const REF = "njasset:";
  const urlById = new Map(), idByUrl = new Map();
  async function blobUrl(id) {
    if (urlById.has(id)) return urlById.get(id);
    const rec = await tx(FILES, "readonly", s => req(s.get(id)));
    if (!rec) return "";
    const u = URL.createObjectURL(rec.blob);
    urlById.set(id, u); idByUrl.set(u, id);
    return u;
  }
  async function deepMap(v, fn) {
    if (typeof v === "string") return fn(v);
    if (Array.isArray(v)) return Promise.all(v.map(x => deepMap(x, fn)));
    if (v && typeof v === "object") {
      const o = {};
      for (const k of Object.keys(v)) o[k] = await deepMap(v[k], fn);
      return o;
    }
    return v;
  }
  const toStored = v => deepMap(v, s => (idByUrl.has(s) ? REF + idByUrl.get(s) : s));
  const toLive = v => deepMap(v, s => (s.startsWith(REF) ? blobUrl(s.slice(REF.length)) : s));

  /* Live updates: listeners in this tab plus other open tabs (BroadcastChannel). */
  const listeners = new Set();
  const bc = "BroadcastChannel" in window ? new BroadcastChannel("njdesigns-store") : null;
  function changed(coll) {
    listeners.forEach(l => l.coll === coll && l.fire());
    if (bc) bc.postMessage({ coll });
  }
  if (bc) bc.onmessage = e => listeners.forEach(l => l.coll === e.data.coll && l.fire());

  const key = (c, id) => c + "/" + id;
  async function readColl(c) {
    const rows = await tx(DOCS, "readonly", s => {
      const range = IDBKeyRange.bound(c + "/", c + "/￿");
      return Promise.all([req(s.getAllKeys(range)), req(s.getAll(range))]);
    });
    const [keys, vals] = rows;
    return Promise.all(keys.map(async (k, i) => {
      const data = await toLive(vals[i]);
      return { id: String(k).slice(c.length + 1), exists: true, data: () => data };
    }));
  }
  async function readDoc(c, id) {
    const v = await tx(DOCS, "readonly", s => req(s.get(key(c, id))));
    const data = v === undefined ? undefined : await toLive(v);
    return { id, exists: v !== undefined, data: () => data };
  }

  function localDoc(c, id) {
    return {
      id,
      async get() { return readDoc(c, id); },
      async set(data) {
        const v = await toStored(JSON.parse(JSON.stringify(data)));
        await tx(DOCS, "readwrite", s => req(s.put(v, key(c, id))));
        changed(c);
      },
      async update(data) {
        const cur = (await readDoc(c, id)).data() || {};
        return this.set({ ...cur, ...data });
      },
      async delete() {
        await tx(DOCS, "readwrite", s => req(s.delete(key(c, id))));
        changed(c);
      },
      onSnapshot(cb, err) {
        const l = { coll: c, fire: () => readDoc(c, id).then(cb, e => err && err(e)) };
        listeners.add(l); l.fire();
        return () => listeners.delete(l);
      }
    };
  }
  const localDb = {
    collection(c) {
      return {
        doc: id => localDoc(c, id),
        async get() { return { docs: await readColl(c) }; },
        onSnapshot(cb, err) {
          const l = { coll: c, fire: () => readColl(c).then(docs => cb({ docs, size: docs.length, empty: !docs.length }), e => err && err(e)) };
          listeners.add(l); l.fire();
          return () => listeners.delete(l);
        }
      };
    }
  };

  const localAssets = {
    async upload(file) {
      const id = "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      await tx(FILES, "readwrite", s => req(s.put({ blob: file, name: file.name, type: file.type, size: file.size }, id)));
      const url = await blobUrl(id);
      return { id, url, contentType: file.type, name: file.name, size: file.size };
    },
    async delete(id) {
      await tx(FILES, "readwrite", s => req(s.delete(id)));
      const u = urlById.get(id);
      if (u) { URL.revokeObjectURL(u); urlById.delete(id); idByUrl.delete(u); }
    }
  };

  const localDownloads = {
    async save({ filename, data }) {
      const blob = data instanceof Blob ? data : new Blob([data]);
      const u = URL.createObjectURL(blob), a = document.createElement("a");
      a.href = u; a.download = filename || "download"; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 4000);
    }
  };

  function localCanEdit() {
    const localHost = location.protocol === "file:" || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    try {
      if (qs.get("edit") === "1") sessionStorage.setItem("nj-edit", "1");
      if (qs.get("edit") === "0") sessionStorage.removeItem("nj-edit");
      return localHost || sessionStorage.getItem("nj-edit") === "1";
    } catch (e) { return localHost; }
  }
  const localUser = { async canEdit() { return localCanEdit(); } };

  const LOCAL = { user: localUser, db: localDb, assets: localAssets, downloads: localDownloads };

  /* ------------------------------------------------------------------ */
  /* Vercel backend: /api routes + Vercel Blob                          */
  /* Everyone sees published projects and the Journey; only the signed- */
  /* in owner sees drafts and can change things.                        */
  /* ------------------------------------------------------------------ */
  const TOKEN_KEY = "nj-owner-token";
  function token() {
    try {
      const t = localStorage.getItem(TOKEN_KEY);
      if (!t) return null;
      if (!(+t.split(".")[0] > Date.now())) { localStorage.removeItem(TOKEN_KEY); return null; }
      return t;
    } catch (e) { return null; }
  }
  const dropToken = () => { try { localStorage.removeItem(TOKEN_KEY); } catch (e) {} };

  async function api(path, body) {
    const t = token(), headers = {};
    if (body) headers["content-type"] = "application/json";
    if (t) headers.authorization = "Bearer " + t;
    const r = await fetch("/api/" + path, { method: body ? "POST" : "GET", headers, body: body ? JSON.stringify(body) : undefined, cache: "no-store" });
    let j = null;
    try { j = await r.json(); } catch (e) {}
    if (!r.ok) {
      if (r.status === 401 && path !== "login") dropToken();
      const err = new Error((j && j.error) || "Request failed (" + r.status + ")");
      err.code = r.status;
      throw err;
    }
    return j;
  }

  const S = { projects: {}, drafts: {}, site: {} };
  let loadP = null, ownerMode = false;
  function load() {
    if (loadP) return loadP;
    loadP = (async () => {
      let d = null;
      if (token()) {
        try { d = await api("data?owner=1"); ownerMode = true; } catch (e) { if (e.code !== 401) throw e; }
      }
      if (!d) d = await api("data");
      S.projects = d.projects || {}; S.drafts = d.drafts || {}; S.site = d.site || {};
    })();
    loadP.catch(() => { loadP = null; });
    return loadP;
  }

  const vListeners = new Set();
  const vFire = c => vListeners.forEach(l => l.coll === c && l.fire());
  const clone = v => JSON.parse(JSON.stringify(v));
  const vDocSnap = (c, id) => { const v = S[c] && S[c][id]; return { id, exists: v !== undefined, data: () => (v === undefined ? undefined : clone(v)) }; };
  const vCollSnap = c => { const docs = Object.keys(S[c] || {}).map(id => vDocSnap(c, id)); return { docs, size: docs.length, empty: !docs.length }; };

  // Changes made within ~1 s are sent together, so typing doesn't use up free monthly operations.
  let queue = [], qTimer = null, chain = Promise.resolve();
  function enqueue(op) {
    return new Promise((res, rej) => {
      const same = queue.find(q => q.op.coll === op.coll && q.op.id === op.id);
      if (same) { same.op = op; same.waiters.push({ res, rej }); }   // newer change replaces the older one
      else queue.push({ op, waiters: [{ res, rej }] });
      clearTimeout(qTimer);
      qTimer = setTimeout(flush, 1000);
    });
  }
  function flush() {
    const batch = queue; queue = []; qTimer = null;
    if (!batch.length) return chain;
    chain = chain.then(() => api("data", { ops: batch.map(b => b.op) }))
      .then(() => batch.forEach(b => b.waiters.forEach(w => w.res())),
            e => batch.forEach(b => b.waiters.forEach(w => w.rej(e))));
    return chain;
  }
  addEventListener("pagehide", () => { if (queue.length) flush(); });

  function vDoc(c, id) {
    return {
      id,
      async get() { await load(); return vDocSnap(c, id); },
      async set(data) {
        if (!ownerMode) throw new Error("Please sign in first.");
        const v = clone(data); S[c][id] = v; vFire(c);
        return enqueue({ coll: c, id, data: v });
      },
      async update(data) { await load(); return this.set({ ...(S[c][id] || {}), ...data }); },
      async delete() {
        if (!ownerMode) throw new Error("Please sign in first.");
        delete S[c][id]; vFire(c);
        return enqueue({ coll: c, id, data: null });
      },
      onSnapshot(cb, err) {
        const l = { coll: c, fire: () => load().then(() => cb(vDocSnap(c, id)), e => err && err(e)) };
        vListeners.add(l); l.fire();
        return () => vListeners.delete(l);
      }
    };
  }
  const vercelDb = {
    collection(c) {
      if (!(c in S)) throw new Error("Unknown collection: " + c);
      return {
        doc: id => vDoc(c, id),
        async get() { await load(); return vCollSnap(c); },
        onSnapshot(cb, err) {
          const l = { coll: c, fire: () => load().then(() => cb(vCollSnap(c)), e => err && err(e)) };
          vListeners.add(l); l.fire();
          return () => vListeners.delete(l);
        }
      };
    }
  };

  let blobClient = null;
  const vercelAssets = {
    async upload(file) {
      if (!token()) throw new Error("Please sign in again.");
      blobClient = blobClient || import("/js/blob-client.js");
      const { upload } = await blobClient;
      const safe = (file.name || "file").replace(/[^\w.-]+/g, "-").slice(-80);
      const b = await upload("media/" + safe, file, {
        access: "public",
        handleUploadUrl: "/api/upload",
        headers: { authorization: "Bearer " + token() },
        contentType: file.type || undefined
      });
      return { id: b.url, url: b.url, contentType: b.contentType || file.type, name: file.name, size: file.size };
    },
    async delete(id) {
      if (typeof id === "string" && /^https:\/\//.test(id)) await api("delete", { url: id });
    }
  };

  const vercelUser = {
    async canEdit() {
      if (!token()) return false;
      try { await load(); } catch (e) { return false; }
      return ownerMode;
    }
  };

  const VERCEL = { user: vercelUser, db: vercelDb, assets: vercelAssets, downloads: localDownloads };

  /* ------------------------------------------------------------------ */
  /* Public API                                                          */
  /* ------------------------------------------------------------------ */
  window.NJStore = {
    env: ENV,
    label: ENV === "claude" ? "Claude artifact storage" : ENV === "vercel" ? "Vercel (visible to everyone)" : "This browser (IndexedDB)",
    async signIn(password) {
      const { token: t } = await api("login", { password });
      try { localStorage.setItem(TOKEN_KEY, t); } catch (e) { throw new Error("This browser blocks storage, so sign-in can’t be remembered."); }
    },
    signOut() { dropToken(); },
    async use(name) {
      if (ENV === "claude") return window.claude.use(name);
      if (ENV === "vercel") {
        if (!(name in VERCEL)) throw new Error("Unknown capability: " + name);
        if (name === "db") await load();
        if (name === "assets" && !token()) throw new Error("Sign in to upload.");
        return VERCEL[name];
      }
      if (!(name in LOCAL)) throw new Error("Unknown capability: " + name);
      if (name === "db" || name === "assets") await idb(); // fail early if storage is blocked
      return LOCAL[name];
    },
    /* Copy everything out of local storage as one JSON file (images included),
       and load it back – handy for moving data between browsers. */
    async exportLocal() {
      const docs = {}, files = {};
      await tx(DOCS, "readonly", s => Promise.all([req(s.getAllKeys()), req(s.getAll())]).then(([k, v]) => k.forEach((kk, i) => { docs[kk] = v[i]; })));
      const recs = await tx(FILES, "readonly", s => Promise.all([req(s.getAllKeys()), req(s.getAll())]));
      for (let i = 0; i < recs[0].length; i++) {
        const r = recs[1][i];
        files[recs[0][i]] = { name: r.name, type: r.type, data: await new Promise(res => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.readAsDataURL(r.blob); }) };
      }
      return { app: "njdesigns", version: 1, exported: new Date().toISOString(), docs, files };
    },
    async importLocal(dump) {
      if (!dump || dump.app !== "njdesigns") throw new Error("That isn’t an NJDesigns backup file.");
      for (const [id, f] of Object.entries(dump.files || {})) {
        const blob = await (await fetch(f.data)).blob();
        await tx(FILES, "readwrite", s => req(s.put({ blob, name: f.name, type: f.type, size: blob.size }, id)));
      }
      const colls = new Set();
      await tx(DOCS, "readwrite", s => Promise.all(Object.entries(dump.docs || {}).map(([k, v]) => { colls.add(k.split("/")[0]); return req(s.put(v, k)); })));
      colls.forEach(changed);
    }
  };
})();
