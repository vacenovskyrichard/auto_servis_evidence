// Demo režim: data se ukládají jen do tohoto prohlížeče (localStorage + IndexedDB).
// Slouží k vyzkoušení appky bez Supabase. Stejné rozhraní jako backend-supabase.js.
import { uuid, extFor } from './ui.js';

const KEY = 'autoservis_demo_v1';
const TABLES = ['vehicles', 'jobs', 'job_items', 'job_notes', 'files'];

export function createLocalBackend() {
  let db = { seq: 0, settings: {} };
  try { db = { ...db, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { /* poškozená data */ }
  TABLES.forEach(t => { db[t] ||= []; });
  const persist = () => localStorage.setItem(KEY, JSON.stringify(db));
  const now = () => new Date().toISOString();
  const clone = x => structuredClone(x);

  function save(table, row) {
    const data = { ...row };
    delete data.vehicle;
    if (data.id) {
      const i = db[table].findIndex(r => r.id === data.id);
      if (i < 0) throw new Error('Záznam nenalezen');
      db[table][i] = { ...db[table][i], ...data, updated_at: now() };
      persist();
      return clone(db[table][i]);
    }
    const r = { id: uuid(), created_at: now(), updated_at: now(), ...data };
    db[table].push(r);
    persist();
    return clone(r);
  }
  const remove = (table, pred) => { db[table] = db[table].filter(r => !pred(r)); persist(); };
  const withVehicle = j => ({ ...clone(j), vehicle: clone(db.vehicles.find(v => v.id === j.vehicle_id) || {}) });

  // --- IndexedDB pro soubory ---
  let idbP;
  const idb = () => idbP ||= new Promise((res, rej) => {
    const r = indexedDB.open('autoservis_demo_files', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('blobs');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  async function idbOp(mode, fn) {
    const d = await idb();
    return new Promise((res, rej) => {
      const tx = d.transaction('blobs', mode);
      const req = fn(tx.objectStore('blobs'));
      tx.oncomplete = () => res(req?.result);
      tx.onerror = () => rej(tx.error);
    });
  }
  const urlCache = new Map();

  async function uploadRaw(blob, ext, folder = 'misc') {
    const path = `demo/${folder}/${uuid()}.${ext}`;
    await idbOp('readwrite', st => st.put(blob, path));
    return path;
  }
  async function removeRaw(paths) {
    for (const p of paths.filter(Boolean)) {
      await idbOp('readwrite', st => st.delete(p));
      if (urlCache.has(p)) { URL.revokeObjectURL(urlCache.get(p)); urlCache.delete(p); }
    }
  }

  const api = {
    mode: 'local',
    async getUser() { return { id: 'demo', email: 'demo' }; },
    async signIn() { return { id: 'demo' }; },
    async signOut() {},

    async listVehicles() { return clone(db.vehicles).sort((a, b) => b.updated_at.localeCompare(a.updated_at)); },
    async getVehicle(id) { const v = db.vehicles.find(x => x.id === id); if (!v) throw new Error('Vozidlo nenalezeno'); return clone(v); },
    async saveVehicle(v) { return save('vehicles', v); },
    async deleteVehicle(id) {
      const files = db.files.filter(f => f.vehicle_id === id);
      const jobs = db.jobs.filter(j => j.vehicle_id === id);
      await removeRaw([...files.flatMap(f => [f.path, f.thumb_path]), ...jobs.flatMap(j => [j.signature_path, j.handover_signature_path])]);
      const jobIds = new Set(jobs.map(j => j.id));
      remove('files', f => f.vehicle_id === id);
      remove('job_items', i => jobIds.has(i.job_id));
      remove('job_notes', i => jobIds.has(i.job_id));
      remove('jobs', j => j.vehicle_id === id);
      remove('vehicles', v => v.id === id);
    },

    async listJobs() {
      return db.jobs.map(withVehicle).sort((a, b) => (b.received_at || '').localeCompare(a.received_at || ''));
    },
    async getJob(id) { const j = db.jobs.find(x => x.id === id); if (!j) throw new Error('Zakázka nenalezena'); return withVehicle(j); },
    async saveJob(j) {
      if (!j.id) {
        j = { status: 'prijato', inspection: {}, accessories: [], received_at: now(), number: ++db.seq, ...j };
      } else {
        j = { ...j }; delete j.number;
      }
      return withVehicle(save('jobs', j));
    },
    async deleteJob(id) {
      const job = db.jobs.find(x => x.id === id);
      const files = db.files.filter(f => f.job_id === id);
      await removeRaw([...files.flatMap(f => [f.path, f.thumb_path]), job?.signature_path, job?.handover_signature_path]);
      remove('files', f => f.job_id === id);
      remove('job_items', i => i.job_id === id);
      remove('job_notes', i => i.job_id === id);
      remove('jobs', j => j.id === id);
    },

    async listItems(jobId) { return clone(db.job_items.filter(i => i.job_id === jobId)).sort((a, b) => a.created_at.localeCompare(b.created_at)); },
    async saveItem(i) { return save('job_items', i); },
    async deleteItem(id) { remove('job_items', i => i.id === id); },

    async listNotes(jobId) { return clone(db.job_notes.filter(i => i.job_id === jobId)).sort((a, b) => b.created_at.localeCompare(a.created_at)); },
    async addNote(n) { return save('job_notes', n); },
    async deleteNote(id) { remove('job_notes', i => i.id === id); },

    async listFiles({ job_id, vehicle_id } = {}) {
      return clone(db.files.filter(f =>
        (job_id === undefined || (job_id === null ? !f.job_id : f.job_id === job_id)) &&
        (!vehicle_id || f.vehicle_id === vehicle_id)));
    },
    async uploadFile({ blob, thumb, name, mime, kind, category, job_id, vehicle_id }) {
      const path = await uploadRaw(blob, extFor(mime, name), vehicle_id);
      const thumb_path = thumb ? await uploadRaw(thumb, 'jpg', vehicle_id) : null;
      return save('files', { path, thumb_path, name, mime, kind, category, job_id: job_id || null, vehicle_id, size: (blob.size || 0) + (thumb?.size || 0) });
    },
    async updateFile(f) { return save('files', { id: f.id, category: f.category, name: f.name }); },
    async deleteFile(f) { await removeRaw([f.path, f.thumb_path]); remove('files', x => x.id === f.id); },
    uploadRaw,
    removeRaw,
    async fileUrls(paths) {
      const out = {};
      for (const p of new Set(paths.filter(Boolean))) {
        if (!urlCache.has(p)) {
          const blob = await idbOp('readonly', st => st.get(p));
          if (blob) urlCache.set(p, URL.createObjectURL(blob));
        }
        if (urlCache.has(p)) out[p] = urlCache.get(p);
      }
      return out;
    },

    async getSettings() { return clone(db.settings || {}); },
    async saveSettings(data) { db.settings = data; persist(); },
    async storageUsed() { return db.files.reduce((s, f) => s + (f.size || 0), 0); },
    async exportAll() {
      const o = { exported_at: now() };
      TABLES.forEach(t => { o[t] = clone(db[t]); });
      o.settings = clone(db.settings);
      return o;
    },
    async wipe() {
      localStorage.removeItem(KEY);
      const d = await idb(); d.close(); idbP = null;
      await new Promise(res => { const r = indexedDB.deleteDatabase('autoservis_demo_files'); r.onsuccess = r.onerror = r.onblocked = res; });
    },
  };
  return api;
}
