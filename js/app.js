import {
  h, field, inp, txt, sel, segmented, readForm, toast, saveState, debounce,
  fmtDate, fmtDateTime, fmtMoney, fmtNum, fmtSize, toLocalInput, normPlate, norm,
  compressImage, signatureDialog, decodeVin, waLink, download, plural,
} from './ui.js';
import {
  STATUSES, statusInfo, FUELS, FUEL_LEVELS, ACCESSORIES, STATES, STATE_LABEL, CHECKLIST,
  PHOTO_CATS, photoCatLabel, DOC_TYPES, docTypeLabel, WORK_STATUSES, PART_STATUSES,
  DEFAULT_SETTINGS, inspectionIssues,
} from './model.js';
import { initApi } from './api.js';

let api;
let user = null;
let settings = { ...DEFAULT_SETTINGS };
const view = document.getElementById('view');

/** Nahradí obsah prvku; prázdné hodnoty (null/false) a vnořená pole zvládne. */
const fill = (el, ...children) => el.replaceChildren(...children.flat(Infinity).filter(c => c != null && c !== false));

// =====================================================================
// Start a směrování
// =====================================================================

const routes = [
  [/^\/?$/, dashboardView],
  [/^\/novy$/, newIntakeView],
  [/^\/zakazka\/([\w-]+)(?:\/(\w+))?$/, jobView],
  [/^\/vozidla$/, vehiclesView],
  [/^\/vozidlo\/([\w-]+)$/, vehicleView],
  [/^\/mapa$/, mapView],
  [/^\/nastaveni$/, settingsView],
];

let renderId = 0;
async function render() {
  const id = ++renderId;
  const [path, qs] = location.hash.replace(/^#/, '').split('?');
  const params = new URLSearchParams(qs || '');
  document.body.classList.toggle('noauth', !user);
  if (!user) return loginView();
  for (const [re, fn] of routes) {
    const m = (path || '/').match(re);
    if (!m) continue;
    try {
      await fn({ m, params, isCurrent: () => id === renderId });
    } catch (e) {
      console.error(e);
      if (id === renderId) {
        screen({ title: 'Chyba', back: '#/' },
          h('div', { class: 'card' }, h('p', {}, 'Něco se nepovedlo: ' + (e.message || e)),
            h('button', { class: 'btn', onclick: render }, 'Zkusit znovu')));
      }
    }
    return;
  }
  location.hash = '#/';
}

function screen({ title, back, actions = [], tab }, ...children) {
  document.getElementById('title').textContent = title;
  document.title = title + ' · Servis';
  const b = document.getElementById('back');
  b.hidden = !back;
  b.onclick = () => { location.hash = back; };
  document.getElementById('actions').replaceChildren(...actions);
  document.querySelectorAll('.tabbar a').forEach(a => a.classList.toggle('active', a.dataset.tab === tab));
  fill(view, ...children);
}

function loading() {
  fill(view, h('div', { class: 'loading' }, h('div', { class: 'spinner' }), 'Načítám…'));
}

// --- aktualizace appky ---
const WATCH = ['index.html', 'js/app.js', 'js/ui.js', 'js/model.js', 'css/app.css'];
let baseline = null;
async function fingerprint() {
  try {
    const r = await Promise.all(WATCH.map(u => fetch(u, { method: 'HEAD', cache: 'no-store' })
      .then(x => x.ok ? (x.headers.get('etag') || x.headers.get('last-modified') || '') : null)));
    return r.includes(null) ? null : r.join('|');
  } catch { return null; }
}
async function checkUpdate() {
  const f = await fingerprint();
  if (!f) return;
  if (baseline == null) { baseline = f; return; }
  if (f !== baseline && !document.getElementById('update-banner')) {
    document.body.append(h('button', { id: 'update-banner', onclick: () => location.reload() }, '🔄 Je k dispozici nová verze appky – klepni pro načtení'));
  }
}

async function start() {
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  checkUpdate();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
  api = await initApi();
  if (api.mode === 'local') {
    document.getElementById('demo-banner').hidden = false;
  }
  user = await api.getUser();
  if (user) await loadSettings();
  window.addEventListener('hashchange', render);
  render();
}

async function loadSettings() {
  try { settings = { ...DEFAULT_SETTINGS, ...(await api.getSettings()) }; } catch (e) { console.warn(e); }
}

/** Uloží změny zakázky a průběžně ukazuje stav ukládání. */
async function saveJob(job, patch) {
  saveState('saving');
  try {
    const saved = await api.saveJob({ id: job.id, ...patch });
    Object.assign(job, patch, { updated_at: saved.updated_at });
    saveState('saved');
    return saved;
  } catch (e) {
    saveState('error');
    toast('Uložení se nepovedlo: ' + e.message, 'error');
    throw e;
  }
}

// =====================================================================
// Přihlášení
// =====================================================================

function loginView() {
  const form = h('form', {
    class: 'card narrow',
    onsubmit: async e => {
      e.preventDefault();
      const f = readForm(form);
      const btn = form.querySelector('button');
      btn.disabled = true;
      try {
        user = await api.signIn(f.email, f.password);
        await loadSettings();
        render();
      } catch (err) {
        toast('Přihlášení se nepovedlo: ' + (err.message === 'Invalid login credentials' ? 'špatný e-mail nebo heslo' : err.message), 'error');
      } finally { btn.disabled = false; }
    },
  },
  h('div', { class: 'login-logo' }, h('img', { src: 'icons/icon.svg', alt: '' })),
  h('h2', {}, 'Evidence vozidel'),
  field('E-mail', inp('email', '', { type: 'email', autocomplete: 'username', required: true })),
  field('Heslo', inp('password', '', { type: 'password', autocomplete: 'current-password', required: true })),
  h('button', { class: 'btn primary block' }, 'Přihlásit'));
  screen({ title: 'Přihlášení' }, form);
}

// =====================================================================
// Přehled zakázek
// =====================================================================

let dashFilter = 'aktivni';
let dashQuery = '';

function jobMatches(j, q) {
  if (!q) return true;
  const v = j.vehicle || {};
  const hay = norm([v.plate, normPlate(v.plate), v.vin, v.owner_name, v.owner_phone, v.make, v.model, j.number, j.complaint, j.parking_text].join(' '));
  return norm(q).split(/\s+/).every(w => hay.includes(w));
}

function isOverdue(j) {
  return j.due_date && j.status !== 'predano' && j.status !== 'hotovo' && j.due_date < new Date().toISOString().slice(0, 10);
}

async function dashboardView({ isCurrent }) {
  loading();
  const jobs = await api.listJobs();
  if (!isCurrent()) return;

  const order = Object.fromEntries(STATUSES.map((s, i) => [s.k, i]));
  jobs.sort((a, b) => (order[a.status] - order[b.status]) || (a.due_date || '9').localeCompare(b.due_date || '9'));

  const list = h('div', { class: 'list' });
  const chips = h('div', { class: 'chips' });
  const search = h('input', {
    type: 'search', class: 'search', placeholder: 'Hledat SPZ, VIN, majitele…', value: dashQuery,
    oninput: e => { dashQuery = e.target.value; draw(); },
  });

  function draw() {
    const matching = jobs.filter(j => jobMatches(j, dashQuery));
    const counts = { aktivni: matching.filter(j => j.status !== 'predano').length, vse: matching.length };
    STATUSES.forEach(s => { counts[s.k] = matching.filter(j => j.status === s.k).length; });
    const filters = [['aktivni', 'V servisu'], ...STATUSES.map(s => [s.k, s.l]), ['vse', 'Vše']];
    fill(chips, ...filters
      .filter(([k]) => k === 'aktivni' || k === 'vse' || counts[k] > 0 || k === dashFilter)
      .map(([k, l]) => h('button', {
        class: 'chip' + (dashFilter === k ? ' on' : ''),
        style: statusInfo(k).k === k ? { '--c': statusInfo(k).c } : null,
        onclick: () => { dashFilter = k; draw(); },
      }, l, h('span', { class: 'count' }, counts[k]))));
    const shown = matching.filter(j => dashFilter === 'vse' || (dashFilter === 'aktivni' ? j.status !== 'predano' : j.status === dashFilter));
    fill(list, ...(shown.length ? shown.map(jobCard) : [
      h('div', { class: 'empty' },
        jobs.length ? 'Nic neodpovídá filtru.' : 'Zatím žádné zakázky.',
        h('br'),
        h('a', { class: 'btn primary', href: '#/novy' }, '+ Přijmout první auto')),
    ]));
  }
  draw();

  screen({ title: 'Zakázky', tab: 'jobs', actions: [h('a', { class: 'btn primary small', href: '#/novy' }, '+ Příjem')] },
    h('div', { class: 'sticky-tools' }, search, chips), list);
}

function plateBadge(plate) {
  return h('span', { class: 'plate' }, plate || 'bez SPZ');
}

function statusBadge(k) {
  const s = statusInfo(k);
  return h('span', { class: 'badge', style: { '--c': s.c } }, s.l);
}

function jobCard(j) {
  const v = j.vehicle || {};
  const issues = inspectionIssues(j.inspection);
  const zavady = issues.filter(i => i.state === 'zavada').length;
  return h('a', { class: 'card job-card', href: `#/zakazka/${j.id}` },
    h('div', { class: 'row between' }, plateBadge(v.plate), statusBadge(j.status)),
    h('div', { class: 'job-title' }, [v.make, v.model].filter(Boolean).join(' ') || 'Neznámé vozidlo',
      v.year ? h('span', { class: 'muted' }, ' · ' + v.year) : null),
    h('div', { class: 'muted' }, v.owner_name || '', j.complaint ? (v.owner_name ? ' — ' : '') + j.complaint.slice(0, 80) : ''),
    h('div', { class: 'meta' },
      h('span', {}, '#' + (j.number ?? '')),
      j.due_date ? h('span', { class: isOverdue(j) ? 'late' : '' }, '⏱ ' + fmtDate(j.due_date)) : null,
      j.keys_location ? h('span', {}, '🔑 ' + j.keys_location) : null,
      j.parking_text || j.parking_lat != null ? h('span', {}, '📍 ' + (j.parking_text || 'poloha uložena')) : null,
      zavady ? h('span', { class: 'late' }, '⚠ ' + plural(zavady, 'závada', 'závady', 'závad')) : null));
}

// =====================================================================
// Formuláře vozidla a příjmu
// =====================================================================

function vehicleForm(v = {}, { onDuplicate } = {}) {
  const vinInput = inp('vin', v.vin, { class: 'mono upper', maxlength: 17, autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false', placeholder: '17 znaků' });
  const root = h('div', { class: 'grid' });
  const decodeBtn = h('button', {
    type: 'button', class: 'btn small',
    onclick: async () => {
      decodeBtn.disabled = true;
      try {
        const d = await decodeVin(vinInput.value);
        let filled = 0;
        for (const [k, val] of Object.entries(d)) {
          const el = root.querySelector(`[name="${k}"]`);
          if (el && val && !el.value) { el.value = val; filled++; }
        }
        toast(filled ? `Doplněno ${filled} údajů z VIN – zkontroluj je.` : 'Z VIN se nic nového nezjistilo, vyplň ručně.');
      } catch (e) { toast(e.message, 'error'); } finally { decodeBtn.disabled = false; }
    },
  }, 'Dekódovat');
  const plateInput = inp('plate', v.plate, { class: 'mono upper', autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false', placeholder: 'např. 1AB 2345' });
  if (onDuplicate) {
    plateInput.addEventListener('change', () => onDuplicate('plate', plateInput.value));
    vinInput.addEventListener('change', () => onDuplicate('vin', vinInput.value));
  }
  root.append(
    field('SPZ', plateInput),
    field('VIN', h('div', { class: 'row' }, vinInput, decodeBtn)),
    field('Značka', inp('make', v.make, { placeholder: 'Škoda' })),
    field('Model', inp('model', v.model, { placeholder: 'Octavia III' })),
    field('Rok výroby', inp('year', v.year, { type: 'number', inputmode: 'numeric', min: 1900, max: 2100 })),
    field('Motor', inp('engine', v.engine, { placeholder: 'např. 2,0 TDI 110 kW' })),
    field('Palivo', sel('fuel', v.fuel, FUELS)),
    field('Barva', inp('color', v.color)),
    h('h3', { class: 'full' }, 'Majitel'),
    field('Jméno / firma', inp('owner_name', v.owner_name, { autocomplete: 'off' })),
    field('Telefon', inp('owner_phone', v.owner_phone, { type: 'tel', autocomplete: 'off' })),
    field('E-mail', inp('owner_email', v.owner_email, { type: 'email', autocomplete: 'off' })),
    field('Adresa', inp('owner_address', v.owner_address, { autocomplete: 'off' })),
    field('Poznámka k vozidlu', txt('notes', v.notes, { rows: 2 }), { full: true }),
  );
  return root;
}

function readVehicle(root) {
  const d = readForm(root);
  if (d.plate) d.plate = d.plate.toUpperCase();
  if (d.vin) d.vin = d.vin.toUpperCase().replace(/\s/g, '');
  return d;
}

function intakeForm(j = {}) {
  return h('div', { class: 'grid' },
    field('Přijato', inp('received_at', toLocalInput(j.received_at || new Date().toISOString()), { type: 'datetime-local' })),
    field('Termín dokončení', inp('due_date', j.due_date, { type: 'date' })),
    field('Stav tachometru (km)', inp('mileage', j.mileage, { type: 'number', inputmode: 'numeric', min: 0 })),
    field('Palivo v nádrži', segmented('fuel_level', j.fuel_level, FUEL_LEVELS)),
    field('Klíče (kde jsou)', inp('keys_location', j.keys_location, { placeholder: 'např. háček 12' })),
    field('Odhad ceny (Kč)', inp('estimate', j.estimate, { type: 'number', inputmode: 'decimal', min: 0 })),
    field('Požadavek zákazníka / popis závady', txt('complaint', j.complaint, { rows: 4 }), { full: true }),
    h('div', { class: 'field full' },
      h('span', { class: 'field-label' }, 'Věci ve voze'),
      h('div', { class: 'checks' }, ACCESSORIES.map(([k, l]) => h('label', { class: 'check' },
        h('input', { type: 'checkbox', 'data-group': 'accessories', value: k, checked: (j.accessories || []).includes(k) }), l)))),
    field('Další věci ve voze / poznámka', inp('items_in_car', j.items_in_car), { full: true }),
  );
}

// =====================================================================
// Nový příjem
// =====================================================================

async function newIntakeView({ params, isCurrent }) {
  loading();
  const vehicles = await api.listVehicles();
  if (!isCurrent()) return;
  let selected = params.get('v') ? vehicles.find(v => v.id === params.get('v')) || null : null;

  const vehicleBox = h('div');
  const results = h('div', { class: 'results' });
  const search = h('input', {
    type: 'search', class: 'search', placeholder: 'Už u vás bylo? Hledej SPZ, VIN, jméno…',
    oninput: () => drawResults(),
  });

  function drawResults() {
    const q = search.value.trim();
    if (q.length < 2) { fill(results, ); return; }
    const found = vehicles.filter(v => norm([v.plate, normPlate(v.plate), v.vin, v.owner_name, v.make, v.model].join(' ')).includes(norm(q))).slice(0, 6);
    fill(results, ...(found.length ? found.map(v => h('button', {
      type: 'button', class: 'result',
      onclick: () => { selected = v; search.value = ''; fill(results, ); drawVehicle(); },
    }, plateBadge(v.plate), ' ', [v.make, v.model].filter(Boolean).join(' '), h('span', { class: 'muted' }, ' · ' + (v.owner_name || '')))) : [h('div', { class: 'muted small' }, 'Nenalezeno – vyplň nové vozidlo níže.')]));
  }

  let vForm;
  function onDuplicate(kind, value) {
    if (selected || !value) return;
    const nv = kind === 'plate' ? normPlate(value) : value.toUpperCase();
    const dup = vehicles.find(v => kind === 'plate' ? normPlate(v.plate) === nv : (v.vin || '').toUpperCase() === nv);
    if (dup && confirm(`Vozidlo ${dup.plate || dup.vin} (${[dup.make, dup.model].filter(Boolean).join(' ')}, ${dup.owner_name || 'bez majitele'}) už je v evidenci. Použít ho?`)) {
      selected = dup; drawVehicle();
    }
  }
  function drawVehicle() {
    vForm = vehicleForm(selected || {}, { onDuplicate });
    fill(vehicleBox, 
      selected ? h('div', { class: 'notice' }, 'Vozidlo z evidence – změny se uloží i do jeho karty. ',
        h('button', { type: 'button', class: 'link', onclick: () => { selected = null; drawVehicle(); } }, 'Zadat jiné vozidlo')) : null,
      vForm);
  }
  drawVehicle();

  const iForm = intakeForm({});
  const submit = h('button', {
    class: 'btn primary block big',
    onclick: async () => {
      const vdata = readVehicle(vForm);
      if (!vdata.plate && !vdata.vin) { toast('Vyplň aspoň SPZ nebo VIN.', 'error'); return; }
      submit.disabled = true;
      try {
        const vehicle = await api.saveVehicle(selected ? { ...vdata, id: selected.id } : vdata);
        const jdata = readForm(iForm);
        const job = await api.saveJob({ ...jdata, vehicle_id: vehicle.id, status: 'prijato', inspection: {} });
        toast('Zakázka založena');
        location.hash = `#/zakazka/${job.id}`;
      } catch (e) {
        toast('Uložení se nepovedlo: ' + e.message, 'error');
        submit.disabled = false;
      }
    },
  }, 'Založit zakázku');

  screen({ title: 'Nový příjem', back: '#/', tab: 'new' },
    h('div', { class: 'card' }, h('h3', {}, 'Vozidlo'), search, results, vehicleBox),
    h('div', { class: 'card' }, h('h3', {}, 'Příjem'), iForm),
    submit);
}

// =====================================================================
// Detail zakázky
// =====================================================================

const JOB_TABS = [
  ['prehled', 'Přehled', '📋'], ['kontrola', 'Stav vozu', '🔧'], ['prace', 'Práce a díly', '🧾'], ['foto', 'Fotky', '📷'],
  ['dokumenty', 'Dokumenty', '📎'], ['poloha', 'Poloha', '📍'], ['denik', 'Deník', '📝'], ['protokol', 'Protokol', '✍️'],
];

async function jobView({ m, params, isCurrent }) {
  const id = m[1];
  const tab = JOB_TABS.some(t => t[0] === m[2]) ? m[2] : 'prehled';
  loading();
  const job = await api.getJob(id);
  if (!isCurrent()) return;
  const v = job.vehicle || {};
  const body = h('div', { class: 'tab-body' });
  const tabs = h('nav', { class: 'tabs' }, JOB_TABS.map(([k, l, ic]) => h('a', { href: `#/zakazka/${id}/${k}`, class: k === tab ? 'active' : '' }, h('span', { class: 'tab-ic' }, ic), l)));
  screen({ title: v.plate || 'Zakázka', back: '#/', tab: 'jobs' },
    h('div', { class: 'job-head' },
      h('div', { class: 'row between' }, plateBadge(v.plate), statusBadge(job.status)),
      h('div', { class: 'job-title' }, [v.make, v.model].filter(Boolean).join(' ') || 'Neznámé vozidlo'),
      h('div', { class: 'muted small' }, `Zakázka #${job.number ?? ''} · přijato ${fmtDate(job.received_at)}`)),
    tabs, body);
  const fns = { prehled: tabPrehled, kontrola: tabKontrola, prace: tabPrace, foto: tabFoto, dokumenty: tabDokumenty, poloha: tabPoloha, denik: tabDenik, protokol: tabProtokol };
  await fns[tab](job, body, isCurrent, params.get('cast'));
}

// ---------- Přehled ----------

function ownerContact(v) {
  const phone = v.owner_phone;
  return h('div', {},
    h('div', { class: 'owner-name' }, v.owner_name || h('span', { class: 'muted' }, 'Majitel nevyplněn')),
    phone ? h('div', { class: 'muted' }, phone) : null,
    v.owner_email ? h('div', { class: 'muted' }, v.owner_email) : null,
    h('div', { class: 'row wrap contact-btns' },
      phone ? h('a', { class: 'btn small', href: `tel:${phone.replace(/\s/g, '')}` }, '📞 Zavolat') : null,
      phone ? h('a', { class: 'btn small', href: `sms:${phone.replace(/\s/g, '')}` }, '💬 SMS') : null,
      phone ? h('a', { class: 'btn small', href: waLink(phone), target: '_blank', rel: 'noopener' }, 'WhatsApp') : null,
      v.owner_email ? h('a', { class: 'btn small', href: `mailto:${v.owner_email}` }, '✉️ E-mail') : null));
}

function vehicleSummary(v) {
  const rows = [
    ['VIN', v.vin ? h('span', { class: 'mono' }, v.vin) : null], ['Rok', v.year], ['Motor', v.engine],
    ['Palivo', (FUELS.find(f => f[0] === v.fuel) || [])[1]], ['Barva', v.color], ['Poznámka', v.notes],
  ].filter(r => r[1]);
  return h('dl', { class: 'dl' }, rows.map(([k, val]) => [h('dt', {}, k), h('dd', {}, val)]));
}

function tabPrehled(job, body) {
  const v = job.vehicle;
  const statusSel = sel('status', job.status, STATUSES.map(s => [s.k, s.l]), {
    class: 'status-select', style: { '--c': statusInfo(job.status).c },
    onchange: async e => {
      const patch = { status: e.target.value };
      if (patch.status === 'predano' && !job.handed_over_at) patch.handed_over_at = new Date().toISOString();
      await saveJob(job, patch);
      render();
    },
  });
  const form = intakeForm(job);
  form.addEventListener('change', debounce(() => saveJob(job, readForm(form)), 300));

  const issues = inspectionIssues(job.inspection);
  const insp = job.inspection || {};

  fill(body, 
    h('div', { class: 'card' },
      field('Stav zakázky', statusSel),
      job.handed_over_at ? h('div', { class: 'muted small' }, 'Předáno ' + fmtDateTime(job.handed_over_at)) : null,
      isOverdue(job) ? h('div', { class: 'late' }, '⚠ Po termínu (' + fmtDate(job.due_date) + ')') : null),
    h('div', { class: 'card quick' },
      h('a', { class: 'btn big block', href: `#/zakazka/${job.id}/kontrola` }, '🔧 Zapsat stav vozu (motor, podvozek, převodovka…)'),
      job.parking_lat != null
        ? h('a', { class: 'quick-loc', href: `#/zakazka/${job.id}/poloha` },
            h('span', {}, '📍 ', h('b', {}, job.parking_text || 'Poloha uložena'), h('span', { class: 'muted small' }, ' · ' + fmtDateTime(job.parking_at))),
            h('span', { class: 'btn small' }, 'Změnit / mapa'))
        : locateButton(job, () => tabPrehled(job, body)),
      job.parking_lat == null && job.parking_text ? h('div', { class: 'muted small' }, '📍 ' + job.parking_text) : null),
    issues.length ? h('a', { class: 'card issues-card', href: `#/zakazka/${job.id}/kontrola` },
      h('h3', {}, 'Zjištěné závady'),
      h('ul', { class: 'issues' }, issues.slice(0, 6).map(i => h('li', { class: i.state }, h('b', {}, i.label), i.note ? ' – ' + i.note : ''))),
      issues.length > 6 ? h('div', { class: 'muted small' }, `a dalších ${issues.length - 6}…`) : null) : null,
    h('div', { class: 'card' },
      h('div', { class: 'row between' }, h('h3', {}, 'Stav vozu'), h('a', { class: 'btn small', href: `#/zakazka/${job.id}/kontrola` }, 'Zapsat stav')),
      h('div', { class: 'cond-list' }, CHECKLIST.map(sec => {
        const st = sec.items.map(([k]) => insp[k]?.s);
        const z = st.filter(x => x === 'zavada').length, p = st.filter(x => x === 'pozor').length, d = st.filter(Boolean).length;
        const note = insp._notes?.[sec.key];
        const label = z ? plural(z, 'závada', 'závady', 'závad') : p ? `${p}× pozor` : d ? (d === st.length ? 'v pořádku' : `OK ${d}/${st.length}`) : 'nezapsáno';
        return h('a', { class: 'cond', href: `#/zakazka/${job.id}/kontrola?cast=${sec.key}` },
          h('div', { class: 'row between' }, h('b', {}, sec.title), h('span', { class: 'cond-st ' + (z ? 'zavada' : p ? 'pozor' : d ? 'ok' : '') }, label)),
          note ? h('div', { class: 'muted small pre' }, note) : null);
      }))),
    h('div', { class: 'card' }, h('h3', {}, 'Majitel'), ownerContact(v)),
    h('div', { class: 'card' },
      h('div', { class: 'row between' }, h('h3', {}, 'Vozidlo'), h('a', { class: 'btn small', href: `#/vozidlo/${v.id}` }, 'Karta vozidla')),
      vehicleSummary(v)),
    h('div', { class: 'card' }, h('h3', {}, 'Příjem'), form),
    h('div', { class: 'danger-zone' }, h('button', {
      class: 'btn danger', onclick: async () => {
        if (!confirm('Opravdu smazat celou zakázku včetně fotek, dokumentů a deníku? Vozidlo v evidenci zůstane.')) return;
        await api.deleteJob(job.id);
        toast('Zakázka smazána');
        location.hash = '#/';
      },
    }, 'Smazat zakázku')),
  );
}

// ---------- Kontrola ----------

async function tabKontrola(job, body, isCurrent, openKey) {
  const files = await api.listFiles({ job_id: job.id });
  if (isCurrent && !isCurrent()) return;
  const data = job.inspection = job.inspection || {};
  const persist = debounce(() => saveJob(job, { inspection: data }), 700);
  const summary = h('div', { class: 'insp-summary' });

  const drawSummary = () => {
    const all = CHECKLIST.flatMap(s => s.items);
    const done = all.filter(([k]) => data[k]?.s).length;
    const z = all.filter(([k]) => data[k]?.s === 'zavada').length;
    const p = all.filter(([k]) => data[k]?.s === 'pozor').length;
    fill(summary, 
      h('div', { class: 'progress' }, h('div', { style: { width: (done / all.length * 100) + '%' } })),
      h('div', { class: 'row between small' },
        h('span', {}, `Zkontrolováno ${done} z ${all.length}`),
        h('span', {}, z ? h('b', { class: 'c-zavada' }, plural(z, 'závada', 'závady', 'závad')) : null, z && p ? ' · ' : '', p ? h('b', { class: 'c-pozor' }, `${p}× pozor`) : null)));
  };
  drawSummary();

  const sections = CHECKLIST.map(sec => {
    const count = h('span', { class: 'sec-count' });
    const drawCount = () => {
      const st = sec.items.map(([k]) => data[k]?.s);
      const z = st.filter(s => s === 'zavada').length, p = st.filter(s => s === 'pozor').length, d = st.filter(Boolean).length;
      fill(count, 
        z ? h('span', { class: 'dot zavada' }, z) : null,
        p ? h('span', { class: 'dot pozor' }, p) : null,
        h('span', { class: 'muted' }, `${d}/${st.length}`));
    };
    const onChange = () => { drawCount(); drawSummary(); persist(); };
    const rows = sec.items.map(([k, l, unit]) => inspectionRow(k, l, unit, data, onChange));
    const secNote = h('textarea', {
      class: 'sec-note', rows: 2, placeholder: `Celkový stav – ${sec.title.toLowerCase()} (volný popis)…`,
      value: data._notes?.[sec.key] || '',
      oninput: e => { (data._notes ||= {})[sec.key] = e.target.value; persist(); },
    });
    drawCount();
    const photoCount = files.filter(f => f.kind === 'foto' && f.category === sec.key).length;
    const details = h('details', { class: 'card section', open: openKey === sec.key },
      h('summary', {}, h('span', { class: 'sec-title' }, sec.title), count),
      h('div', { class: 'row wrap sec-actions' },
        h('button', {
          type: 'button', class: 'btn small',
          onclick: () => {
            sec.items.forEach(([k]) => { if (!data[k]?.s) data[k] = { ...data[k], s: 'ok' }; });
            persist();
            tabKontrola(job, body, null, sec.key);
          },
        }, '✓ Zbytek OK'),
        photoButton(job, sec.key, `📷 Foto${photoCount ? ` (${photoCount})` : ''}`, () => tabKontrola(job, body, null, sec.key))),
      h('div', { class: 'sec-note-wrap' }, secNote),
      rows);
    return details;
  });

  fill(body, 
    h('div', { class: 'card' }, summary,
      h('p', { class: 'muted small' }, 'Rozklikni část vozu (motor, podvozek, převodovka…). Nahoře můžeš stav popsat vlastními slovy, pod tím jsou jednotlivé položky: OK / Pozor / Závada, opětovným klepnutím stav zrušíš. U závad připiš poznámku. Ukládá se samo.')),
    ...sections);
  if (openKey) body.querySelector('details[open]')?.scrollIntoView({ block: 'start' });
}

function inspectionRow(k, label, unit, data, onChange) {
  const cur = () => (data[k] ||= {});
  const note = h('input', {
    class: 'note', placeholder: 'Poznámka…', value: data[k]?.n || '',
    oninput: e => { cur().n = e.target.value; onChange(); },
  });
  const val = unit ? h('input', {
    class: 'val' + (unit === 'text' ? ' wide' : ''), placeholder: unit === 'text' ? 'Doplň…' : unit,
    inputmode: unit === 'text' ? 'text' : 'decimal', value: data[k]?.v || '',
    oninput: e => { cur().v = e.target.value; onChange(); },
  }) : null;
  const btns = STATES.map(s => h('button', {
    type: 'button', class: 'st st-' + s.k,
    onclick: () => {
      const e = cur();
      if (e.s === s.k) delete e.s; else e.s = s.k;
      refresh(); onChange();
      if (e.s === 'zavada' || e.s === 'pozor') note.focus();
    },
  }, s.l));
  const el = h('div', { class: 'item' },
    h('div', { class: 'item-head' }, h('span', { class: 'item-label' }, label), h('div', { class: 'states' }, btns)),
    h('div', { class: 'item-extra' }, val ? h('label', { class: 'val-wrap' + (unit === 'text' ? ' wide' : '') }, val, unit !== 'text' ? h('span', {}, unit) : null) : null, note));
  function refresh() {
    const s = data[k]?.s;
    btns.forEach((b, i) => b.classList.toggle('on', s === STATES[i].k));
    el.dataset.state = s || '';
    note.hidden = !(s === 'pozor' || s === 'zavada' || note.value);
  }
  refresh();
  return el;
}

// ---------- Fotky ----------

async function uploadPhotos(job, fileList, category) {
  const files = [...fileList];
  let done = 0;
  for (const f of files) {
    saveState('saving', `Nahrávám fotky ${done + 1}/${files.length}…`);
    try {
      const full = await compressImage(f, 1600, 0.75);
      const thumb = full ? await compressImage(f, 400, 0.7) : null;
      await api.uploadFile({
        blob: full || f, thumb, name: f.name, mime: full ? 'image/jpeg' : f.type,
        kind: 'foto', category, job_id: job.id, vehicle_id: job.vehicle_id,
      });
      done++;
    } catch (e) {
      console.error(e);
      toast(`Fotku ${f.name} se nepodařilo nahrát: ${e.message}`, 'error');
    }
  }
  saveState('saved', done ? `✓ Nahráno ${done} fotek` : '');
}

/** Tlačítko, které otevře foťák / galerii a nahraje fotky do dané kategorie. */
function photoButton(job, category, label, after) {
  const input = h('input', {
    type: 'file', accept: 'image/*', multiple: true, hidden: true,
    onchange: async () => {
      if (!input.files.length) return;
      await uploadPhotos(job, input.files, typeof category === 'function' ? category() : category);
      input.value = '';
      after?.();
    },
  });
  return h('span', {}, input, h('button', { type: 'button', class: 'btn small', onclick: () => input.click() }, label));
}

async function tabFoto(job, body, isCurrent) {
  const files = (await api.listFiles({ job_id: job.id })).filter(f => f.kind === 'foto');
  const urls = await api.fileUrls(files.map(f => f.thumb_path || f.path));
  if (isCurrent && !isCurrent()) return;
  const catSel = sel('cat', 'prijem', PHOTO_CATS, { class: 'inline-select' });
  const rerender = () => tabFoto(job, body);

  const groups = PHOTO_CATS.map(([k, l]) => [k, l, files.filter(f => f.category === k)]).filter(g => g[2].length);
  const other = files.filter(f => !PHOTO_CATS.some(c => c[0] === f.category));
  if (other.length) groups.push(['?', 'Bez kategorie', other]);

  fill(body, 
    h('div', { class: 'card' },
      h('h3', {}, 'Přidat fotky'),
      h('div', { class: 'row wrap' }, field('Kategorie', catSel), photoButton(job, () => catSel.value, '📷 Vyfotit / vybrat', rerender)),
      h('p', { class: 'muted small' }, 'Fotky se před nahráním zmenší, aby šetřily místo. Při příjmu nafoť auto dokola – chrání to při sporech o poškození.')),
    ...(groups.length ? groups.map(([k, l, fs]) => h('div', { class: 'card' },
      h('h3', {}, l, h('span', { class: 'muted' }, ` (${fs.length})`)),
      h('div', { class: 'gallery' }, fs.map(f => h('button', {
        type: 'button', class: 'thumb', onclick: () => lightbox(files, files.indexOf(f), rerender),
      }, h('img', { src: urls[f.thumb_path || f.path], loading: 'lazy', alt: l })))))) :
      [h('div', { class: 'empty' }, 'Zatím žádné fotky.')]));
}

async function lightbox(files, index, onChange) {
  let i = index;
  const img = h('img', { alt: '' });
  const caption = h('div', { class: 'lb-caption' });
  const catSel = sel('cat', '', PHOTO_CATS, {
    class: 'inline-select',
    onchange: async () => {
      files[i].category = catSel.value;
      await api.updateFile(files[i]);
      changed = true;
      toast('Kategorie změněna');
    },
  });
  let changed = false;
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); if (changed) onChange?.(); };
  const show = async () => {
    const f = files[i];
    catSel.value = f.category || 'ostatni';
    caption.textContent = `${i + 1} / ${files.length} · ${fmtDateTime(f.created_at)}`;
    const u = await api.fileUrls([f.path]);
    img.src = u[f.path];
  };
  const go = d => { i = (i + d + files.length) % files.length; show(); };
  const onKey = e => { if (e.key === 'Escape') close(); if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); };
  let touchX = null;
  const overlay = h('div', { class: 'overlay lightbox' },
    h('div', { class: 'lb-top' },
      caption,
      h('button', { class: 'btn small', onclick: close }, '✕ Zavřít')),
    h('div', {
      class: 'lb-img',
      ontouchstart: e => { touchX = e.touches[0].clientX; },
      ontouchend: e => { if (touchX == null) return; const dx = e.changedTouches[0].clientX - touchX; if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1); touchX = null; },
    }, img),
    h('div', { class: 'lb-bottom row wrap' },
      files.length > 1 ? h('button', { class: 'btn small', onclick: () => go(-1) }, '‹') : null,
      catSel,
      h('a', { class: 'btn small', onclick: async e => { e.preventDefault(); window.open(img.src, '_blank'); } }, 'Otevřít'),
      h('button', {
        class: 'btn small danger', onclick: async () => {
          if (!confirm('Smazat tuto fotku?')) return;
          await api.deleteFile(files[i]);
          files.splice(i, 1);
          changed = true;
          if (!files.length) return close();
          go(0);
        },
      }, 'Smazat'),
      files.length > 1 ? h('button', { class: 'btn small', onclick: () => go(1) }, '›') : null));
  document.body.append(overlay);
  document.addEventListener('keydown', onKey);
  show();
}

// ---------- Dokumenty ----------

async function tabDokumenty(job, body, isCurrent) {
  await docsPanel(body, { job, vehicleId: job.vehicle_id, isCurrent });
}

async function docsPanel(container, { job, vehicleId, isCurrent }) {
  const [jobDocs, vehDocs] = await Promise.all([
    job ? api.listFiles({ job_id: job.id }) : [],
    api.listFiles({ vehicle_id: vehicleId, job_id: null }),
  ]);
  const docs = [...jobDocs, ...vehDocs].filter(f => f.kind === 'dokument');
  const urls = await api.fileUrls(docs.map(d => d.path));
  if (isCurrent && !isCurrent()) return;
  const rerender = () => docsPanel(container, { job, vehicleId });

  const typeSel = sel('doctype', 'plna_moc', DOC_TYPES);
  const scopeSel = job ? sel('scope', 'zakazka', [['zakazka', 'K této zakázce'], ['vozidlo', 'K vozidlu (trvale)']]) : null;
  const nameInp = inp('docname', '', { placeholder: 'Nepovinné – jinak název souboru' });
  const fileInp = h('input', {
    type: 'file', accept: 'image/*,application/pdf,.doc,.docx,.xls,.xlsx,.txt', multiple: true, hidden: true,
    onchange: async () => {
      const list = [...fileInp.files];
      if (!list.length) return;
      let n = 0;
      for (const f of list) {
        saveState('saving', `Nahrávám ${n + 1}/${list.length}…`);
        try {
          if (f.size > 50 * 1024 * 1024) throw new Error('soubor je větší než 50 MB');
          const isImg = f.type.startsWith('image/');
          const blob = isImg ? await compressImage(f, 2200, 0.82) : null;
          await api.uploadFile({
            blob: blob || f, thumb: null,
            name: (list.length === 1 && nameInp.value.trim()) || f.name,
            mime: blob ? 'image/jpeg' : (f.type || 'application/octet-stream'),
            kind: 'dokument', category: typeSel.value,
            job_id: job && scopeSel.value === 'zakazka' ? job.id : null,
            vehicle_id: vehicleId,
          });
          n++;
        } catch (e) { toast(`${f.name}: ${e.message}`, 'error'); }
      }
      saveState('saved', n ? `✓ Nahráno ${n}` : '');
      rerender();
    },
  });

  const docRow = d => h('div', { class: 'doc' },
    h('a', { class: 'doc-main', href: urls[d.path], target: '_blank', rel: 'noopener' },
      h('span', { class: 'doc-icon' }, d.mime === 'application/pdf' ? '📕' : d.mime?.startsWith('image/') ? '🖼️' : '📄'),
      h('span', {},
        h('div', { class: 'doc-name' }, d.name || 'Dokument'),
        h('div', { class: 'muted small' }, docTypeLabel(d.category), ' · ', fmtDate(d.created_at), ' · ', fmtSize(d.size)))),
    h('button', {
      class: 'btn small danger', onclick: async () => {
        if (!confirm(`Smazat dokument „${d.name}“?`)) return;
        await api.deleteFile(d);
        rerender();
      },
    }, '🗑'));

  const jd = docs.filter(d => d.job_id);
  const vd = docs.filter(d => !d.job_id);
  fill(container, 
    h('div', { class: 'card' },
      h('h3', {}, 'Přidat dokument'),
      h('div', { class: 'grid' }, field('Typ', typeSel), scopeSel ? field('Uložit', scopeSel) : null, field('Název', nameInp, { full: true })),
      fileInp,
      h('button', { class: 'btn primary', onclick: () => fileInp.click() }, '📎 Vybrat soubor / vyfotit'),
      h('p', { class: 'muted small' }, 'PDF, fotky i skeny. Na iPhonu jde v nabídce zvolit „Naskenovat dokumenty“ nebo „Vyfotit“.')),
    job ? h('div', { class: 'card' }, h('h3', {}, 'K této zakázce'), jd.length ? jd.map(docRow) : h('div', { class: 'muted' }, 'Žádné dokumenty.')) : null,
    h('div', { class: 'card' }, h('h3', {}, 'K vozidlu'), vd.length ? vd.map(docRow) : h('div', { class: 'muted' }, 'Žádné dokumenty.')));
}

/** Tlačítko, které zjistí GPS polohu telefonu a uloží ji jako místo, kde auto stojí. */
function locateButton(job, after, label = '📍 Auto stojí tady – uložit polohu') {
  const btn = h('button', {
    type: 'button', class: 'btn primary big block',
    onclick: () => {
      if (!navigator.geolocation) { toast('Tento prohlížeč neumí zjistit polohu.', 'error'); return; }
      btn.disabled = true;
      btn.textContent = 'Zjišťuji polohu…';
      navigator.geolocation.getCurrentPosition(async pos => {
        try {
          await saveJob(job, {
            parking_lat: pos.coords.latitude, parking_lng: pos.coords.longitude,
            parking_accuracy: Math.round(pos.coords.accuracy), parking_at: new Date().toISOString(),
          });
          toast('Poloha uložena');
        } finally { after?.(); }
      }, err => {
        btn.disabled = false;
        btn.textContent = label;
        toast(err.code === 1 ? 'Přístup k poloze je zakázaný. Povol ho v Nastavení iPhonu → Soukromí → Polohové služby → Safari (u appky z plochy také).' : 'Polohu se nepodařilo zjistit: ' + err.message, 'error');
      }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    },
  }, label);
  return btn;
}

// ---------- Poloha ----------

async function tabPoloha(job, body, isCurrent) {
  const photos = (await api.listFiles({ job_id: job.id })).filter(f => f.kind === 'foto' && f.category === 'parkovani');
  const urls = await api.fileUrls(photos.map(f => f.thumb_path || f.path));
  if (isCurrent && !isCurrent()) return;
  const rerender = () => tabPoloha(job, body);
  const has = job.parking_lat != null && job.parking_lng != null;
  const lat = job.parking_lat, lng = job.parking_lng;

  const locBtn = locateButton(job, rerender);

  const form = h('div', { class: 'grid' },
    field('Kde stojí (popis)', inp('parking_text', job.parking_text, { placeholder: 'např. dvůr vzadu, řada B, 3. místo' }), { full: true }),
    field('Název AirTagu v autě', inp('airtag_name', job.airtag_name, { placeholder: 'např. AirTag Octavia' }),
      { full: true, hint: 'Apple nedovoluje AirTag napojit přímo – appka si jen pamatuje jeho název, polohu uvidíš v aplikaci Najít.' }));
  form.addEventListener('change', debounce(() => saveJob(job, readForm(form)), 300));

  const d = 0.0025;
  fill(body, 
    h('div', { class: 'card' }, locBtn,
      has ? h('div', {},
        h('iframe', {
          class: 'map', loading: 'lazy', title: 'Mapa',
          src: `https://www.openstreetmap.org/export/embed.html?bbox=${lng - d},${lat - d * 0.6},${lng + d},${lat + d * 0.6}&layer=mapnik&marker=${lat},${lng}`,
        }),
        h('div', { class: 'muted small' }, `Uloženo ${fmtDateTime(job.parking_at)}`, job.parking_accuracy ? ` · přesnost ±${job.parking_accuracy} m` : ''),
        h('div', { class: 'row wrap' },
          h('a', { class: 'btn small', href: `https://maps.apple.com/?daddr=${lat},${lng}&dirflg=w`, target: '_blank', rel: 'noopener' }, 'Navigovat (Apple)'),
          h('a', { class: 'btn small', href: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=walking`, target: '_blank', rel: 'noopener' }, 'Navigovat (Google)'),
          h('button', {
            class: 'btn small danger', onclick: async () => {
              if (!confirm('Smazat uloženou polohu?')) return;
              await saveJob(job, { parking_lat: null, parking_lng: null, parking_accuracy: null, parking_at: null });
              rerender();
            },
          }, 'Smazat polohu'))) :
        h('p', { class: 'muted small' }, 'Postav se k autu a klepni na tlačítko. Telefon uloží GPS souřadnice.')),
    h('div', { class: 'card' }, form,
      job.airtag_name ? h('a', { class: 'btn small', href: 'findmy://items' }, 'Otevřít aplikaci Najít') : null),
    h('div', { class: 'card' },
      h('div', { class: 'row between' }, h('h3', {}, 'Fotka místa'), photoButton(job, 'parkovani', '📷 Vyfotit místo', rerender)),
      photos.length ? h('div', { class: 'gallery' }, photos.map((f, i) => h('button', {
        type: 'button', class: 'thumb', onclick: () => lightbox(photos, i, rerender),
      }, h('img', { src: urls[f.thumb_path || f.path], alt: 'Parkování' })))) : h('div', { class: 'muted small' }, 'Žádná fotka.')));
}

// ---------- Deník ----------

async function tabDenik(job, body, isCurrent) {
  const notes = await api.listNotes(job.id);
  if (isCurrent && !isCurrent()) return;
  const ta = txt('body', '', { rows: 3, placeholder: 'Např. „Volal majitel, schválil výměnu spojky.“' });
  fill(body, 
    h('div', { class: 'card' }, ta,
      h('div', { class: 'row end' }, h('button', {
        class: 'btn primary', onclick: async () => {
          const text = ta.value.trim();
          if (!text) return;
          await api.addNote({ job_id: job.id, body: text });
          tabDenik(job, body);
        },
      }, 'Přidat záznam'))),
    notes.length ? h('div', { class: 'card' }, notes.map(n => h('div', { class: 'note-row' },
      h('div', { class: 'row between' },
        h('span', { class: 'muted small' }, fmtDateTime(n.created_at)),
        h('button', {
          class: 'link danger small', onclick: async () => {
            if (!confirm('Smazat záznam?')) return;
            await api.deleteNote(n.id);
            tabDenik(job, body);
          },
        }, 'smazat')),
      h('div', { class: 'pre' }, n.body)))) : h('div', { class: 'empty' }, 'Deník je prázdný.'));
}

// ---------- Práce a díly ----------

const itemTotal = i => (Number(i.qty) || 0) * (Number(i.price) || 0);

async function tabPrace(job, body, isCurrent) {
  const items = await api.listItems(job.id);
  if (isCurrent && !isCurrent()) return;
  const totals = h('div', { class: 'card totals' });

  const drawTotals = () => {
    const w = items.filter(i => i.kind === 'prace').reduce((s, i) => s + itemTotal(i), 0);
    const p = items.filter(i => i.kind === 'dil').reduce((s, i) => s + itemTotal(i), 0);
    fill(totals, 
      h('div', { class: 'row between' }, h('span', {}, 'Práce'), h('b', {}, fmtMoney(w))),
      h('div', { class: 'row between' }, h('span', {}, 'Díly'), h('b', {}, fmtMoney(p))),
      h('div', { class: 'row between total' }, h('span', {}, 'Celkem'), h('b', {}, fmtMoney(w + p))),
      job.estimate ? h('div', { class: 'row between muted small' }, h('span', {}, 'Odhad při příjmu'),
        h('span', { class: w + p > job.estimate ? 'late' : '' }, fmtMoney(job.estimate))) : null,
      h('div', { class: 'row wrap' }, h('button', { class: 'btn small', onclick: () => shareQuote(job, items) }, '📤 Poslat zákazníkovi souhrn')));
  };

  const section = (kind, title, statuses) => {
    const list = h('div', {});
    const drawList = () => fill(list, ...items.filter(i => i.kind === kind).map(it => itemRow(it, statuses)));
    const itemRow = (it, sts) => {
      const row = h('div', { class: 'work-item' },
        inp('name', it.name, { class: 'wi-name', placeholder: 'Název' }),
        h('div', { class: 'wi-line' },
          h('label', { class: 'mini' }, h('span', {}, kind === 'prace' ? 'hod / ks' : 'ks'), inp('qty', it.qty, { type: 'number', inputmode: 'decimal', step: 'any', min: 0 })),
          h('label', { class: 'mini' }, h('span', {}, 'Kč / j.'), inp('price', it.price, { type: 'number', inputmode: 'decimal', step: 'any', min: 0 })),
          h('label', { class: 'mini' }, h('span', {}, 'Stav'), sel('status', it.status, sts)),
          h('span', { class: 'wi-total' }, fmtMoney(itemTotal(it))),
          h('button', {
            type: 'button', class: 'btn small danger', title: 'Smazat',
            onclick: async () => {
              if (!confirm(`Smazat „${it.name}“?`)) return;
              await api.deleteItem(it.id);
              items.splice(items.indexOf(it), 1);
              drawList(); drawTotals();
            },
          }, '🗑')),
        inp('note', it.note, { class: 'wi-note', placeholder: kind === 'dil' ? 'Dodavatel, kód dílu…' : 'Poznámka' }));
      row.addEventListener('change', async () => {
        const d = readForm(row);
        if (!d.name) { toast('Název nesmí být prázdný', 'error'); return; }
        Object.assign(it, d, { qty: d.qty ?? 1 });
        row.querySelector('.wi-total').textContent = fmtMoney(itemTotal(it));
        drawTotals();
        saveState('saving');
        try { await api.saveItem({ id: it.id, name: it.name, qty: it.qty, price: it.price, status: it.status, note: it.note }); saveState('saved'); } catch (e) { saveState('error'); toast(e.message, 'error'); }
      });
      return row;
    };
    const addName = inp('new', '', { placeholder: kind === 'prace' ? 'Nová práce, např. výměna oleje' : 'Nový díl, např. olejový filtr' });
    const addQty = inp('newqty', '1', { type: 'number', inputmode: 'decimal', step: 'any', min: 0, class: 'qty' });
    const addPrice = inp('newprice', '', { type: 'number', inputmode: 'decimal', step: 'any', min: 0, placeholder: 'Kč', class: 'qty' });
    const add = async () => {
      const name = addName.value.trim();
      if (!name) { addName.focus(); return; }
      const it = await api.saveItem({ job_id: job.id, kind, name, qty: Number(addQty.value) || 1, price: addPrice.value === '' ? null : Number(addPrice.value), status: statuses[0][0] });
      items.push(it);
      addName.value = ''; addQty.value = '1'; addPrice.value = '';
      drawList(); drawTotals();
      addName.focus();
    };
    addName.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
    drawList();
    return h('div', { class: 'card' }, h('h3', {}, title), list,
      h('div', { class: 'add-row' }, addName, addQty, addPrice, h('button', { class: 'btn primary', onclick: add }, '+')));
  };

  drawTotals();
  fill(body, section('prace', 'Práce', WORK_STATUSES), section('dil', 'Díly', PART_STATUSES), totals);
}

async function shareQuote(job, items) {
  const v = job.vehicle;
  const issues = inspectionIssues(job.inspection);
  const lines = [
    `Dobrý den, posíláme informace k vozu ${[v.make, v.model].filter(Boolean).join(' ')} ${v.plate || ''}.`,
    '',
  ];
  if (issues.length) {
    lines.push('Zjištěno při kontrole:');
    issues.forEach(i => lines.push(`• ${i.label}${i.note ? ' – ' + i.note : ''} (${STATE_LABEL[i.state]})`));
    lines.push('');
  }
  if (items.length) {
    lines.push('Navrhované práce a díly:');
    items.forEach(i => lines.push(`• ${i.name}${i.qty && i.qty != 1 ? ` (${fmtNum(i.qty)}×)` : ''}${i.price ? ' – ' + fmtMoney(itemTotal(i)) : ''}`));
    const total = items.reduce((s, i) => s + itemTotal(i), 0);
    if (total) lines.push('', `Celkem: ${fmtMoney(total)}`);
    lines.push('');
  }
  lines.push('Prosíme o potvrzení, zda můžeme opravu provést.', '', settings.service_name || '', settings.phone || '');
  const text = lines.join('\n').trim();
  try {
    if (navigator.share) { await navigator.share({ text }); return; }
  } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast('Text zkopírován – vlož ho do SMS / WhatsAppu / e-mailu.'); }
  catch { prompt('Zkopíruj text:', text); }
}

// ---------- Protokol ----------

async function tabProtokol(job, body, isCurrent) {
  const [files, items] = await Promise.all([api.listFiles({ job_id: job.id }), api.listItems(job.id)]);
  const photos = files.filter(f => f.kind === 'foto' && (f.category === 'prijem' || f.category === 'poskozeni')).slice(0, 12);
  const urls = await api.fileUrls([...photos.map(f => f.thumb_path || f.path), job.signature_path, job.handover_signature_path]);
  if (isCurrent && !isCurrent()) return;
  const v = job.vehicle;
  const rerender = () => tabProtokol(job, body);

  const consent = h('div', { class: 'grid' },
    field('Jméno podepisujícího', inp('signer_name', job.signer_name ?? v.owner_name, { placeholder: 'Jméno zákazníka / zmocněnce' }), { full: true }),
    h('label', { class: 'check full' }, h('input', { type: 'checkbox', name: 'work_authorized', checked: job.work_authorized }),
      'Zákazník souhlasí s provedením prací' + (job.estimate ? ` do výše odhadu ${fmtMoney(job.estimate)}` : '')),
    h('label', { class: 'check full' }, h('input', { type: 'checkbox', name: 'gdpr_consent', checked: job.gdpr_consent }),
      'Zákazník byl seznámen se zpracováním osobních údajů'));
  consent.addEventListener('change', debounce(async () => { await saveJob(job, readForm(consent)); rerender(); }, 300));

  const sign = async (which) => {
    const blob = await signatureDialog(which === 'intake' ? 'Podpis při převzetí vozu' : 'Podpis při předání vozu');
    if (!blob) return;
    saveState('saving');
    const path = await api.uploadRaw(blob, 'png', job.vehicle_id);
    const key = which === 'intake' ? 'signature_path' : 'handover_signature_path';
    const old = job[key];
    await saveJob(job, which === 'intake'
      ? { signature_path: path, signed_at: new Date().toISOString() }
      : { handover_signature_path: path, handover_signed_at: new Date().toISOString() });
    if (old) api.removeRaw([old]).catch(() => {});
    rerender();
  };

  const s = settings;
  const issues = inspectionIssues(job.inspection);
  const checked = CHECKLIST.map(sec => [sec, sec.items.filter(([k]) => job.inspection?.[k]?.s || job.inspection?.[k]?.v)]).filter(([sec, its]) => its.length || job.inspection?._notes?.[sec.key]);
  const accLabels = (job.accessories || []).map(k => (ACCESSORIES.find(a => a[0] === k) || [k, k])[1]);
  const sum = items.reduce((t, i) => t + itemTotal(i), 0);

  const protocol = h('article', { class: 'protocol' },
    h('header', { class: 'p-head' },
      h('div', {}, h('div', { class: 'p-service' }, s.service_name),
        h('div', { class: 'small' }, [s.address, s.ico ? 'IČO ' + s.ico : '', s.phone, s.email].filter(Boolean).join(' · '))),
      h('div', { class: 'p-title' }, h('div', {}, 'Zakázkový list a protokol'), h('div', { class: 'small' }, `č. ${job.number ?? ''}`))),
    h('section', { class: 'p-grid' },
      h('div', {}, h('h4', {}, 'Vozidlo'), h('table', {}, h('tbody', {},
        prow('SPZ', v.plate), prow('VIN', v.vin), prow('Vozidlo', [v.make, v.model, v.year].filter(Boolean).join(' ')),
        prow('Motor / palivo', [v.engine, (FUELS.find(f => f[0] === v.fuel) || [])[1]].filter(Boolean).join(', ')), prow('Barva', v.color)))),
      h('div', {}, h('h4', {}, 'Zákazník'), h('table', {}, h('tbody', {},
        prow('Jméno', v.owner_name), prow('Telefon', v.owner_phone), prow('E-mail', v.owner_email), prow('Adresa', v.owner_address))))),
    h('section', {}, h('h4', {}, 'Příjem vozidla'), h('table', {}, h('tbody', {},
      prow('Přijato', fmtDateTime(job.received_at)), prow('Termín dokončení', fmtDate(job.due_date)),
      prow('Stav tachometru', job.mileage != null ? fmtNum(job.mileage) + ' km' : ''),
      prow('Palivo', (FUEL_LEVELS.find(f => f[0] === job.fuel_level) || [])[1]),
      prow('Věci ve voze', [...accLabels, job.items_in_car].filter(Boolean).join(', ')),
      prow('Požadavek zákazníka', job.complaint), prow('Odhad ceny', fmtMoney(job.estimate))))),
    photos.length ? h('section', {}, h('h4', {}, 'Fotodokumentace při příjmu'),
      h('div', { class: 'p-photos' }, photos.map(f => h('img', { src: urls[f.thumb_path || f.path], alt: '' })))) : null,
    issues.length ? h('section', {}, h('h4', {}, 'Zjištěné závady'),
      h('table', { class: 'lined' }, h('tbody', {}, issues.map(i => h('tr', {},
        h('td', {}, i.label, i.value ? ` (${i.value}${i.unit && i.unit !== 'text' ? ' ' + i.unit : ''})` : ''),
        h('td', { class: 'st-' + i.state }, STATE_LABEL[i.state]), h('td', {}, i.note || '')))))) : null,
    checked.length ? h('section', { class: 'p-check' }, h('h4', {}, 'Kontrola vozidla'),
      h('div', { class: 'p-check-grid' }, checked.map(([sec, its]) => h('div', {},
        h('b', {}, sec.title),
        job.inspection._notes?.[sec.key] ? h('div', { class: 'pre' }, job.inspection._notes[sec.key]) : null,
        h('ul', {}, its.map(([k, l, unit]) => {
          const e = job.inspection[k];
          return h('li', {}, h('span', { class: 'st-' + (e.s || '') }, e.s ? STATE_LABEL[e.s] : '–'), ' ', l,
            e.v ? ` – ${e.v}${unit && unit !== 'text' ? ' ' + unit : ''}` : '');
        })))))) : null,
    items.length ? h('section', {}, h('h4', {}, 'Práce a díly'),
      h('table', { class: 'lined' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Položka'), h('th', { class: 'num' }, 'Množ.'), h('th', { class: 'num' }, 'Cena/j.'), h('th', { class: 'num' }, 'Celkem'))),
        h('tbody', {}, items.map(i => h('tr', {},
          h('td', {}, i.name, i.kind === 'dil' ? h('span', { class: 'muted' }, ' (díl)') : ''),
          h('td', { class: 'num' }, fmtNum(i.qty)), h('td', { class: 'num' }, fmtMoney(i.price)), h('td', { class: 'num' }, fmtMoney(itemTotal(i)))))),
        h('tfoot', {}, h('tr', {}, h('td', { colspan: 3 }, 'Celkem'), h('td', { class: 'num' }, fmtMoney(sum)))))) : null,
    h('section', { class: 'p-terms small' },
      job.work_authorized ? h('p', {}, '☑ Zákazník souhlasí s provedením prací' + (job.estimate ? ` do výše odhadu ${fmtMoney(job.estimate)}.` : '.')) : null,
      h('p', {}, s.terms),
      job.gdpr_consent ? h('p', {}, '☑ ' + s.gdpr) : h('p', {}, s.gdpr)),
    h('section', { class: 'p-sign' },
      h('div', {}, h('div', { class: 'sig-img' }, job.signature_path ? h('img', { src: urls[job.signature_path], alt: 'Podpis' }) : null),
        h('div', { class: 'small' }, 'Převzetí vozu: ', job.signer_name || v.owner_name || '', job.signed_at ? ', ' + fmtDateTime(job.signed_at) : '')),
      h('div', {}, h('div', { class: 'sig-img' }, job.handover_signature_path ? h('img', { src: urls[job.handover_signature_path], alt: 'Podpis' }) : null),
        h('div', { class: 'small' }, 'Předání vozu zákazníkovi', job.handover_signed_at ? ', ' + fmtDateTime(job.handover_signed_at) : ''))));

  fill(body, 
    h('div', { class: 'card no-print' },
      h('h3', {}, 'Souhlasy a podpisy'),
      consent,
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn primary', onclick: () => sign('intake') }, job.signature_path ? '✍️ Podepsat převzetí znovu' : '✍️ Podpis při převzetí'),
        h('button', { class: 'btn', onclick: () => sign('handover') }, job.handover_signature_path ? '✍️ Podepsat předání znovu' : '✍️ Podpis při předání')),
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn', onclick: () => window.print() }, '🖨 Tisk / uložit PDF')),
      h('p', { class: 'muted small' }, 'Na iPhonu: Tisk → v náhledu roztáhni dvěma prsty → Sdílet → Uložit do Souborů / poslat e-mailem.')),
    protocol);
}

function prow(k, val) {
  return h('tr', {}, h('th', {}, k), h('td', {}, val || ''));
}

// =====================================================================
// Vozidla
// =====================================================================

let vehQuery = '';
async function vehiclesView({ isCurrent }) {
  loading();
  const [vehicles, jobs] = await Promise.all([api.listVehicles(), api.listJobs()]);
  if (!isCurrent()) return;
  const counts = {};
  const active = {};
  jobs.forEach(j => { counts[j.vehicle_id] = (counts[j.vehicle_id] || 0) + 1; if (j.status !== 'predano') active[j.vehicle_id] = j; });
  const list = h('div', { class: 'list' });
  const draw = () => {
    const q = norm(vehQuery);
    const shown = vehicles.filter(v => !q || norm([v.plate, normPlate(v.plate), v.vin, v.owner_name, v.owner_phone, v.make, v.model].join(' ')).includes(q));
    fill(list, ...(shown.length ? shown.map(v => h('a', { class: 'card job-card', href: `#/vozidlo/${v.id}` },
      h('div', { class: 'row between' }, plateBadge(v.plate), active[v.id] ? statusBadge(active[v.id].status) : null),
      h('div', { class: 'job-title' }, [v.make, v.model].filter(Boolean).join(' ') || 'Neznámé vozidlo', v.year ? h('span', { class: 'muted' }, ' · ' + v.year) : null),
      h('div', { class: 'muted' }, v.owner_name || ''),
      h('div', { class: 'meta' }, h('span', {}, `${counts[v.id] || 0}× v servisu`), v.vin ? h('span', { class: 'mono' }, v.vin) : null))) :
      [h('div', { class: 'empty' }, vehicles.length ? 'Nic nenalezeno.' : 'Zatím žádná vozidla.')]));
  };
  draw();
  screen({ title: 'Vozidla', tab: 'vehicles' },
    h('div', { class: 'sticky-tools' }, h('input', { type: 'search', class: 'search', placeholder: 'Hledat SPZ, VIN, majitele…', value: vehQuery, oninput: e => { vehQuery = e.target.value; draw(); } })),
    list);
}

async function vehicleView({ m, isCurrent }) {
  loading();
  const id = m[1];
  const [v, jobs] = await Promise.all([api.getVehicle(id), api.listJobs()]);
  if (!isCurrent()) return;
  const history = jobs.filter(j => j.vehicle_id === id);
  const form = vehicleForm(v);
  const docs = h('div');
  const saveBtn = h('button', {
    class: 'btn primary', onclick: async () => {
      const d = readVehicle(form);
      if (!d.plate && !d.vin) { toast('Vyplň aspoň SPZ nebo VIN.', 'error'); return; }
      saveBtn.disabled = true;
      try { await api.saveVehicle({ ...d, id }); toast('Vozidlo uloženo'); } catch (e) { toast(e.message, 'error'); }
      saveBtn.disabled = false;
    },
  }, 'Uložit změny');

  screen({ title: v.plate || 'Vozidlo', back: '#/vozidla', tab: 'vehicles', actions: [h('a', { class: 'btn primary small', href: `#/novy?v=${id}` }, '+ Příjem')] },
    h('div', { class: 'card' }, h('h3', {}, 'Historie v servisu'),
      history.length ? history.map(j => h('a', { class: 'hist', href: `#/zakazka/${j.id}` },
        h('div', { class: 'row between' }, h('b', {}, fmtDate(j.received_at)), statusBadge(j.status)),
        h('div', { class: 'muted small' }, `#${j.number ?? ''}`, j.mileage != null ? ` · ${fmtNum(j.mileage)} km` : '', j.complaint ? ' · ' + j.complaint.slice(0, 90) : ''))) :
        h('div', { class: 'muted' }, 'Zatím žádná zakázka.')),
    h('div', { class: 'card' }, h('h3', {}, 'Údaje o vozidle'), form, h('div', { class: 'row end' }, saveBtn)),
    docs,
    h('div', { class: 'danger-zone' }, h('button', {
      class: 'btn danger', onclick: async () => {
        if (!confirm(`Smazat vozidlo ${v.plate || v.vin} včetně všech ${history.length} zakázek, fotek a dokumentů? Tohle nejde vrátit.`)) return;
        await api.deleteVehicle(id);
        toast('Vozidlo smazáno');
        location.hash = '#/vozidla';
      },
    }, 'Smazat vozidlo')));
  docsPanel(docs, { vehicleId: id, isCurrent });
}

// =====================================================================
// Mapa aut
// =====================================================================

let leafletP;
function loadLeaflet() {
  return leafletP ||= new Promise((res, rej) => {
    const base = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/';
    document.head.append(h('link', { rel: 'stylesheet', href: base + 'leaflet.min.css' }));
    const sc = h('script', { src: base + 'leaflet.min.js' });
    sc.onload = () => res(window.L);
    sc.onerror = () => { leafletP = null; rej(new Error('Mapu se nepodařilo načíst – zkontroluj připojení.')); };
    document.head.append(sc);
  });
}

async function mapView({ isCurrent }) {
  loading();
  const [jobs, L] = await Promise.all([api.listJobs(), loadLeaflet()]);
  if (!isCurrent()) return;
  const active = jobs.filter(j => j.status !== 'predano');
  const placed = active.filter(j => j.parking_lat != null && j.parking_lng != null);
  const missing = active.filter(j => j.parking_lat == null || j.parking_lng == null);

  const mapEl = h('div', { class: 'carmap' });
  const meBtn = h('button', { class: 'btn small' }, '📍 Kde jsem');
  screen({ title: 'Mapa aut', tab: 'map', actions: [meBtn] },
    mapEl,
    placed.length ? null : h('div', { class: 'card muted small' }, 'Zatím žádné auto nemá uloženou polohu. Otevři zakázku → Poloha → „Auto stojí tady“.'),
    missing.length ? h('div', { class: 'card' },
      h('h3', {}, 'Bez uložené polohy'),
      missing.map(j => h('a', { class: 'hist', href: `#/zakazka/${j.id}/poloha` },
        h('div', { class: 'row between' }, plateBadge(j.vehicle?.plate), statusBadge(j.status)),
        h('div', { class: 'muted small' }, [j.vehicle?.make, j.vehicle?.model].filter(Boolean).join(' '), j.parking_text ? ' · 📍 ' + j.parking_text : '')))) : null);

  const map = L.map(mapEl, { zoomControl: true, maxZoom: 19 });
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }).addTo(map);

  const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const markers = placed.map(j => {
    const v = j.vehicle || {};
    const st = statusInfo(j.status);
    const icon = L.divIcon({
      className: 'car-pin',
      html: `<span class="car-pin-label" style="--c:${st.c}">${esc(v.plate || '?')}</span>`,
      iconSize: null, iconAnchor: [0, 0],
    });
    const m = L.marker([j.parking_lat, j.parking_lng], { icon }).addTo(map);
    const popup = h('div', { class: 'car-popup' },
      h('b', {}, v.plate || ''), ' ', [v.make, v.model].filter(Boolean).join(' '), h('br'),
      h('span', { style: { color: st.c } }, st.l), h('br'),
      j.parking_text ? [h('span', {}, '📍 ' + j.parking_text), h('br')] : null,
      j.keys_location ? [h('span', {}, '🔑 ' + j.keys_location), h('br')] : null,
      h('span', { class: 'muted small' }, 'uloženo ' + fmtDateTime(j.parking_at)), h('br'),
      h('a', { href: `#/zakazka/${j.id}` }, 'Otevřít zakázku'), ' · ',
      h('a', { href: `https://maps.apple.com/?daddr=${j.parking_lat},${j.parking_lng}&dirflg=w`, target: '_blank', rel: 'noopener' }, 'Navigovat'));
    m.bindPopup(popup);
    return m;
  });

  if (markers.length) map.fitBounds(L.featureGroup(markers).getBounds().pad(0.3), { maxZoom: 18 });
  else map.setView([49.8, 15.5], 7);
  setTimeout(() => map.invalidateSize(), 100);

  let meMarker;
  meBtn.onclick = () => {
    if (!navigator.geolocation) return toast('Tento prohlížeč neumí zjistit polohu.', 'error');
    navigator.geolocation.getCurrentPosition(pos => {
      const ll = [pos.coords.latitude, pos.coords.longitude];
      meMarker?.remove();
      meMarker = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1 }).addTo(map);
      map.setView(ll, Math.max(map.getZoom(), 17));
    }, err => toast('Polohu se nepodařilo zjistit: ' + err.message, 'error'), { enableHighAccuracy: true, timeout: 15000 });
  };
}

// =====================================================================
// Nastavení
// =====================================================================

async function settingsView({ isCurrent }) {
  loading();
  const used = await api.storageUsed().catch(() => null);
  if (!isCurrent()) return;
  const form = h('div', { class: 'grid' },
    field('Název servisu', inp('service_name', settings.service_name)),
    field('Telefon', inp('phone', settings.phone, { type: 'tel' })),
    field('Adresa', inp('address', settings.address)),
    field('IČO', inp('ico', settings.ico)),
    field('E-mail', inp('email', settings.email, { type: 'email' })),
    field('Podmínky na protokolu', txt('terms', settings.terms, { rows: 5 }), { full: true }),
    field('Informace o osobních údajích (GDPR)', txt('gdpr', settings.gdpr, { rows: 4 }), { full: true }));
  const limit = 1024 * 1024 * 1024;

  screen({ title: 'Nastavení', tab: 'settings' },
    h('div', { class: 'card' }, h('h3', {}, 'Údaje servisu (pro protokol)'), form,
      h('div', { class: 'row end' }, h('button', {
        class: 'btn primary', onclick: async () => {
          const d = readForm(form);
          settings = { ...DEFAULT_SETTINGS, ...Object.fromEntries(Object.entries(d).filter(([, x]) => x != null)) };
          await api.saveSettings(settings);
          toast('Nastavení uloženo');
        },
      }, 'Uložit'))),
    h('div', { class: 'card' }, h('h3', {}, 'Úložiště'),
      used != null ? [
        h('div', { class: 'progress' }, h('div', { style: { width: Math.min(100, used / limit * 100) + '%' } })),
        h('div', { class: 'small' }, `Fotky a dokumenty zabírají ${fmtSize(used)} z 1 GB (bezplatný limit Supabase).`),
      ] : null),
    h('div', { class: 'card' }, h('h3', {}, 'Záloha'),
      h('p', { class: 'muted small' }, 'Stáhne všechny údaje (vozidla, zakázky, kontroly, deník) do souboru. Fotky a dokumenty zůstávají v úložišti.'),
      h('button', {
        class: 'btn', onclick: async () => {
          const data = await api.exportAll();
          download(`servis-zaloha-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2));
        },
      }, '⬇ Stáhnout zálohu')),
    h('div', { class: 'card' }, h('h3', {}, 'Účet'),
      api.mode === 'local' ? [
        h('p', { class: 'muted small' }, 'Běžíš v demo režimu – data jsou jen v tomto prohlížeči. Pro ostrý provoz vyplň js/config.js (viz README).'),
        h('button', { class: 'btn danger', onclick: async () => { if (!confirm('Smazat všechna demo data?')) return; await api.wipe(); location.hash = '#/'; location.reload(); } }, 'Smazat demo data'),
      ] : [
        h('p', { class: 'muted small' }, 'Přihlášen: ' + (user?.email || '')),
        h('button', { class: 'btn', onclick: async () => { await api.signOut(); user = null; location.hash = '#/'; render(); } }, 'Odhlásit'),
      ]));
}

start().catch(e => {
  console.error(e);
  fill(view, h('div', { class: 'card' }, 'Appku se nepodařilo spustit: ' + e.message));
});
