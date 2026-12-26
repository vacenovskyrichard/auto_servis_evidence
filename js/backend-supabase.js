// Ukládání dat do Supabase (databáze + úložiště souborů).
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { uuid, extFor } from './ui.js';

const BUCKET = 'files';
// Sloupce, které se při úpravě neposílají (generuje je databáze nebo jsou připojené).
const READONLY = ['vehicle', 'number', 'owner_id', 'created_at', 'updated_at'];

export function createSupabaseBackend(url, key) {
  const sb = createClient(url, key, { auth: { persistSession: true, autoRefreshToken: true } });
  let uid = null;
  const urlCache = new Map(); // path -> { url, exp }

  const t = r => { if (r.error) throw r.error; return r.data; };
  const clean = row => {
    const o = { ...row };
    READONLY.forEach(k => delete o[k]);
    return o;
  };

  async function save(table, row, select = '*') {
    const data = clean(row);
    if (row.id) {
      const id = data.id; delete data.id;
      return t(await sb.from(table).update(data).eq('id', id).select(select).single());
    }
    return t(await sb.from(table).insert(data).select(select).single());
  }

  async function removeRaw(paths) {
    paths = paths.filter(Boolean);
    if (!paths.length) return;
    paths.forEach(p => urlCache.delete(p));
    const r = await sb.storage.from(BUCKET).remove(paths);
    if (r.error) throw r.error;
  }

  async function uploadRaw(blob, ext, folder = 'misc') {
    const path = `${uid}/${folder}/${uuid()}.${ext}`;
    const r = await sb.storage.from(BUCKET).upload(path, blob, { contentType: blob.type || undefined, upsert: false });
    if (r.error) throw r.error;
    return path;
  }

  const jobSelect = '*, vehicle:vehicles(*)';

  const api = {
    mode: 'supabase',

    async getUser() {
      const { data } = await sb.auth.getSession();
      uid = data.session?.user?.id || null;
      return data.session?.user || null;
    },
    async signIn(email, password) {
      const r = await sb.auth.signInWithPassword({ email, password });
      if (r.error) throw r.error;
      uid = r.data.user.id;
      return r.data.user;
    },
    async signOut() { await sb.auth.signOut(); uid = null; },

    // --- vozidla ---
    async listVehicles() { return t(await sb.from('vehicles').select('*').order('updated_at', { ascending: false })); },
    async getVehicle(id) { return t(await sb.from('vehicles').select('*').eq('id', id).single()); },
    saveVehicle: v => save('vehicles', v),
    async deleteVehicle(id) {
      const files = await api.listFiles({ vehicle_id: id });
      const jobs = t(await sb.from('jobs').select('signature_path, handover_signature_path').eq('vehicle_id', id));
      await removeRaw([
        ...files.flatMap(f => [f.path, f.thumb_path]),
        ...jobs.flatMap(j => [j.signature_path, j.handover_signature_path]),
      ]);
      t(await sb.from('vehicles').delete().eq('id', id));
    },

    // --- zakázky ---
    async listJobs() { return t(await sb.from('jobs').select(jobSelect).order('received_at', { ascending: false })); },
    async getJob(id) { return t(await sb.from('jobs').select(jobSelect).eq('id', id).single()); },
    saveJob: j => save('jobs', j, jobSelect),
    async deleteJob(id) {
      const job = await api.getJob(id);
      const files = await api.listFiles({ job_id: id });
      await removeRaw([...files.flatMap(f => [f.path, f.thumb_path]), job.signature_path, job.handover_signature_path]);
      t(await sb.from('jobs').delete().eq('id', id));
    },

    // --- práce a díly ---
    async listItems(jobId) {
      return t(await sb.from('job_items').select('*').eq('job_id', jobId).order('created_at'));
    },
    saveItem: i => save('job_items', i),
    async deleteItem(id) { t(await sb.from('job_items').delete().eq('id', id)); },

    // --- deník ---
    async listNotes(jobId) {
      return t(await sb.from('job_notes').select('*').eq('job_id', jobId).order('created_at', { ascending: false }));
    },
    addNote: n => save('job_notes', n),
    async deleteNote(id) { t(await sb.from('job_notes').delete().eq('id', id)); },

    // --- soubory ---
    async listFiles({ job_id, vehicle_id } = {}) {
      let q = sb.from('files').select('*').order('created_at');
      if (job_id !== undefined) q = job_id === null ? q.is('job_id', null) : q.eq('job_id', job_id);
      if (vehicle_id) q = q.eq('vehicle_id', vehicle_id);
      return t(await q);
    },
    async uploadFile({ blob, thumb, name, mime, kind, category, job_id, vehicle_id }) {
      const ext = extFor(mime, name);
      const path = await uploadRaw(blob, ext, vehicle_id);
      let thumb_path = null;
      if (thumb) thumb_path = await uploadRaw(thumb, 'jpg', vehicle_id);
      return save('files', {
        path, thumb_path, name, mime, kind, category, job_id: job_id || null, vehicle_id,
        size: (blob.size || 0) + (thumb?.size || 0),
      });
    },
    async updateFile(f) { return save('files', { id: f.id, category: f.category, name: f.name }); },
    async deleteFile(f) {
      await removeRaw([f.path, f.thumb_path]);
      t(await sb.from('files').delete().eq('id', f.id));
    },
    uploadRaw,
    removeRaw,
    /** Vrátí { path: dočasná adresa } – soubory jsou soukromé, adresy platí 1 hodinu. */
    async fileUrls(paths) {
      const now = Date.now();
      const out = {};
      const missing = [];
      for (const p of new Set(paths.filter(Boolean))) {
        const c = urlCache.get(p);
        if (c && c.exp > now) out[p] = c.url; else missing.push(p);
      }
      if (missing.length) {
        const r = await sb.storage.from(BUCKET).createSignedUrls(missing, 3600);
        if (r.error) throw r.error;
        for (const it of r.data) {
          if (it.signedUrl) {
            out[it.path] = it.signedUrl;
            urlCache.set(it.path, { url: it.signedUrl, exp: now + 50 * 60 * 1000 });
          }
        }
      }
      return out;
    },

    // --- nastavení ---
    async getSettings() {
      const r = t(await sb.from('settings').select('data').maybeSingle());
      return r?.data || {};
    },
    async saveSettings(data) {
      t(await sb.from('settings').upsert({ owner_id: uid, data }));
    },

    async storageUsed() {
      const rows = t(await sb.from('files').select('size'));
      return rows.reduce((s, r) => s + (r.size || 0), 0);
    },

    async exportAll() {
      const [vehicles, jobs, job_items, job_notes, files, settings] = await Promise.all(
        ['vehicles', 'jobs', 'job_items', 'job_notes', 'files', 'settings'].map(async tb => t(await sb.from(tb).select('*'))));
      return { exported_at: new Date().toISOString(), vehicles, jobs, job_items, job_notes, files, settings };
    },
  };
  return api;
}
