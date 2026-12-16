// Jj. read — local-first store.
// Everything is written to IndexedDB first (works offline), then queued in an
// outbox that syncs to Supabase whenever the device is online and signed in.
const Store = (() => {
  const BUCKET = 'read-pdfs', T = { docs: 'read_docs', hls: 'read_highlights', settings: 'read_settings' };
  let idb, sb = null, user = null, flushing = false, pulling = false;
  let docs = [], hls = [], settings = null;
  const subs = new Set(), statusSubs = new Set();
  const emit = () => subs.forEach(f => f());
  const say = t => statusSubs.forEach(f => f(t));

  /* ---- IndexedDB ---- */
  const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) });
  const open = () => new Promise((res, rej) => {
    const r = indexedDB.open('jjread', 2);
    r.onupgradeneeded = () => {
      const d = r.result, has = n => d.objectStoreNames.contains(n);
      if (!has('docs')) d.createObjectStore('docs', { keyPath: 'id' });
      if (!has('hls')) d.createObjectStore('hls', { keyPath: 'id' });
      if (!has('files')) d.createObjectStore('files', { keyPath: 'id' });   // {id, blob}
      if (!has('outbox')) d.createObjectStore('outbox', { keyPath: 'k' });  // {k, type, store, id, path, at}
      if (!has('settings')) d.createObjectStore('settings', { keyPath: 'id' }); // {id:'me', data, updated}
    };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  const os = (s, m) => idb.transaction(s, m).objectStore(s);
  const all = s => req(os(s).getAll());
  const get = (s, id) => req(os(s).get(id));
  const put = (s, v) => req(os(s, 'readwrite').put(v));
  const del = (s, id) => req(os(s, 'readwrite').delete(id));
  const keys = s => req(os(s).getAllKeys());

  async function reload() {
    docs = (await all('docs')).filter(d => !d.deleted);
    hls = (await all('hls')).filter(h => !h.deleted);
    settings = (await get('settings', 'me')) || null;
    emit();
  }
  const queue = (type, store, id, extra = {}) =>
    put('outbox', { k: type + ':' + store + ':' + id, type, store, id, at: Date.now(), ...extra });

  /* ---- public: data ---- */
  async function save(store, row) {
    row = { ...row, updated: Date.now() };
    await put(store, row);
    const list = store === 'docs' ? docs : hls, i = list.findIndex(x => x.id === row.id);
    if (row.deleted) { if (i >= 0) list.splice(i, 1) } else if (i < 0) list.push(row); else list[i] = row;
    await queue('row', store, row.id);
    emit(); flushSoon();
    return row;
  }
  const saveDoc = d => save('docs', d);
  async function saveSettings(data) {
    settings = { id: 'me', data, updated: Date.now() };
    await put('settings', settings);
    await queue('row', 'settings', 'me');
    emit(); flushSoon();
  }
  const saveHl = h => save('hls', h);
  const removeHl = id => { const h = hls.find(x => x.id === id); return h && save('hls', { ...h, deleted: true }) };
  async function removeDoc(id) {
    const d = docs.find(x => x.id === id); if (!d) return;
    for (const h of hls.filter(h => h.doc === id)) await save('hls', { ...h, deleted: true });
    await del('files', id);
    if (d.file_path) await queue('rmfile', 'files', id, { path: d.file_path });
    await del('outbox', 'upload:files:' + id);
    await save('docs', { ...d, deleted: true });
  }
  async function addPdf(id, blob, meta) {
    await put('files', { id, blob });
    await queue('upload', 'files', id);
    return saveDoc({ id, file_path: null, ...meta });
  }
  // the PDF bytes: from this device if cached, otherwise download once and keep
  async function getFile(d, onProgress) {
    const f = await get('files', d.id);
    if (f) return f.blob;
    if (!d.file_path) throw new Error('this pdf hasn’t finished uploading from the other device yet');
    if (!navigator.onLine) throw new Error('you’re offline and this pdf isn’t saved on this device yet');
    if (!sb || !user) throw new Error('sign in to download this pdf');
    onProgress && onProgress('downloading…');
    const { data, error } = await sb.storage.from(BUCKET).download(d.file_path);
    if (error) throw error;
    await put('files', { id: d.id, blob: data });
    emit();
    return data;
  }
  const cachedIds = async () => new Set(await keys('files'));
  async function keepAllOffline(onProgress) {
    const have = await cachedIds(), need = docs.filter(d => !have.has(d.id) && d.file_path);
    let n = 0;
    for (const d of need) { onProgress && onProgress(`saving ${++n} / ${need.length}…`); await getFile(d) }
    return need.length;
  }

  /* ---- sync ---- */
  let ft;
  const flushSoon = () => { clearTimeout(ft); ft = setTimeout(sync, 800) };
  async function runOp(op) {
    if (op.type === 'upload') {
      const f = await get('files', op.id), d = await get('docs', op.id);
      if (!f || !d || d.deleted) return;
      const path = user.id + '/' + op.id + '.pdf';
      const { error } = await sb.storage.from(BUCKET).upload(path, f.blob, { upsert: true, contentType: 'application/pdf' });
      if (error) throw error;
      const row = { ...d, file_path: path, updated: Date.now() };
      await put('docs', row);
      const i = docs.findIndex(x => x.id === row.id); if (i >= 0) docs[i] = row;
      await upsert('docs', row);
    } else if (op.type === 'row') {
      const row = await get(op.store, op.id);
      if (row) await upsert(op.store, row);
    } else if (op.type === 'rmfile') {
      await sb.storage.from(BUCKET).remove([op.path]);
    }
  }
  async function upsert(store, row) {
    if (store === 'settings') row = { data: row.data, updated: row.updated };
    const { error } = await sb.from(T[store]).upsert({ ...row, user_id: user.id });
    if (error) throw error;
  }
  async function flush() {
    if (flushing || !sb || !user || !navigator.onLine) return;
    flushing = true;
    try {
      const ops = (await all('outbox')).sort((a, b) => (a.type === 'upload' ? -1 : 0) - (b.type === 'upload' ? -1 : 0) || a.at - b.at);
      let n = 0;
      for (const op of ops) {
        if (op.type === 'upload') say(`uploading pdf ${++n}…`);
        await runOp(op);
        const cur = await get('outbox', op.k);
        if (cur && cur.at === op.at) await del('outbox', op.k); // keep it if it changed while sending
      }
    } finally { flushing = false }
  }
  async function pull() {
    if (pulling || !sb || !user || !navigator.onLine) return;
    pulling = true;
    try {
      const pending = new Set((await all('outbox')).map(o => o.store + ':' + o.id));
      for (const store of ['docs', 'hls']) {
        for (let from = 0; ; from += 1000) {
          const { data, error } = await sb.from(T[store]).select('*').range(from, from + 999);
          if (error) throw error;
          for (const { user_id, ...row } of data) {
            if (pending.has(store + ':' + row.id)) continue;
            const loc = await get(store, row.id);
            if (!loc || (row.updated || 0) > (loc.updated || 0)) {
              await put(store, row);
              if (store === 'docs' && row.deleted) await del('files', row.id);
            }
          }
          if (data.length < 1000) break;
        }
      }
      if (!pending.has('settings:me')) {
        const { data, error } = await sb.from(T.settings).select('data,updated').limit(1);
        if (error) throw error;
        const loc = await get('settings', 'me');
        if (data[0] && (!loc || (data[0].updated || 0) > (loc.updated || 0))) await put('settings', { id: 'me', ...data[0] });
      }
      await reload();
    } finally { pulling = false }
  }
  async function sync() {
    if (!sb || !user) return say(sb ? 'saved on this device · sign in to sync' : 'saved on this device');
    if (!navigator.onLine) return say('offline · changes saved, will sync later');
    try { say('syncing…'); await flush(); await pull(); say('synced'); }
    catch (e) { say('sync paused: ' + (e.message || e)) }
  }

  /* ---- auth ---- */
  async function setUser(u) {
    const changed = (u && u.id) !== (user && user.id);
    user = u || null;
    if (changed) sync();
    emit();
  }
  const need = () => { if (!sb) throw new Error('sync isn’t set up (config.js)') };
  const auth = {
    get user() { return user },
    get enabled() { return !!sb },
    async signIn(email, password) { need(); const { error } = await sb.auth.signInWithPassword({ email, password }); if (error) throw error },
    async signUp(email, password) { need(); const { data, error } = await sb.auth.signUp({ email, password }); if (error) throw error; return !data.session },
    async reset(email) { need(); const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }); if (error) throw error },
    async newPassword(password) { need(); const { error } = await sb.auth.updateUser({ password }); if (error) throw error },
    async signOut() { if (sb) await sb.auth.signOut({ scope: 'local' }); await setUser(null) },
    onRecovery: null,
  };

  async function init() {
    idb = await open();
    await reload();
    const cfg = window.JJREAD_CONFIG || {};
    if (cfg.supabaseUrl && cfg.supabaseAnonKey && window.supabase) {
      sb = supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'jjread-auth' } });
      sb.auth.onAuthStateChange((ev, session) => {
        if (ev === 'PASSWORD_RECOVERY' && auth.onRecovery) auth.onRecovery();
        setUser(session ? session.user : null);
      });
      const { data } = await sb.auth.getSession();   // read from storage: works offline
      await setUser(data.session ? data.session.user : null);
    } else say('saved on this device');
    addEventListener('online', sync);
    addEventListener('offline', () => say('offline · changes saved, will sync later'));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) sync() });
    setInterval(() => { if (!document.hidden) sync() }, 60000);
  }

  return {
    init, auth, sync, saveDoc, saveSettings, saveHl, removeHl, removeDoc, addPdf, getFile, cachedIds, keepAllOffline,
    get docs() { return docs }, get hls() { return hls }, get settings() { return settings && settings.data },
    subscribe: f => subs.add(f), onStatus: f => statusSubs.add(f),
  };
})();
