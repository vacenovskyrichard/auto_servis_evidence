import {
  h, field, inp, txt, sel, segmented, readForm, toast, saveState, debounce, icon,
  fmtDate, fmtDateTime, fmtMoney, fmtNum, fmtSize, toLocalInput, normPlate, norm, plural,
  compressImage, signatureDialog, decodeVin, waLink, download,
} from './ui.js';
import {
  STATUSES, statusInfo, normStatus, FUELS, FUEL_LEVELS, ACCESSORIES, STATES, STATE_LABEL, CHECKLIST,
  PHOTO_CATS, DOC_TYPES, docTypeLabel, WORK_STATUSES, PART_STATUSES,
  DEFAULT_SETTINGS, inspectionIssues, sectionState,
} from './model.js';
import { initApi } from './api.js';
import { startI18n, LANG, LANGS, setLang } from './i18n.js';

let api;
let user = null;
let settings = { ...DEFAULT_SETTINGS };
const view = document.getElementById('view');

/** Nahradí obsah prvku; prázdné hodnoty (null/false) a vnořená pole zvládne. */
const fill = (el, ...children) => el.replaceChildren(...children.flat(Infinity).filter(c => c != null && c !== false));

// =====================================================================
// Směrování a rozvržení
// =====================================================================

const routes = [
  [/^\/?$/, carsView],
  [/^\/novy$/, newIntakeView],
  [/^\/zakazka\/([\w-]+)\/protokol$/, protocolView],
  [/^\/zakazka\/([\w-]+)(?:\/(\w+))?$/, jobView],
  [/^\/vozidlo\/([\w-]+)$/, vehicleView],
  [/^\/vozidla-vse$/, allVehiclesView],
  [/^\/mapa$/, mapView],
  [/^\/nastaveni$/, settingsView],
];

const NAV = [
  ['cars', '#/', 'car', 'Auta'],
  ['new', '#/novy', 'plus', 'Příjem'],
  ['map', '#/mapa', 'map', 'Mapa'],
  ['settings', '#/nastaveni', 'settings', 'Nastavení'],
];

function buildNav() {
  fill(document.getElementById('sidebar'),
    h('div', { class: 'brand' }, h('img', { src: 'icons/icon.svg', alt: '' }), h('span', { id: 'brand-name' }, settings.service_name || 'Servis')),
    h('a', { class: 'side-cta', href: '#/novy', 'data-nav': 'new' }, icon('plus'), 'Přijmout auto'),
    NAV.filter(n => n[0] !== 'new').map(([k, href, ic, l]) => h('a', { href, 'data-nav': k }, icon(ic), l)));
  fill(document.getElementById('tabbar'), NAV.filter(n => n[0] !== 'settings').map(([k, href, ic, l]) =>
    h('a', { href, 'data-nav': k, class: k === 'new' ? 'tab-new' : '' }, h('span', { class: 'tab-ic' }, icon(ic, k === 'new' ? 26 : 22)), l)));
}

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

/** Vykreslí obrazovku: záhlaví (titulek, zpět, akce) a obsah. */
function screen({ title, subtitle, back, actions = [], nav, wide }, ...children) {
  document.title = title + ' · ' + (settings.service_name || 'Servis');
  const b = document.getElementById('back');
  b.hidden = !back;
  b.onclick = () => { location.hash = back; };
  fill(document.getElementById('title'), h('span', {}, title), subtitle ? h('small', {}, subtitle) : null);
  const acts = [...actions];
  if (!back && user) acts.push(h('a', { class: 'icon-btn only-mobile', href: '#/nastaveni', 'aria-label': 'Nastavení' }, icon('settings')));
  fill(document.getElementById('actions'), acts);
  document.querySelectorAll('[data-nav]').forEach(a => a.classList.toggle('active', a.dataset.nav === nav));
  view.className = wide ? 'wide' : '';
  fill(view, children);
  window.scrollTo(0, 0);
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
    document.body.append(h('button', { id: 'update-banner', onclick: () => location.reload() }, 'Je k dispozici nová verze appky – klepni pro načtení'));
  }
}

async function start() {
  startI18n();
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
  checkUpdate();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
  api = await initApi();
  if (api.mode === 'local') document.getElementById('demo-banner').hidden = false;
  user = await api.getUser();
  if (user) await loadSettings();
  buildNav();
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
// Společné prvky
// =====================================================================

const carName = v => [v?.make, v?.model].filter(Boolean).join(' ') || 'Neznámé auto';
const plateBadge = plate => h('span', { class: 'plate' }, plate || 'bez SPZ');
function statusBadge(k) {
  const s = statusInfo(k);
  return h('span', { class: 'badge', style: { '--c': s.c } }, s.short || s.l);
}
const isOverdue = j => j.due_date && !['hotovo', 'predano'].includes(normStatus(j.status)) && j.due_date < new Date().toISOString().slice(0, 10);
const section = (title, ...children) => h('section', { class: 'card' }, title ? h('h3', {}, title) : null, ...children);

function ownerButtons(v) {
  const phone = (v.owner_phone || '').replace(/\s/g, '');
  if (!phone && !v.owner_email) return null;
  return h('div', { class: 'btn-row' },
    phone ? h('a', { class: 'btn', href: `tel:${phone}` }, icon('phone', 18), 'Zavolat') : null,
    phone ? h('a', { class: 'btn', href: `sms:${phone}` }, icon('message', 18), 'SMS') : null,
    phone ? h('a', { class: 'btn', href: waLink(phone), target: '_blank', rel: 'noopener' }, 'WhatsApp') : null,
    !phone && v.owner_email ? h('a', { class: 'btn', href: `mailto:${v.owner_email}` }, 'E-mail') : null);
}

/** Tlačítko, které otevře foťák / galerii a nahraje fotky do dané kategorie. */
function photoButton(job, category, label, after, cls = 'btn') {
  const input = h('input', {
    type: 'file', accept: 'image/*', multiple: true, hidden: true,
    onchange: async () => {
      if (!input.files.length) return;
      await uploadPhotos(job, input.files, typeof category === 'function' ? category() : category);
      input.value = '';
      after?.();
    },
  });
  return h('span', { class: 'photo-btn' }, input, h('button', { type: 'button', class: cls, onclick: () => input.click() }, icon('camera', 18), label));
}

async function uploadPhotos(job, fileList, category) {
  const files = [...fileList];
  let done = 0;
  for (const f of files) {
    saveState('saving', `Nahrávám ${done + 1}/${files.length}…`);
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
  saveState('saved', done ? `✓ Nahráno ${done}` : '');
}

/** Tlačítko, které zjistí GPS polohu telefonu a uloží ji jako místo, kde auto stojí. */
function locateButton(job, after, label = 'Auto stojí tady – uložit polohu', cls = 'btn primary block') {
  const text = h('span', {}, label);
  const btn = h('button', {
    type: 'button', class: cls,
    onclick: () => {
      if (!navigator.geolocation) { toast('Tento prohlížeč neumí zjistit polohu.', 'error'); return; }
      btn.disabled = true;
      text.textContent = 'Zjišťuji polohu…';
      navigator.geolocation.getCurrentPosition(async pos => {
        try {
          await saveJob(job, {
            parking_lat: pos.coords.latitude, parking_lng: pos.coords.longitude,
            parking_accuracy: Math.round(pos.coords.accuracy), parking_at: new Date().toISOString(),
            ...(isSpotName(job.parking_text) ? { parking_text: null } : {}),
          });
          toast('Poloha uložena');
        } finally { after?.(); }
      }, err => {
        btn.disabled = false;
        text.textContent = label;
        toast(err.code === 1 ? 'Přístup k poloze je zakázaný. Povol ho v Nastavení iPhonu → Soukromí → Polohové služby.' : 'Polohu se nepodařilo zjistit: ' + err.message, 'error');
      }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
    },
  }, icon('locate', 18), text);
  return btn;
}

// ---------- parkovací místa servisu ----------

/** Seznam parkovacích míst z nastavení: [{name, lat?, lng?}]. */
function getSpots() {
  return (Array.isArray(settings.spots) ? settings.spots : []).filter(s => s && s.name);
}
const isSpotName = t => !!t && getSpots().some(s => s.name === t);

/** Kdo stojí na kterém místě: {název místa: SPZ}, bez zadané zakázky. */
function occupiedSpots(jobs, exceptId) {
  const names = new Set(getSpots().map(s => s.name));
  const occ = {};
  for (const j of jobs) {
    if (j.id === exceptId || normStatus(j.status) === 'predano' || !names.has(j.parking_text)) continue;
    occ[j.parking_text] = j.vehicle?.plate || 'auto';
  }
  return occ;
}

/** Tlačítka parkovacích míst; obsazená jsou šedá se SPZ. */
function spotChips({ current, occupied = {}, onPick }) {
  return h('div', { class: 'spots' }, getSpots().map(s => {
    const occ = occupied[s.name];
    return h('button', {
      type: 'button', class: 'spot' + (s.name === current ? ' on' : '') + (occ ? ' taken' : ''),
      onclick: () => {
        if (occ && !confirm(`Na místě ${s.name} už stojí ${occ}. Přesto sem auto zapsat?`)) return;
        onPick(s);
      },
    }, h('span', {}, s.name), occ ? h('small', {}, occ) : null);
  }));
}

/** Rozloží zápis jako „A1-6, Hala“ na jednotlivá místa. */
function parseSpotNames(text) {
  const out = [];
  for (const part of text.split(/[,;\n]/).map(s => s.trim()).filter(Boolean)) {
    const m = part.match(/^(.*?)(\d+)\s*[-–]\s*\D*?(\d+)$/);
    if (m && +m[3] > +m[2] && +m[3] - +m[2] < 60) for (let i = +m[2]; i <= +m[3]; i++) out.push(m[1] + i);
    else out.push(part);
  }
  return out;
}

const OSM_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const OSM_ATTR = '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const SAT_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const SAT_ATTR = 'Snímky &copy; Esri';

/** Podklad mapy (běžná / satelitní) s přepínacím tlačítkem; volba se pamatuje. */
function baseLayers(L, map, defaultSat) {
  const osm = L.tileLayer(OSM_URL, { maxZoom: 20, maxNativeZoom: 19, attribution: OSM_ATTR });
  const sat = L.tileLayer(SAT_URL, { maxZoom: 20, maxNativeZoom: 19, attribution: SAT_ATTR });
  let on = (localStorage.getItem('map-layer') || (defaultSat ? 'sat' : 'osm')) === 'sat';
  const btn = h('button', { type: 'button', class: 'btn small map-layer-btn' });
  const apply = () => {
    (on ? osm : sat).remove(); (on ? sat : osm).addTo(map);
    btn.textContent = on ? 'Mapa' : 'Satelit';
  };
  btn.onclick = () => { on = !on; localStorage.setItem('map-layer', on ? 'sat' : 'osm'); apply(); };
  apply();
  return btn;
}

/** Celoobrazovkový výběr bodu na mapě: posouvá se mapa pod špendlíkem. Vrací {lat,lng} nebo null. */
async function pickOnMap({ title = 'Kde auto stojí', lat, lng } = {}) {
  let L;
  try { L = await loadLeaflet(); } catch (e) { toast(e.message, 'error'); return null; }
  return new Promise(resolve => {
    const mapEl = h('div', { class: 'picker-map' });
    const meBtn = h('button', { type: 'button', class: 'btn small' }, icon('locate', 16), 'Kde jsem');
    const ov = h('div', { class: 'overlay picker' },
      h('div', { class: 'picker-top' },
        h('button', { type: 'button', class: 'btn ghost', onclick: () => close(null) }, 'Zrušit'),
        h('b', {}, title),
        h('button', {
          type: 'button', class: 'btn primary', onclick: () => {
            const c = map.getCenter();
            localStorage.setItem('map-last', JSON.stringify([c.lat, c.lng]));
            close({ lat: c.lat, lng: c.lng });
          },
        }, 'Uložit')),
      h('div', { class: 'picker-body' }, mapEl,
        h('div', { class: 'picker-cross' }, icon('pin', 44)),
        h('div', { class: 'picker-tools' })),
      h('div', { class: 'picker-hint' }, 'Posuň mapu tak, aby špendlík ukazoval přesně na auto.'));
    const onKey = e => { if (e.key === 'Escape') close(null); };
    function close(val) { document.removeEventListener('keydown', onKey); map.remove(); ov.remove(); resolve(val); }
    document.body.append(ov);
    document.addEventListener('keydown', onKey);

    const map = L.map(mapEl, { maxZoom: 20 });
    ov.querySelector('.picker-tools').append(baseLayers(L, map, true), meBtn);
    // pro orientaci ukážeme parkovací místa, která už jsou zakreslená
    for (const s of getSpots().filter(s => s.lat != null)) {
      L.marker([s.lat, s.lng], { interactive: false, icon: L.divIcon({ className: 'car-pin', html: `<span class="spot-pin">${escHtml(s.name)}</span>`, iconSize: null }) }).addTo(map);
    }
    const locate = (silent) => navigator.geolocation?.getCurrentPosition(
      pos => map.setView([pos.coords.latitude, pos.coords.longitude], 18),
      err => { if (!silent) toast('Polohu se nepodařilo zjistit: ' + err.message, 'error'); },
      { enableHighAccuracy: true, timeout: 15000 });
    meBtn.onclick = () => locate(false);

    const placedSpots = getSpots().filter(s => s.lat != null);
    const last = JSON.parse(localStorage.getItem('map-last') || 'null');
    if (lat != null && lng != null) map.setView([lat, lng], 18);
    else if (placedSpots.length) map.fitBounds(L.latLngBounds(placedSpots.map(s => [s.lat, s.lng])).pad(0.5), { maxZoom: 18 });
    else if (last) map.setView(last, 18);
    else { map.setView([49.8, 15.5], 7); locate(true); }
  });
}

const escHtml = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Přepínač jazyka (názvy jazyků se nepřekládají). */
function langSwitch() {
  return h('div', { class: 'segmented lang-switch', 'data-i18n': 'off' }, LANGS.map(([code, label]) =>
    h('button', { type: 'button', class: code === LANG ? 'on' : '', onclick: () => { if (code !== LANG) setLang(code); } }, label)));
}

// =====================================================================
// Přihlášení
// =====================================================================

function loginView() {
  const form = h('form', {
    class: 'card login',
    onsubmit: async e => {
      e.preventDefault();
      const f = readForm(form);
      const btn = form.querySelector('button');
      btn.disabled = true;
      try {
        user = await api.signIn(f.email, f.password);
        await loadSettings();
        buildNav();
        render();
      } catch (err) {
        toast('Přihlášení se nepovedlo: ' + (err.message === 'Invalid login credentials' ? 'špatný e-mail nebo heslo' : err.message), 'error');
      } finally { btn.disabled = false; }
    },
  },
  h('img', { class: 'login-logo', src: 'icons/icon.svg', alt: '' }),
  h('h2', {}, 'Evidence aut v servisu'),
  field('E-mail', inp('email', '', { type: 'email', autocomplete: 'username', required: true })),
  field('Heslo', inp('password', '', { type: 'password', autocomplete: 'current-password', required: true })),
  h('button', { class: 'btn primary block' }, 'Přihlásit'),
  langSwitch());
  screen({ title: 'Přihlášení' }, form);
}

// =====================================================================
// Auta (hlavní seznam)
// =====================================================================

let carsFilter = 'servis';
let carsQuery = '';

function jobMatches(j, q) {
  if (!q) return true;
  const v = j.vehicle || {};
  const hay = norm([v.plate, normPlate(v.plate), v.vin, v.owner_name, v.owner_phone, v.make, v.model, j.number, j.complaint, j.parking_text].join(' '));
  return norm(q).split(/\s+/).every(w => hay.includes(w));
}

async function carsView({ isCurrent }) {
  loading();
  const jobs = await api.listJobs();
  if (!isCurrent()) return;
  const order = Object.fromEntries(STATUSES.map((s, i) => [s.k, i]));
  jobs.sort((a, b) => (order[normStatus(a.status)] - order[normStatus(b.status)]) || (a.due_date || '9').localeCompare(b.due_date || '9'));

  const FILTERS = [
    ['servis', 'V servisu', j => normStatus(j.status) !== 'predano'],
    ['hotovo', 'K vyzvednutí', j => normStatus(j.status) === 'hotovo'],
    ['predano', 'Předaná', j => normStatus(j.status) === 'predano'],
  ];
  const list = h('div', { class: 'car-list' });
  const seg = h('div', { class: 'seg' });
  const search = h('label', { class: 'search' }, icon('search', 18), h('input', {
    type: 'search', placeholder: 'Hledat SPZ, jméno, auto…', value: carsQuery,
    oninput: e => { carsQuery = e.target.value; draw(); },
  }));

  function draw() {
    const matching = jobs.filter(j => jobMatches(j, carsQuery));
    fill(seg, FILTERS.map(([k, l, fn]) => h('button', {
      class: carsFilter === k ? 'on' : '', onclick: () => { carsFilter = k; draw(); },
    }, l, h('span', { class: 'count' }, matching.filter(fn).length))));
    const fn = FILTERS.find(f => f[0] === carsFilter)[2];
    const shown = matching.filter(fn);
    fill(list, shown.length ? shown.map(carCard) : h('div', { class: 'empty' },
      h('p', {}, jobs.length ? 'Nic tu není.' : 'Zatím tu není žádné auto.'),
      jobs.length ? null : h('a', { class: 'btn primary', href: '#/novy' }, icon('plus', 18), 'Přijmout první auto')));
  }
  draw();
  const active = jobs.filter(j => normStatus(j.status) !== 'predano').length;
  screen({ title: 'Auta v servisu', subtitle: active ? plural(active, 'auto', 'auta', 'aut') : null, nav: 'cars', wide: true,
    actions: [h('a', { class: 'btn primary only-desktop', href: '#/novy' }, icon('plus', 18), 'Přijmout auto')] },
  h('div', { class: 'toolbar' }, search, seg), list);
}

function carCard(j) {
  const v = j.vehicle || {};
  const zavady = inspectionIssues(j.inspection).filter(i => i.state === 'zavada').length;
  return h('a', { class: 'car-card', href: `#/zakazka/${j.id}`, style: { '--c': statusInfo(j.status).c } },
    h('div', { class: 'car-top' }, plateBadge(v.plate), statusBadge(j.status)),
    h('div', { class: 'car-name' }, carName(v)),
    h('div', { class: 'car-owner' }, v.owner_name || '—'),
    j.complaint ? h('div', { class: 'car-desc' }, j.complaint) : null,
    h('div', { class: 'car-meta' },
      j.keys_location ? h('span', {}, icon('key', 14), j.keys_location) : null,
      j.parking_text || j.parking_lat != null ? h('span', {}, icon('pin', 14), j.parking_text || 'poloha uložena') : null,
      j.due_date ? h('span', { class: isOverdue(j) ? 'late' : '' }, icon('clock', 14), fmtDate(j.due_date)) : null,
      zavady ? h('span', { class: 'late' }, icon('alert', 14), plural(zavady, 'závada', 'závady', 'závad')) : null));
}

// =====================================================================
// Příjem auta
// =====================================================================

async function newIntakeView({ params, isCurrent }) {
  loading();
  const [vehicles, activeJobs] = await Promise.all([api.listVehicles(), getSpots().length ? api.listJobs() : []]);
  if (!isCurrent()) return;
  let selected = params.get('v') ? vehicles.find(v => v.id === params.get('v')) || null : null;

  const v0 = selected || {};
  const plate = inp('plate', v0.plate, { class: 'plate-input', autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false', placeholder: '1AB 2345' });
  const hint = h('div', { class: 'match' });
  // kde auto stojí – rovnou při příjmu
  let place = null;
  const spotBox = h('div');
  const occupied = occupiedSpots(activeJobs);
  const drawSpot = () => fill(spotBox,
    spotChips({ current: place?.name, occupied, onPick: s => { place = place?.name === s.name ? null : s; drawSpot(); } }),
    h('button', {
      type: 'button', class: 'link spot-map', onclick: async () => {
        const p = await pickOnMap();
        if (p) { place = { name: null, lat: p.lat, lng: p.lng }; drawSpot(); }
      },
    }, icon('map', 16), place && !place.name ? 'Bod na mapě vybrán ✓ (změnit)' : 'nebo vybrat na mapě'));
  drawSpot();
  const spotField = getSpots().length ? h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Kde auto stojí'), spotBox) : null;
  const form = h('div', { class: 'form' },
    field('SPZ', plate),
    hint,
    h('div', { class: 'grid2' },
      field('Značka', inp('make', v0.make, { placeholder: 'Škoda' })),
      field('Model', inp('model', v0.model, { placeholder: 'Octavia' }))),
    h('div', { class: 'grid2' },
      field('Majitel', inp('owner_name', v0.owner_name, { autocomplete: 'off', placeholder: 'Jméno nebo firma' })),
      field('Telefon', inp('owner_phone', v0.owner_phone, { type: 'tel', autocomplete: 'off' }))),
    field('Co se má udělat', txt('complaint', '', { rows: 3, placeholder: 'Popis závady nebo požadavek zákazníka' })),
    h('div', { class: 'grid2' },
      field('Stav km', inp('mileage', '', { type: 'number', inputmode: 'numeric', min: 0 })),
      field('Klíče', inp('keys_location', '', { placeholder: 'např. háček 12' }))),
    spotField,
    h('details', { class: 'more' },
      h('summary', {}, 'Další údaje', h('span', { class: 'muted' }, ' – VIN, rok, motor, termín, cena…')),
      h('div', { class: 'grid2' },
        field('VIN', vinField(v0.vin)),
        field('Rok výroby', inp('year', v0.year, { type: 'number', inputmode: 'numeric' })),
        field('Motor', inp('engine', v0.engine, { placeholder: '2,0 TDI 110 kW' })),
        field('Palivo', sel('fuel', v0.fuel, FUELS)),
        field('Barva', inp('color', v0.color)),
        field('E-mail majitele', inp('owner_email', v0.owner_email, { type: 'email', autocomplete: 'off' })),
        field('Termín dokončení', inp('due_date', '', { type: 'date' })),
        field('Odhad ceny (Kč)', inp('estimate', '', { type: 'number', inputmode: 'decimal' })),
        field('Palivo v nádrži', segmented('fuel_level', null, FUEL_LEVELS), { full: true })),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Věci ve voze'),
        h('div', { class: 'checks' }, ACCESSORIES.map(([k, l]) => h('label', { class: 'check' },
          h('input', { type: 'checkbox', 'data-group': 'accessories', value: k }), l)))),
      field('Další věci ve voze', inp('items_in_car', ''))));

  const setSelected = v => {
    selected = v;
    for (const k of ['plate', 'make', 'model', 'owner_name', 'owner_phone', 'vin', 'year', 'engine', 'fuel', 'color', 'owner_email']) {
      const el = form.querySelector(`[name="${k}"]`);
      if (el) el.value = v?.[k] ?? '';
    }
    drawHint();
  };
  function drawHint() {
    if (selected) {
      fill(hint, h('div', { class: 'match-on' }, icon('history', 16), h('span', {}, `Auto z evidence (${selected.owner_name || 'bez majitele'}) – údaje se aktualizují. `),
        h('button', { type: 'button', class: 'link', onclick: () => { selected = null; drawHint(); } }, 'Je to jiné auto')));
      return;
    }
    const q = normPlate(plate.value);
    const found = q.length >= 3 ? vehicles.filter(v => normPlate(v.plate).includes(q)).slice(0, 3) : [];
    fill(hint, found.map(v => h('button', { type: 'button', class: 'match-item', onclick: () => setSelected(v) },
      icon('history', 16), h('span', {}, h('b', {}, v.plate), ' ', carName(v), ' · ', v.owner_name || ''), h('span', { class: 'link' }, 'Použít'))));
  }
  plate.addEventListener('input', drawHint);
  drawHint();

  const submit = h('button', {
    class: 'btn primary block big',
    onclick: async () => {
      const d = readForm(form);
      const vdata = {
        plate: d.plate?.toUpperCase() || null, vin: d.vin?.toUpperCase().replace(/\s/g, '') || null,
        make: d.make, model: d.model, year: d.year, engine: d.engine, fuel: d.fuel, color: d.color,
        owner_name: d.owner_name, owner_phone: d.owner_phone, owner_email: d.owner_email,
      };
      if (!vdata.plate && !vdata.vin) { toast('Vyplň SPZ.', 'error'); plate.focus(); return; }
      if (!selected) {
        const dup = vehicles.find(v => (vdata.plate && normPlate(v.plate) === normPlate(vdata.plate)) || (vdata.vin && v.vin === vdata.vin));
        if (dup) selected = dup;
      }
      submit.disabled = true;
      try {
        const vehicle = await api.saveVehicle(selected ? { ...vdata, id: selected.id } : vdata);
        const job = await api.saveJob({
          vehicle_id: vehicle.id, status: 'prijato', inspection: {}, received_at: new Date().toISOString(),
          complaint: d.complaint, mileage: d.mileage, keys_location: d.keys_location, due_date: d.due_date,
          estimate: d.estimate, fuel_level: d.fuel_level, accessories: d.accessories, items_in_car: d.items_in_car,
          ...(place ? { parking_text: place.name || null, parking_lat: place.lat ?? null, parking_lng: place.lng ?? null, parking_at: new Date().toISOString() } : {}),
        });
        toast('Auto přijato');
        location.hash = `#/zakazka/${job.id}`;
      } catch (e) {
        toast('Uložení se nepovedlo: ' + e.message, 'error');
        submit.disabled = false;
      }
    },
  }, icon('check', 20), 'Přijmout auto');

  screen({ title: 'Příjem auta', back: '#/', nav: 'new' },
    h('div', { class: 'narrow' }, h('section', { class: 'card' }, form), submit));
}

function vinField(value) {
  const vin = inp('vin', value, { class: 'mono', maxlength: 17, autocapitalize: 'characters', autocomplete: 'off', spellcheck: 'false', placeholder: '17 znaků' });
  const btn = h('button', {
    type: 'button', class: 'btn',
    onclick: async () => {
      btn.disabled = true;
      try {
        const d = await decodeVin(vin.value);
        const root = vin.closest('.form') || document;
        let n = 0;
        for (const [k, val] of Object.entries(d)) {
          const el = root.querySelector(`[name="${k}"]`);
          if (el && val && !el.value) { el.value = val; n++; }
        }
        toast(n ? `Doplněno ${n} údajů z VIN – zkontroluj je.` : 'Z VIN se nic nového nezjistilo.');
      } catch (e) { toast(e.message, 'error'); } finally { btn.disabled = false; }
    },
  }, 'Načíst');
  return h('div', { class: 'row' }, vin, btn);
}

// =====================================================================
// Zakázka
// =====================================================================

const JOB_TABS = [
  ['prehled', 'Přehled', 'clipboard'],
  ['stav', 'Stav vozu', 'wrench'],
  ['foto', 'Fotky a doklady', 'camera'],
  ['prace', 'Práce a cena', 'receipt'],
];
const TAB_ALIAS = { kontrola: 'stav', dokumenty: 'foto', poloha: 'prehled', denik: 'prehled' };

async function jobView({ m, params, isCurrent }) {
  const id = m[1];
  const t = TAB_ALIAS[m[2]] || m[2];
  const tab = JOB_TABS.some(x => x[0] === t) ? t : 'prehled';
  loading();
  const job = await api.getJob(id);
  if (!isCurrent()) return;
  const v = job.vehicle || {};
  const body = h('div', { class: 'tab-body' });
  const statusRow = h('div', { class: 'status-row' });
  const drawStatus = () => fill(statusRow, STATUSES.map(s => h('button', {
    class: normStatus(job.status) === s.k ? 'on' : '', style: { '--c': s.c },
    onclick: async () => {
      if (normStatus(job.status) === s.k) return;
      const patch = { status: s.k };
      if (s.k === 'predano' && !job.handed_over_at) patch.handed_over_at = new Date().toISOString();
      await saveJob(job, patch);
      drawStatus();
    },
  }, s.short || s.l)));
  drawStatus();

  screen({ title: v.plate || 'Zakázka', subtitle: carName(v), back: '#/', nav: 'cars', wide: true,
    actions: [h('a', { class: 'btn only-desktop', href: `#/zakazka/${id}/protokol` }, icon('pen', 18), 'Protokol a podpis')] },
  h('div', { class: 'job-head' },
    h('div', { class: 'job-id' }, plateBadge(v.plate),
      h('div', {}, h('div', { class: 'job-name' }, carName(v)), h('div', { class: 'muted small' }, `Zakázka #${job.number ?? ''} · přijato ${fmtDate(job.received_at)}`))),
    statusRow),
  h('nav', { class: 'tabs' }, JOB_TABS.map(([k, l, ic]) => h('a', { href: `#/zakazka/${id}/${k}`, class: k === tab ? 'active' : '' }, icon(ic, 18), h('span', {}, l)))),
  body);
  const fns = { prehled: tabPrehled, stav: tabStav, foto: tabFoto, prace: tabPrace };
  await fns[tab](job, body, isCurrent, params.get('cast'));
}

// ---------- Přehled ----------

async function tabPrehled(job, body, isCurrent) {
  const notes = await api.listNotes(job.id);
  if (isCurrent && !isCurrent()) return;
  const v = job.vehicle;
  const rerender = () => tabPrehled(job, body);

  // zákazník + auto (čtení / úprava)
  const infoCard = h('section', { class: 'card' });
  const drawInfo = (editing) => {
    if (!editing) {
      const rows = [
        ['Auto', [carName(v), v.year].filter(Boolean).join(', ')], ['VIN', v.vin], ['Motor', v.engine],
        ['Stav km', job.mileage != null ? fmtNum(job.mileage) + ' km' : null], ['Klíče', job.keys_location],
        ['Palivo v nádrži', (FUEL_LEVELS.find(f => f[0] === job.fuel_level) || [])[1]],
        ['Termín', job.due_date ? fmtDate(job.due_date) : null], ['Odhad ceny', fmtMoney(job.estimate)],
      ].filter(r => r[1]);
      fill(infoCard,
        h('div', { class: 'card-head' }, h('h3', {}, 'Zákazník a auto'), h('button', { class: 'btn small', onclick: () => drawInfo(true) }, icon('pen', 16), 'Upravit')),
        h('div', { class: 'owner' }, h('div', { class: 'owner-name' }, v.owner_name || 'Majitel nevyplněn'), v.owner_phone ? h('div', { class: 'muted' }, v.owner_phone) : null),
        ownerButtons(v),
        h('dl', { class: 'dl' }, rows.map(([k, val]) => [h('dt', {}, k), h('dd', {}, val)])),
        h('a', { class: 'link-row', href: `#/vozidlo/${v.id}` }, icon('history', 16), h('span', {}, 'Historie auta a trvalé doklady'), icon('right', 16)));
      return;
    }
    const form = h('div', { class: 'form' },
      h('div', { class: 'grid2' },
        field('SPZ', inp('plate', v.plate, { class: 'mono', autocapitalize: 'characters' })),
        field('VIN', vinField(v.vin)),
        field('Značka', inp('make', v.make)), field('Model', inp('model', v.model)),
        field('Rok výroby', inp('year', v.year, { type: 'number', inputmode: 'numeric' })),
        field('Motor', inp('engine', v.engine)),
        field('Palivo', sel('fuel', v.fuel, FUELS)), field('Barva', inp('color', v.color)),
        field('Majitel', inp('owner_name', v.owner_name)), field('Telefon', inp('owner_phone', v.owner_phone, { type: 'tel' })),
        field('E-mail', inp('owner_email', v.owner_email, { type: 'email' })), field('Adresa', inp('owner_address', v.owner_address)),
        field('Stav km', inp('mileage', job.mileage, { type: 'number', inputmode: 'numeric' })),
        field('Klíče', inp('keys_location', job.keys_location)),
        field('Termín dokončení', inp('due_date', job.due_date, { type: 'date' })),
        field('Odhad ceny (Kč)', inp('estimate', job.estimate, { type: 'number', inputmode: 'decimal' })),
        field('Palivo v nádrži', segmented('fuel_level', job.fuel_level, FUEL_LEVELS), { full: true }),
        field('Přijato', inp('received_at', toLocalInput(job.received_at), { type: 'datetime-local' })),
        field('Další věci ve voze', inp('items_in_car', job.items_in_car))),
      h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Věci ve voze'),
        h('div', { class: 'checks' }, ACCESSORIES.map(([k, l]) => h('label', { class: 'check' },
          h('input', { type: 'checkbox', 'data-group': 'accessories', value: k, checked: (job.accessories || []).includes(k) }), l)))));
    fill(infoCard,
      h('div', { class: 'card-head' }, h('h3', {}, 'Upravit údaje')),
      form,
      h('div', { class: 'btn-row end' },
        h('button', { class: 'btn', onclick: () => drawInfo(false) }, 'Zrušit'),
        h('button', {
          class: 'btn primary', onclick: async () => {
            const d = readForm(form);
            const vdata = { id: v.id, plate: d.plate?.toUpperCase() || null, vin: d.vin?.toUpperCase().replace(/\s/g, '') || null };
            for (const k of ['make', 'model', 'year', 'engine', 'fuel', 'color', 'owner_name', 'owner_phone', 'owner_email', 'owner_address']) vdata[k] = d[k];
            try {
              Object.assign(v, await api.saveVehicle(vdata));
              await saveJob(job, { mileage: d.mileage, keys_location: d.keys_location, due_date: d.due_date, estimate: d.estimate, fuel_level: d.fuel_level, received_at: d.received_at, items_in_car: d.items_in_car, accessories: d.accessories });
              toast('Uloženo');
              render();
            } catch (e) { toast(e.message, 'error'); }
          },
        }, 'Uložit')));
  };
  drawInfo(false);

  // požadavek
  const complaint = txt('complaint', job.complaint, { rows: 3, placeholder: 'Popis závady nebo požadavek zákazníka' });
  complaint.addEventListener('change', () => saveJob(job, { complaint: complaint.value.trim() || null }));

  // poloha
  const locBody = h('div', { class: 'loc' });
  let occupied = {};
  const drawLoc = () => {
    const hasPt = job.parking_lat != null && job.parking_lng != null;
    const spots = getSpots();
    const put = async patch => {
      await saveJob(job, { parking_accuracy: null, parking_at: new Date().toISOString(), ...patch });
      toast('Místo uloženo');
      drawLoc();
    };
    const placeText = inp('parking_text', isSpotName(job.parking_text) ? '' : job.parking_text, { placeholder: 'např. u lakovny, v ulici Polní…' });
    placeText.addEventListener('change', () => put({ parking_text: placeText.value.trim() || null }));
    fill(locBody,
      job.parking_text || hasPt
        ? h('div', { class: 'loc-line' }, icon('pin', 18), h('b', {}, job.parking_text || 'Bod na mapě'),
          hasPt && job.parking_text ? h('span', { class: 'muted small' }, '· na mapě') : null,
          h('span', { class: 'muted small' }, fmtDateTime(job.parking_at)))
        : h('div', { class: 'loc-line none' }, icon('pin', 18), 'Zatím nezadáno'),
      spots.length
        ? spotChips({ current: job.parking_text, occupied, onPick: s => put({ parking_text: s.name, parking_lat: s.lat ?? null, parking_lng: s.lng ?? null }) })
        : h('p', { class: 'muted small tip' }, 'Tip: v ', h('a', { class: 'link', href: '#/nastaveni' }, 'Nastavení'), ' si vytvoř parkovací místa servisu (např. A1–A6). Pak se tu jen ťukne.'),
      h('div', { class: 'btn-row' },
        h('button', {
          type: 'button', class: 'btn', onclick: async () => {
            const p = await pickOnMap({ lat: job.parking_lat, lng: job.parking_lng });
            if (p) put({ parking_lat: p.lat, parking_lng: p.lng, ...(isSpotName(job.parking_text) ? { parking_text: null } : {}) });
          },
        }, icon('map', 16), 'Vybrat na mapě'),
        locateButton(job, drawLoc, 'Stojím u auta', 'btn'),
        hasPt ? h('a', { class: 'btn', href: `https://maps.apple.com/?daddr=${job.parking_lat},${job.parking_lng}&dirflg=w`, target: '_blank', rel: 'noopener' }, icon('nav', 16), 'Navigovat') : null),
      field(spots.length ? 'Jiné místo (popis)' : 'Popis místa', placeText));
  };
  drawLoc();
  if (getSpots().length) api.listJobs().then(js => { occupied = occupiedSpots(js, job.id); drawLoc(); }).catch(() => {});
  const locCard = section('Kde auto stojí', locBody);

  // poznámky
  const noteInput = txt('note', '', { rows: 2, placeholder: 'Např. „Volal majitel, schválil opravu.“' });
  const notesCard = section('Poznámky',
    h('div', { class: 'note-add' }, noteInput, h('button', {
      class: 'btn primary', onclick: async () => {
        const text = noteInput.value.trim();
        if (!text) return noteInput.focus();
        await api.addNote({ job_id: job.id, body: text });
        rerender();
      },
    }, 'Přidat')),
    notes.map(n => h('div', { class: 'note-row' },
      h('div', { class: 'note-meta' }, h('span', {}, fmtDateTime(n.created_at)),
        h('button', { class: 'icon-btn small', 'aria-label': 'Smazat', onclick: async () => { if (confirm('Smazat poznámku?')) { await api.deleteNote(n.id); rerender(); } } }, icon('trash', 15))),
      h('div', { class: 'pre' }, n.body))));

  // stav vozu – souhrn
  const issues = inspectionIssues(job.inspection);
  const stavCard = h('a', { class: 'card stav-summary', href: `#/zakazka/${job.id}/stav` },
    h('div', { class: 'card-head' }, h('h3', {}, 'Stav vozu'), h('span', { class: 'link' }, 'Zapsat', icon('right', 16))),
    h('div', { class: 'sec-pills' }, CHECKLIST.map(sec => h('span', { class: 'sec-pill ' + (sectionState(job.inspection, sec) || '') }, sec.title))),
    issues.length ? h('ul', { class: 'issues' }, issues.slice(0, 5).map(i => h('li', { class: i.state }, h('b', {}, i.label), i.note ? ' – ' + i.note : ''))) :
      h('div', { class: 'muted small' }, 'Zatím nic nezapsáno – klepni a zapiš stav motoru, podvozku, převodovky…'));

  fill(body, h('div', { class: 'cols' },
    h('div', { class: 'col' },
      section('Co se má udělat', complaint),
      stavCard,
      locCard,
      h('a', { class: 'btn block only-mobile', href: `#/zakazka/${job.id}/protokol` }, icon('pen', 18), 'Protokol a podpis zákazníka')),
    h('div', { class: 'col' },
      infoCard,
      notesCard,
      h('button', {
        class: 'btn ghost danger small', onclick: async () => {
          if (!confirm('Opravdu smazat celou zakázku včetně fotek a dokladů? Auto v evidenci zůstane.')) return;
          await api.deleteJob(job.id);
          toast('Zakázka smazána');
          location.hash = '#/';
        },
      }, icon('trash', 16), 'Smazat zakázku'))));
}

// ---------- Stav vozu ----------

async function tabStav(job, body, isCurrent, openKey) {
  const files = await api.listFiles({ job_id: job.id });
  if (isCurrent && !isCurrent()) return;
  const data = job.inspection = job.inspection || {};
  const persist = debounce(() => saveJob(job, { inspection: data }), 600);

  const cards = CHECKLIST.map(sec => {
    const card = h('section', { class: 'card stav-card', id: 'sec-' + sec.key });
    const photoCount = files.filter(f => f.kind === 'foto' && f.category === sec.key).length;
    const stateBtns = STATES.map(s => h('button', {
      type: 'button', class: 'st st-' + s.k,
      onclick: () => {
        data._sec ||= {};
        if (data._sec[sec.key] === s.k) delete data._sec[sec.key]; else data._sec[sec.key] = s.k;
        drawState(); persist();
      },
    }, s.l));
    const note = h('textarea', {
      rows: 2, placeholder: `Popis – ${sec.title.toLowerCase()}…`, value: data._notes?.[sec.key] || '',
      oninput: e => { (data._notes ||= {})[sec.key] = e.target.value; persist(); },
    });
    const detailCount = h('span', { class: 'muted' });
    const rows = sec.items.map(([k, l, unit]) => inspectionRow(k, l, unit, data, () => { drawState(); persist(); }));
    function drawState() {
      const manual = data._sec?.[sec.key];
      stateBtns.forEach((b, i) => b.classList.toggle('on', manual === STATES[i].k));
      card.dataset.state = sectionState(data, sec) || '';
      const done = sec.items.filter(([k]) => data[k]?.s).length;
      const bad = sec.items.filter(([k]) => data[k]?.s === 'zavada' || data[k]?.s === 'pozor').length;
      detailCount.textContent = ` (${done}/${sec.items.length}${bad ? `, ${bad} k řešení` : ''})`;
    }
    drawState();
    fill(card,
      h('div', { class: 'stav-head' }, h('h3', {}, sec.title), h('div', { class: 'states' }, stateBtns)),
      note,
      h('div', { class: 'stav-foot' },
        photoButton(job, sec.key, photoCount ? `Fotky (${photoCount})` : 'Vyfotit', () => tabStav(job, body, null, sec.key), 'btn small')),
      h('details', { class: 'detail' }, h('summary', {}, 'Podrobná kontrola', detailCount), rows));
    return card;
  });

  fill(body,
    h('p', { class: 'muted hint-line' }, 'U každé části zvol stav a případně ji popiš. Ukládá se samo.'),
    h('div', { class: 'stav-grid' }, cards));
  if (openKey) document.getElementById('sec-' + openKey)?.scrollIntoView({ block: 'start' });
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
    type: 'button', class: 'st small st-' + s.k,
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

// ---------- Fotky a doklady ----------

async function tabFoto(job, body, isCurrent) {
  const [jobFiles, vehFiles] = await Promise.all([api.listFiles({ job_id: job.id }), api.listFiles({ vehicle_id: job.vehicle_id, job_id: null })]);
  const photos = jobFiles.filter(f => f.kind === 'foto');
  const docs = [...jobFiles, ...vehFiles].filter(f => f.kind === 'dokument');
  const urls = await api.fileUrls([...photos.map(f => f.thumb_path || f.path), ...docs.map(d => d.path)]);
  if (isCurrent && !isCurrent()) return;
  const rerender = () => tabFoto(job, body);
  const catSel = sel('cat', 'prijem', PHOTO_CATS, { class: 'inline-select', 'aria-label': 'Kategorie fotek' });

  const groups = PHOTO_CATS.map(([k, l]) => [l, photos.filter(f => f.category === k)]).filter(g => g[1].length);
  const other = photos.filter(f => !PHOTO_CATS.some(c => c[0] === f.category));
  if (other.length) groups.push(['Ostatní', other]);

  fill(body, h('div', { class: 'cols' },
    h('div', { class: 'col grow' },
      h('section', { class: 'card' },
        h('div', { class: 'card-head' }, h('h3', {}, 'Fotky'), h('span', { class: 'muted small' }, photos.length ? plural(photos.length, 'fotka', 'fotky', 'fotek') : '')),
        h('div', { class: 'btn-row' }, photoButton(job, () => catSel.value, 'Vyfotit / nahrát', rerender, 'btn primary'), catSel),
        groups.length ? groups.map(([l, fs]) => [
          h('div', { class: 'group-label' }, l),
          h('div', { class: 'gallery' }, fs.map(f => h('button', {
            type: 'button', class: 'thumb', onclick: () => lightbox(photos, photos.indexOf(f), rerender),
          }, h('img', { src: urls[f.thumb_path || f.path], loading: 'lazy', alt: l })))),
        ]) : h('p', { class: 'muted small' }, 'Při příjmu nafoť auto dokola – chrání to při sporech o poškození. Fotky se před nahráním zmenší.'))),
    h('div', { class: 'col' }, docsCard(job, job.vehicle_id, docs, urls, rerender))));
}

function docsCard(job, vehicleId, docs, urls, rerender) {
  const typeSel = sel('doctype', 'plna_moc', DOC_TYPES, { 'aria-label': 'Typ dokladu' });
  const permanent = h('input', { type: 'checkbox' });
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
          const blob = f.type.startsWith('image/') ? await compressImage(f, 2200, 0.82) : null;
          await api.uploadFile({
            blob: blob || f, thumb: null, name: f.name, mime: blob ? 'image/jpeg' : (f.type || 'application/octet-stream'),
            kind: 'dokument', category: typeSel.value,
            job_id: job && !permanent.checked ? job.id : null, vehicle_id: vehicleId,
          });
          n++;
        } catch (e) { toast(`${f.name}: ${e.message}`, 'error'); }
      }
      saveState('saved', n ? `✓ Nahráno ${n}` : '');
      rerender();
    },
  });
  const row = d => h('div', { class: 'doc' },
    h('a', { class: 'doc-main', href: urls[d.path], target: '_blank', rel: 'noopener' },
      h('span', { class: 'doc-icon' }, icon('file', 20)),
      h('span', {}, h('div', { class: 'doc-name' }, d.name || 'Doklad'),
        h('div', { class: 'muted small' }, docTypeLabel(d.category), ' · ', fmtDate(d.created_at), job && !d.job_id ? ' · trvale u auta' : ''))),
    h('button', { class: 'icon-btn small', 'aria-label': 'Smazat', onclick: async () => { if (confirm(`Smazat „${d.name}“?`)) { await api.deleteFile(d); rerender(); } } }, icon('trash', 16)));
  return h('section', { class: 'card' },
    h('div', { class: 'card-head' }, h('h3', {}, 'Doklady'), h('span', { class: 'muted small' }, 'plné moci, TP, faktury…')),
    h('div', { class: 'btn-row' }, h('button', { class: 'btn primary', onclick: () => fileInp.click() }, icon('file', 18), 'Přidat doklad'), typeSel),
    job ? h('label', { class: 'check' }, permanent, 'Uložit trvale k autu (i pro další návštěvy)') : null,
    fileInp,
    docs.length ? docs.map(row) : h('p', { class: 'muted small' }, 'Zatím žádné doklady. Na iPhonu jde zvolit i „Naskenovat dokumenty“.'));
}

async function lightbox(files, index, onChange) {
  let i = index;
  let changed = false;
  const img = h('img', { alt: '' });
  const caption = h('div', { class: 'lb-caption' });
  const catSel = sel('cat', '', PHOTO_CATS, {
    class: 'inline-select',
    onchange: async () => { files[i].category = catSel.value; await api.updateFile(files[i]); changed = true; toast('Kategorie změněna'); },
  });
  const close = () => { overlay.remove(); document.removeEventListener('keydown', onKey); if (changed) onChange?.(); };
  const show = async () => {
    const f = files[i];
    catSel.value = f.category || 'ostatni';
    caption.textContent = `${i + 1} / ${files.length} · ${fmtDateTime(f.created_at)}`;
    img.src = (await api.fileUrls([f.path]))[f.path];
  };
  const go = d => { i = (i + d + files.length) % files.length; show(); };
  const onKey = e => { if (e.key === 'Escape') close(); if (e.key === 'ArrowLeft') go(-1); if (e.key === 'ArrowRight') go(1); };
  let touchX = null;
  const overlay = h('div', { class: 'overlay lightbox' },
    h('div', { class: 'lb-top' }, caption, h('button', { class: 'icon-btn light', 'aria-label': 'Zavřít', onclick: close }, icon('x', 24))),
    h('div', {
      class: 'lb-img',
      ontouchstart: e => { touchX = e.touches[0].clientX; },
      ontouchend: e => { if (touchX == null) return; const dx = e.changedTouches[0].clientX - touchX; if (Math.abs(dx) > 50) go(dx < 0 ? 1 : -1); touchX = null; },
    }, img),
    h('div', { class: 'lb-bottom' },
      files.length > 1 ? h('button', { class: 'icon-btn light', 'aria-label': 'Předchozí', onclick: () => go(-1) }, icon('back', 24)) : null,
      catSel,
      h('button', {
        class: 'icon-btn light', 'aria-label': 'Smazat', onclick: async () => {
          if (!confirm('Smazat tuto fotku?')) return;
          await api.deleteFile(files[i]);
          files.splice(i, 1);
          changed = true;
          if (!files.length) return close();
          go(0);
        },
      }, icon('trash', 22)),
      files.length > 1 ? h('button', { class: 'icon-btn light', 'aria-label': 'Další', onclick: () => go(1) }, icon('right', 24)) : null));
  document.body.append(overlay);
  document.addEventListener('keydown', onKey);
  show();
}

// ---------- Práce a cena ----------

const itemTotal = i => (Number(i.qty) || 0) * (Number(i.price) || 0);

async function tabPrace(job, body, isCurrent) {
  const items = await api.listItems(job.id);
  if (isCurrent && !isCurrent()) return;
  const totals = h('section', { class: 'card totals' });

  const drawTotals = () => {
    const w = items.filter(i => i.kind === 'prace').reduce((s, i) => s + itemTotal(i), 0);
    const p = items.filter(i => i.kind === 'dil').reduce((s, i) => s + itemTotal(i), 0);
    fill(totals,
      h('h3', {}, 'Souhrn'),
      h('div', { class: 'sum-row' }, h('span', {}, 'Práce'), h('span', {}, fmtMoney(w))),
      h('div', { class: 'sum-row' }, h('span', {}, 'Díly'), h('span', {}, fmtMoney(p))),
      h('div', { class: 'sum-row total' }, h('span', {}, 'Celkem'), h('span', {}, fmtMoney(w + p))),
      job.estimate ? h('div', { class: 'sum-row muted small' }, h('span', {}, 'Odhad při příjmu'), h('span', { class: w + p > job.estimate ? 'late' : '' }, fmtMoney(job.estimate))) : null,
      h('button', { class: 'btn block', onclick: () => shareQuote(job, items) }, icon('share', 18), 'Poslat zákazníkovi'));
  };

  const listCard = (kind, title, statuses) => {
    const list = h('div', { class: 'items' });
    const drawList = () => fill(list, items.filter(i => i.kind === kind).map(itemRow));
    const itemRow = it => {
      const row = h('div', { class: 'work-item' },
        h('div', { class: 'wi-main' },
          inp('name', it.name, { class: 'wi-name', 'aria-label': 'Název' }),
          h('button', {
            type: 'button', class: 'icon-btn small', 'aria-label': 'Smazat',
            onclick: async () => {
              if (!confirm(`Smazat „${it.name}“?`)) return;
              await api.deleteItem(it.id);
              items.splice(items.indexOf(it), 1);
              drawList(); drawTotals();
            },
          }, icon('trash', 16))),
        h('div', { class: 'wi-line' },
          h('label', { class: 'mini' }, h('span', {}, kind === 'prace' ? 'hod' : 'ks'), inp('qty', it.qty, { type: 'number', inputmode: 'decimal', step: 'any', min: 0 })),
          h('label', { class: 'mini' }, h('span', {}, 'Kč / j.'), inp('price', it.price, { type: 'number', inputmode: 'decimal', step: 'any', min: 0 })),
          h('label', { class: 'mini' }, h('span', {}, 'Stav'), sel('status', it.status, statuses)),
          h('span', { class: 'wi-total' }, fmtMoney(itemTotal(it)))),
        kind === 'dil' ? inp('note', it.note, { class: 'wi-note', placeholder: 'Dodavatel, kód dílu…' }) : null);
      row.addEventListener('change', async () => {
        const d = readForm(row);
        if (!d.name) { toast('Název nesmí být prázdný', 'error'); return; }
        Object.assign(it, d, { qty: d.qty ?? 1 });
        row.querySelector('.wi-total').textContent = fmtMoney(itemTotal(it));
        drawTotals();
        saveState('saving');
        try { await api.saveItem({ id: it.id, name: it.name, qty: it.qty, price: it.price, status: it.status, note: it.note ?? null }); saveState('saved'); } catch (e) { saveState('error'); toast(e.message, 'error'); }
      });
      return row;
    };
    const addName = inp('new', '', { placeholder: kind === 'prace' ? 'Přidat práci…' : 'Přidat díl…' });
    const addPrice = inp('newprice', '', { type: 'number', inputmode: 'decimal', step: 'any', min: 0, placeholder: 'Kč', class: 'price' });
    const add = async () => {
      const name = addName.value.trim();
      if (!name) { addName.focus(); return; }
      const it = await api.saveItem({ job_id: job.id, kind, name, qty: 1, price: addPrice.value === '' ? null : Number(addPrice.value), status: statuses[0][0], note: null });
      items.push(it);
      addName.value = ''; addPrice.value = '';
      drawList(); drawTotals();
      addName.focus();
    };
    addName.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
    drawList();
    return h('section', { class: 'card' }, h('h3', {}, title), list,
      h('div', { class: 'add-row' }, addName, addPrice, h('button', { class: 'btn primary', 'aria-label': 'Přidat', onclick: add }, icon('plus', 20))));
  };

  drawTotals();
  fill(body, h('div', { class: 'cols' },
    h('div', { class: 'col grow' }, listCard('prace', 'Práce', WORK_STATUSES), listCard('dil', 'Díly', PART_STATUSES)),
    h('div', { class: 'col' }, totals)));
}

async function shareQuote(job, items) {
  const v = job.vehicle;
  const issues = inspectionIssues(job.inspection);
  const lines = [`Dobrý den, posíláme informace k vozu ${carName(v)} ${v.plate || ''}.`, ''];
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
  try { if (navigator.share) { await navigator.share({ text }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast('Text zkopírován – vlož ho do SMS / WhatsAppu / e-mailu.'); } catch { prompt('Zkopíruj text:', text); }
}

// =====================================================================
// Protokol a podpis
// =====================================================================

async function protocolView({ m, isCurrent }) {
  loading();
  const job = await api.getJob(m[1]);
  const [files, items] = await Promise.all([api.listFiles({ job_id: job.id }), api.listItems(job.id)]);
  const photos = files.filter(f => f.kind === 'foto' && (f.category === 'prijem' || f.category === 'poskozeni')).slice(0, 12);
  const urls = await api.fileUrls([...photos.map(f => f.thumb_path || f.path), job.signature_path, job.handover_signature_path]);
  if (!isCurrent()) return;
  const v = job.vehicle;
  const rerender = () => render();

  const consent = h('div', { class: 'form' },
    field('Jméno podepisujícího', inp('signer_name', job.signer_name ?? v.owner_name, { placeholder: 'Zákazník / zmocněnec' })),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'work_authorized', checked: job.work_authorized }),
      'Zákazník souhlasí s provedením prací' + (job.estimate ? ` do ${fmtMoney(job.estimate)}` : '')),
    h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'gdpr_consent', checked: job.gdpr_consent }),
      'Seznámen se zpracováním osobních údajů'));
  consent.addEventListener('change', debounce(async () => { await saveJob(job, readForm(consent)); rerender(); }, 400));

  const sign = async which => {
    const blob = await signatureDialog(which === 'intake' ? 'Podpis při převzetí auta' : 'Podpis při předání auta');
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
  const insp = job.inspection || {};
  const issues = inspectionIssues(insp).filter(i => i.label !== i.section);
  const accLabels = (job.accessories || []).map(k => (ACCESSORIES.find(a => a[0] === k) || [k, k])[1]);
  const sum = items.reduce((t, i) => t + itemTotal(i), 0);
  const prow = (k, val) => h('tr', {}, h('th', {}, k), h('td', {}, val || ''));
  const condRows = CHECKLIST.map(sec => [sec, sectionState(insp, sec), insp._notes?.[sec.key]]).filter(([, st, n]) => st || n);

  const protocol = h('article', { class: 'protocol', 'data-i18n': 'off' },
    h('header', { class: 'p-head' },
      h('div', {}, h('div', { class: 'p-service' }, s.service_name),
        h('div', { class: 'small' }, [s.address, s.ico ? 'IČO ' + s.ico : '', s.phone, s.email].filter(Boolean).join(' · '))),
      h('div', { class: 'p-title' }, h('div', {}, 'Zakázkový list'), h('div', { class: 'small' }, `č. ${job.number ?? ''}`))),
    h('section', { class: 'p-grid' },
      h('div', {}, h('h4', {}, 'Vozidlo'), h('table', {}, h('tbody', {},
        prow('SPZ', v.plate), prow('VIN', v.vin), prow('Vozidlo', [carName(v), v.year].filter(Boolean).join(' ')),
        prow('Motor / palivo', [v.engine, (FUELS.find(f => f[0] === v.fuel) || [])[1]].filter(Boolean).join(', '))))),
      h('div', {}, h('h4', {}, 'Zákazník'), h('table', {}, h('tbody', {},
        prow('Jméno', v.owner_name), prow('Telefon', v.owner_phone), prow('E-mail', v.owner_email), prow('Adresa', v.owner_address))))),
    h('section', {}, h('h4', {}, 'Příjem'), h('table', {}, h('tbody', {},
      prow('Přijato', fmtDateTime(job.received_at)), prow('Termín', fmtDate(job.due_date)),
      prow('Stav km', job.mileage != null ? fmtNum(job.mileage) + ' km' : ''),
      prow('Palivo', (FUEL_LEVELS.find(f => f[0] === job.fuel_level) || [])[1]),
      prow('Věci ve voze', [...accLabels, job.items_in_car].filter(Boolean).join(', ')),
      prow('Požadavek', job.complaint), prow('Odhad ceny', fmtMoney(job.estimate))))),
    photos.length ? h('section', {}, h('h4', {}, 'Fotodokumentace při příjmu'),
      h('div', { class: 'p-photos' }, photos.map(f => h('img', { src: urls[f.thumb_path || f.path], alt: '' })))) : null,
    condRows.length ? h('section', {}, h('h4', {}, 'Stav vozu'),
      h('table', { class: 'lined' }, h('tbody', {}, condRows.map(([sec, st, n]) => h('tr', {},
        h('th', {}, sec.title), h('td', { class: 'st-' + (st || '') }, st ? STATE_LABEL[st] : '–'), h('td', { class: 'pre' }, n || '')))))) : null,
    issues.length ? h('section', {}, h('h4', {}, 'Zjištěné závady (podrobně)'),
      h('table', { class: 'lined' }, h('tbody', {}, issues.map(i => h('tr', {},
        h('td', {}, i.label, i.value ? ` (${i.value}${i.unit && i.unit !== 'text' ? ' ' + i.unit : ''})` : ''),
        h('td', { class: 'st-' + i.state }, STATE_LABEL[i.state]), h('td', {}, i.note || '')))))) : null,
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
      h('p', {}, (job.gdpr_consent ? '☑ ' : '') + s.gdpr)),
    h('section', { class: 'p-sign' },
      h('div', {}, h('div', { class: 'sig-img' }, job.signature_path ? h('img', { src: urls[job.signature_path], alt: 'Podpis' }) : null),
        h('div', { class: 'small' }, 'Převzetí: ', job.signer_name || v.owner_name || '', job.signed_at ? ', ' + fmtDateTime(job.signed_at) : '')),
      h('div', {}, h('div', { class: 'sig-img' }, job.handover_signature_path ? h('img', { src: urls[job.handover_signature_path], alt: 'Podpis' }) : null),
        h('div', { class: 'small' }, 'Předání zákazníkovi', job.handover_signed_at ? ', ' + fmtDateTime(job.handover_signed_at) : ''))));

  screen({ title: 'Protokol a podpis', subtitle: v.plate, back: `#/zakazka/${job.id}`, nav: 'cars', wide: true },
    h('div', { class: 'cols' },
      h('div', { class: 'col no-print' },
        section('Podpisy',
          consent,
          h('div', { class: 'sign-btns' },
            h('button', { class: 'btn primary block', onclick: () => sign('intake') }, icon('pen', 18), job.signature_path ? 'Převzetí – podepsat znovu' : 'Podpis při převzetí'),
            h('button', { class: 'btn block', onclick: () => sign('handover') }, icon('pen', 18), job.handover_signature_path ? 'Předání – podepsat znovu' : 'Podpis při předání'))),
        section('Tisk',
          h('button', { class: 'btn block', onclick: () => window.print() }, icon('printer', 18), 'Vytisknout / uložit PDF'),
          h('p', { class: 'muted small' }, 'Na iPhonu: Tisk → v náhledu roztáhni dvěma prsty → Sdílet → Uložit do Souborů nebo poslat.'))),
      h('div', { class: 'col grow' }, protocol)));
}

// =====================================================================
// Auto (historie)
// =====================================================================

async function vehicleView({ m, isCurrent }) {
  loading();
  const id = m[1];
  const [v, jobs, files] = await Promise.all([api.getVehicle(id), api.listJobs(), api.listFiles({ vehicle_id: id, job_id: null })]);
  const docs = files.filter(f => f.kind === 'dokument');
  const urls = await api.fileUrls(docs.map(d => d.path));
  if (!isCurrent()) return;
  const history = jobs.filter(j => j.vehicle_id === id);

  screen({ title: v.plate || 'Auto', subtitle: carName(v), back: history[0] ? `#/zakazka/${history[0].id}` : '#/', nav: 'cars', wide: true },
    h('div', { class: 'cols' },
      h('div', { class: 'col grow' },
        section('Historie v servisu',
          history.length ? history.map(j => h('a', { class: 'hist', href: `#/zakazka/${j.id}` },
            h('div', { class: 'row between' }, h('b', {}, fmtDate(j.received_at)), statusBadge(j.status)),
            h('div', { class: 'muted small' }, `#${j.number ?? ''}`, j.mileage != null ? ` · ${fmtNum(j.mileage)} km` : '', j.complaint ? ' · ' + j.complaint.slice(0, 100) : ''))) :
            h('p', { class: 'muted small' }, 'Zatím žádná zakázka.')),
        h('a', { class: 'btn primary block', href: `#/novy?v=${id}` }, icon('plus', 18), 'Nový příjem tohoto auta')),
      h('div', { class: 'col' },
        section('Auto a majitel',
          h('dl', { class: 'dl' }, [['SPZ', v.plate], ['VIN', v.vin], ['Rok', v.year], ['Motor', v.engine], ['Barva', v.color],
            ['Majitel', v.owner_name], ['Telefon', v.owner_phone], ['E-mail', v.owner_email]].filter(r => r[1]).map(([k, val]) => [h('dt', {}, k), h('dd', {}, val)])),
          ownerButtons(v)),
        docsCard(null, id, docs, urls, render),
        h('button', {
          class: 'btn ghost danger small', onclick: async () => {
            if (!confirm(`Smazat auto ${v.plate || v.vin} včetně všech ${history.length} zakázek, fotek a dokladů? Nejde to vrátit.`)) return;
            await api.deleteVehicle(id);
            toast('Auto smazáno');
            location.hash = '#/';
          },
        }, icon('trash', 16), 'Smazat auto z evidence'))));
}

async function allVehiclesView({ isCurrent }) {
  loading();
  const vehicles = await api.listVehicles();
  if (!isCurrent()) return;
  let q = '';
  const list = h('div', { class: 'car-list' });
  const draw = () => fill(list, vehicles
    .filter(v => !q || norm([v.plate, normPlate(v.plate), v.vin, v.owner_name, v.make, v.model].join(' ')).includes(norm(q)))
    .map(v => h('a', { class: 'car-card', href: `#/vozidlo/${v.id}` },
      h('div', { class: 'car-top' }, plateBadge(v.plate)), h('div', { class: 'car-name' }, carName(v)), h('div', { class: 'car-owner' }, v.owner_name || '—'))));
  draw();
  screen({ title: 'Všechna auta', subtitle: plural(vehicles.length, 'auto', 'auta', 'aut'), back: '#/nastaveni', nav: 'settings', wide: true },
    h('div', { class: 'toolbar' }, h('label', { class: 'search' }, icon('search', 18), h('input', { type: 'search', placeholder: 'Hledat…', oninput: e => { q = e.target.value; draw(); } }))),
    list);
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
  const active = jobs.filter(j => normStatus(j.status) !== 'predano');
  const placed = active.filter(j => j.parking_lat != null && j.parking_lng != null);
  const missing = active.filter(j => j.parking_lat == null || j.parking_lng == null);

  const mapEl = h('div', { class: 'carmap' });
  const side = h('div', { class: 'card map-side' });
  const meBtn = h('button', { class: 'btn' }, icon('locate', 18), h('span', { class: 'only-desktop-inline' }, 'Kde jsem'));
  screen({ title: 'Mapa aut', subtitle: placed.length ? `${placed.length} na mapě` : null, nav: 'map', wide: true, actions: [meBtn] },
    h('div', { class: 'map-layout' }, mapEl, side));

  const map = L.map(mapEl, { zoomControl: true, maxZoom: 20 });
  const layerBtn = baseLayers(L, map, false);
  mapEl.append(h('div', { class: 'map-tools' }, layerBtn));
  L.DomEvent.disableClickPropagation(layerBtn);
  const taken = new Set(placed.map(j => j.parking_text));
  for (const s of getSpots().filter(s => s.lat != null && !taken.has(s.name))) {
    L.marker([s.lat, s.lng], { interactive: false, icon: L.divIcon({ className: 'car-pin', html: `<span class="spot-pin free">${escHtml(s.name)}</span>`, iconSize: null }) }).addTo(map);
  }
  const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const markers = {};
  for (const j of placed) {
    const v = j.vehicle || {};
    const st = statusInfo(j.status);
    const mk = L.marker([j.parking_lat, j.parking_lng], {
      icon: L.divIcon({ className: 'car-pin', html: `<span class="car-pin-label" style="--c:${st.c}">${esc(v.plate || '?')}</span>`, iconSize: null, iconAnchor: [0, 0] }),
    }).addTo(map);
    mk.bindPopup(h('div', { class: 'car-popup' },
      h('b', {}, v.plate || ''), ' ', carName(v), h('br'),
      h('span', { style: { color: st.c, fontWeight: '600' } }, st.l), h('br'),
      j.parking_text ? [j.parking_text, h('br')] : null,
      j.keys_location ? ['Klíče: ' + j.keys_location, h('br')] : null,
      h('a', { href: `#/zakazka/${j.id}` }, 'Otevřít zakázku'), ' · ',
      h('a', { href: `https://maps.apple.com/?daddr=${j.parking_lat},${j.parking_lng}&dirflg=w`, target: '_blank', rel: 'noopener' }, 'Navigovat')));
    markers[j.id] = mk;
  }
  const listItem = j => h('button', {
    class: 'map-item', onclick: () => {
      if (markers[j.id]) { map.setView(markers[j.id].getLatLng(), 19); markers[j.id].openPopup(); mapEl.scrollIntoView({ block: 'nearest' }); } else location.hash = `#/zakazka/${j.id}`;
    },
  }, plateBadge(j.vehicle?.plate),
  h('span', { class: 'map-item-text' }, h('b', {}, carName(j.vehicle)), h('span', { class: 'muted small' }, j.parking_text || (markers[j.id] ? 'poloha uložena' : 'bez polohy – otevřít'))),
  statusBadge(j.status));
  fill(side,
    h('h3', {}, 'Auta v servisu'),
    active.length ? [...placed, ...missing].map(listItem) : h('p', { class: 'muted small' }, 'V servisu teď není žádné auto.'));

  const ms = Object.values(markers);
  if (ms.length) map.fitBounds(L.featureGroup(ms).getBounds().pad(0.3), { maxZoom: 18 });
  else map.setView([49.8, 15.5], 7);
  setTimeout(() => map.invalidateSize(), 100);

  let me;
  meBtn.onclick = () => {
    if (!navigator.geolocation) return toast('Tento prohlížeč neumí zjistit polohu.', 'error');
    navigator.geolocation.getCurrentPosition(pos => {
      const ll = [pos.coords.latitude, pos.coords.longitude];
      me?.remove();
      me = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#2563eb', fillOpacity: 1 }).addTo(map);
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
  const form = h('div', { class: 'form' },
    h('div', { class: 'grid2' },
      field('Název servisu', inp('service_name', settings.service_name)),
      field('Telefon', inp('phone', settings.phone, { type: 'tel' })),
      field('Adresa', inp('address', settings.address)),
      field('IČO', inp('ico', settings.ico)),
      field('E-mail', inp('email', settings.email, { type: 'email' }))),
    field('Podmínky na protokolu', txt('terms', settings.terms, { rows: 4 })),
    field('Informace o osobních údajích (GDPR)', txt('gdpr', settings.gdpr, { rows: 3 })));
  const limit = 1024 * 1024 * 1024;

  // parkovací místa servisu
  const spotsList = h('div', { class: 'spot-list' });
  const persistSpots = async list => {
    settings = { ...settings, spots: list };
    await api.saveSettings(settings);
  };
  const drawSpots = () => {
    const list = getSpots();
    fill(spotsList, list.length ? list.map((s, i) => {
      const name = inp('', s.name, { 'aria-label': 'Název místa' });
      name.addEventListener('change', async () => {
        const v = name.value.trim();
        if (!v) return;
        await persistSpots(getSpots().map((x, k) => k === i ? { ...x, name: v } : x));
        toast('Uloženo');
      });
      return h('div', { class: 'spot-row' }, name,
        h('button', {
          type: 'button', class: 'btn small' + (s.lat != null ? ' placed' : ''), title: 'Zakreslit místo do mapy',
          onclick: async () => {
            const p = await pickOnMap({ title: 'Místo ' + s.name, lat: s.lat, lng: s.lng });
            if (!p) return;
            await persistSpots(getSpots().map((x, k) => k === i ? { ...x, lat: p.lat, lng: p.lng } : x));
            toast('Místo zakresleno'); drawSpots();
          },
        }, icon('pin', 16), s.lat != null ? 'Na mapě ✓' : 'Do mapy'),
        h('button', {
          type: 'button', class: 'icon-btn small', 'aria-label': 'Smazat místo',
          onclick: async () => { await persistSpots(getSpots().filter((_, k) => k !== i)); drawSpots(); },
        }, icon('trash', 16)));
    }) : h('p', { class: 'muted small' }, 'Zatím žádná místa.'));
  };
  drawSpots();
  const newSpot = inp('', '', { placeholder: 'např. A1-6, Hala, Před dílnou 1-3' });
  const addSpots = async () => {
    const names = parseSpotNames(newSpot.value).filter(n => !getSpots().some(s => s.name === n));
    if (!names.length) return newSpot.focus();
    await persistSpots([...getSpots(), ...names.map(name => ({ name }))]);
    newSpot.value = '';
    toast(names.length === 1 ? 'Místo přidáno' : `Přidáno ${names.length} míst`);
    drawSpots();
  };
  newSpot.addEventListener('keydown', e => { if (e.key === 'Enter') addSpots(); });
  const spotsCard = section('Parkovací místa',
    h('p', { class: 'muted small' }, 'U auta se pak místo jen ťukne. Když místo zakreslíš do mapy, auta na něm se ukážou na mapě aut.'),
    spotsList,
    h('div', { class: 'add-row' }, newSpot, h('button', { type: 'button', class: 'btn primary', 'aria-label': 'Přidat místa', onclick: addSpots }, icon('plus', 18))));

  screen({ title: 'Nastavení', back: '#/', nav: 'settings', wide: true },
    h('div', { class: 'cols' },
      h('div', { class: 'col grow' },
        spotsCard,
        section('Údaje servisu na protokolu', form,
          h('div', { class: 'btn-row end' }, h('button', {
            class: 'btn primary', onclick: async () => {
              const d = readForm(form);
              settings = { ...settings, ...Object.fromEntries(Object.entries(d).filter(([, x]) => x != null)) };
              await api.saveSettings(settings);
              document.getElementById('brand-name').textContent = settings.service_name;
              toast('Uloženo');
            },
          }, 'Uložit')))),
      h('div', { class: 'col' },
        section('Jazyk · Язык', langSwitch()),
        h('a', { class: 'card link-card', href: '#/vozidla-vse' }, icon('car', 20), h('span', {}, 'Všechna auta v evidenci'), icon('right', 18)),
        used != null ? section('Úložiště fotek',
          h('div', { class: 'progress' }, h('div', { style: { width: Math.max(1, Math.min(100, used / limit * 100)) + '%' } })),
          h('div', { class: 'small muted' }, `${fmtSize(used)} z 1 GB (bezplatný limit)`)) : null,
        section('Záloha',
          h('p', { class: 'muted small' }, 'Stáhne všechny údaje do souboru. Fotky a doklady zůstávají v úložišti.'),
          h('button', {
            class: 'btn block', onclick: async () => {
              const data = await api.exportAll();
              download(`servis-zaloha-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(data, null, 2));
            },
          }, icon('download', 18), 'Stáhnout zálohu')),
        section('Účet',
          api.mode === 'local' ? [
            h('p', { class: 'muted small' }, 'Demo režim – data jsou jen v tomto prohlížeči.'),
            h('button', { class: 'btn danger block', onclick: async () => { if (!confirm('Smazat všechna demo data?')) return; await api.wipe(); location.hash = '#/'; location.reload(); } }, 'Smazat demo data'),
          ] : [
            h('p', { class: 'muted small' }, 'Přihlášen: ' + (user?.email || '')),
            h('button', { class: 'btn block', onclick: async () => { await api.signOut(); user = null; location.hash = '#/'; render(); } }, icon('logout', 18), 'Odhlásit'),
          ]))));
}

start().catch(e => {
  console.error(e);
  fill(view, h('div', { class: 'card' }, 'Appku se nepodařilo spustit: ' + e.message));
});
