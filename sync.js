'use strict';
/* Optional Supabase sync. The local database stays the source of truth and works fully offline.
   Local changes are queued in an outbox and pushed when online; remote changes are pulled by a server cursor.
   Conflict rule: last edit wins (per record). Files go to a private storage bucket. */
const Sync = (() => {
  let sb = null, session = null, syncing = false, timer = null;
  const info = { last: 0, error: '', pending: 0, busy: false };
  const api = { info, onChanged: null, onStatus: null };
  const ping = () => { api.onStatus && api.onStatus(); };

  const eq = (a, b) => {
    if (a === b) return true;
    if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every(k => eq(a[k], b[k]));
  };

  api.available = () => typeof SB_URL === 'string' && !!SB_URL && typeof supabase !== 'undefined';
  api.user = () => session && session.user;

  api.init = async (client) => {
    if (client) sb = client;
    else {
      if (!api.available()) return;
      sb = supabase.createClient(SB_URL, SB_KEY, { auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false } });
    }
    const { data } = await sb.auth.getSession(); session = data.session;
    sb.auth.onAuthStateChange((ev, s) => { session = s; setTimeout(() => { ping(); if (s) schedule(500); }, 0); });
    onLocalChange = () => { refreshPending(); schedule(3000); };
    window.addEventListener('online', () => schedule(500));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) schedule(800); });
    setInterval(() => { if (!document.hidden) schedule(100); }, 90000);
    await refreshPending(); ping();
    if (session) schedule(300);
  };
  const refreshPending = async () => { info.pending = (await DB.outbox()).length; ping(); };
  function schedule(ms) { clearTimeout(timer); timer = setTimeout(api.syncNow, ms); }

  api.signIn = async (email, password) => { const { error } = await sb.auth.signInWithPassword({ email, password }); return { error }; };
  api.signUp = async (email, password) => { const { data, error } = await sb.auth.signUp({ email, password }); return { error, needsConfirm: !error && !data.session }; };
  api.signOut = async () => { await sb.auth.signOut(); session = null; ping(); };

  async function markAllDirty() {
    for (const s of ['notes', 'routines', 'log', 'items', 'docs']) for (const o of await DB.all(s)) await DB.mark(s, idOf(s, o), 'put', o.updated || o.added || Date.now());
    for (const k of await DB.keys('blobs')) await DB.mark('blobs', k, 'put');
  }

  async function push(uid) {
    const obs = await DB.outbox(), rows = [], blobOps = [];
    for (const o of obs) {
      if (o.store === 'blobs') { blobOps.push(o); continue; }
      let data = {}, del = o.op === 'del';
      if (!del) { const rec = await DB.get(o.store, o.id); if (rec) data = rec; else del = true; }
      rows.push({ user_id: uid, store: o.store, id: o.id, data, updated: o.t, deleted: del });
    }
    for (let i = 0; i < rows.length; i += 100) {
      const { error } = await sb.from('fm_records').upsert(rows.slice(i, i + 100), { onConflict: 'user_id,store,id' });
      if (error) throw error;
    }
    for (const o of blobOps) {
      const path = `${uid}/${o.id}`, rec = o.op === 'put' ? await DB.get('blobs', o.id) : null;
      if (!rec) { const { error } = await sb.storage.from('fm-files').remove([path]); if (error) throw error; continue; }
      const { error } = await sb.storage.from('fm-files').upload(path, rec.blob, { upsert: true, contentType: rec.blob.type || 'application/octet-stream' });
      if (error) throw error;
    }
    for (const o of obs) { const cur = await DB.get('kv', o.key); if (cur && cur.t === o.t) await DB.delRaw('kv', o.key); }
  }

  async function pull(s) {
    const from = Math.max(0, (s.lastPull || 0) - 5000);
    let max = s.lastPull || 0, changed = 0, off = 0;
    const ob = new Map((await DB.outbox()).map(x => [x.key, x]));
    for (;;) {
      const { data, error } = await sb.from('fm_records').select('store,id,data,updated,deleted,synced').gt('synced', from).order('synced', { ascending: true }).order('id', { ascending: true }).range(off, off + 499);
      if (error) throw error;
      if (!data.length) break;
      for (const r of data) {
        max = Math.max(max, r.synced);
        const pend = ob.get(`ob|${r.store}|${r.id}`);
        if (pend && pend.t > r.updated) continue;            // local edit is newer: it will be pushed next
        const had = await DB.get(r.store, r.id);
        if (r.deleted) { if (had) { await DB.delRaw(r.store, r.id); if (r.store === 'docs') await DB.delRaw('blobs', r.id); changed++; } }
        else if (!had || !eq(had, r.data)) { await DB.putRaw(r.store, r.data); changed++; }
      }
      if (data.length < 500) break;
      off += 500;
    }
    s.lastPull = max; await DB.putRaw('kv', s);
    return changed;
  }

  api.syncNow = async () => {
    if (!sb || !session || syncing || !navigator.onLine) return;
    syncing = true; info.busy = true; ping();
    try {
      const uid = session.user.id;
      let s = (await DB.get('kv', 'sync')) || { key: 'sync' };
      if (s.uid !== uid) { s = { key: 'sync', uid, lastPull: 0 }; await DB.putRaw('kv', s); await markAllDirty(); }
      await push(uid);
      const changed = await pull(s);
      info.last = Date.now(); info.error = '';
      if (changed && api.onChanged) await api.onChanged(changed);
    } catch (e) { info.error = (e && e.message) || String(e); console.warn('sync failed', e); }
    finally { syncing = false; info.busy = false; await refreshPending(); }
  };

  // files are downloaded on demand the first time they are opened on a device
  api.fetchBlob = async (id) => {
    if (!sb || !session || !navigator.onLine) return null;
    const { data, error } = await sb.storage.from('fm-files').download(`${session.user.id}/${id}`);
    if (error || !data) return null;
    const rec = { id, blob: data }; await DB.putRaw('blobs', rec); return rec;
  };
  return api;
})();
if (typeof module !== 'undefined') module.exports = Sync;
