// Drobné pomocné funkce pro práci s DOM, formuláři, obrázky a formátováním.

export function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) el.style.setProperty(p.startsWith('--') ? p : p.replace(/[A-Z]/g, m => '-' + m.toLowerCase()), x);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'value') value = v;
    else if (k === 'checked' || k === 'hidden' || k === 'disabled' || k === 'open' || k === 'multiple' || k === 'required') el[k] = !!v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  if (value !== undefined) el.value = value;
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

// ---------- formuláře ----------

export function field(label, input, opts = {}) {
  return h('label', { class: 'field' + (opts.full ? ' full' : '') },
    h('span', { class: 'field-label' }, label),
    input,
    opts.hint ? h('small', { class: 'hint' }, opts.hint) : null);
}

export function inp(name, value, attrs = {}) {
  return h('input', { name, value: value ?? '', ...attrs });
}

export function txt(name, value, attrs = {}) {
  return h('textarea', { name, rows: 3, ...attrs, value: value ?? '' });
}

export function sel(name, value, options, attrs = {}) {
  return h('select', { name, ...attrs, value: value ?? '' },
    options.map(([k, l]) => h('option', { value: k }, l)));
}

/** Segmentový přepínač (např. stav paliva). Hodnotu drží ve skrytém inputu `name`. */
export function segmented(name, value, options) {
  const hidden = h('input', { type: 'hidden', name, value: value ?? '' });
  const wrap = h('div', { class: 'segmented' });
  const buttons = options.map(([k, l]) => h('button', {
    type: 'button',
    class: k === value ? 'on' : '',
    onclick: () => {
      hidden.value = hidden.value === k ? '' : k;
      buttons.forEach((b, i) => b.classList.toggle('on', options[i][0] === hidden.value));
      hidden.dispatchEvent(new Event('change', { bubbles: true }));
    },
  }, l));
  wrap.append(hidden, ...buttons);
  return wrap;
}

/** Načte hodnoty všech prvků s atributem name (a skupin checkboxů data-group). */
export function readForm(root) {
  const o = {};
  root.querySelectorAll('[data-group]').forEach(el => { o[el.dataset.group] = []; });
  root.querySelectorAll('[name], [data-group]').forEach(el => {
    if (el.dataset.group) { if (el.checked) o[el.dataset.group].push(el.value); return; }
    const n = el.name;
    if (el.type === 'checkbox') o[n] = el.checked;
    else if (el.type === 'number') o[n] = el.value === '' ? null : Number(el.value);
    else if (el.type === 'datetime-local') o[n] = el.value ? new Date(el.value).toISOString() : null;
    else o[n] = el.value.trim() === '' ? null : el.value.trim();
  });
  return o;
}

// ---------- notifikace / stav ukládání ----------

let toastTimer;
export function toast(msg, type = 'info') {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'show ' + type;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = ''; }, type === 'error' ? 6000 : 2500);
}

let saveTimer;
export function saveState(state, text) {
  const el = document.getElementById('savestate');
  if (!el) return;
  clearTimeout(saveTimer);
  el.dataset.state = state;
  el.textContent = text ?? (state === 'saving' ? 'Ukládám…' : state === 'saved' ? '✓ Uloženo' : state === 'error' ? '⚠ Neuloženo' : '');
  if (state === 'saved') saveTimer = setTimeout(() => { el.textContent = ''; el.dataset.state = ''; }, 2000);
}

export function debounce(fn, ms) {
  let t;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  return d;
}

// ---------- formátování ----------

const dateFmt = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const moneyFmt = new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK', maximumFractionDigits: 2 });
const numFmt = new Intl.NumberFormat('cs-CZ');

export const fmtDate = d => d ? dateFmt.format(new Date(d.length === 10 ? d + 'T12:00' : d)) : '';
export const fmtDateTime = d => d ? dateTimeFmt.format(new Date(d)) : '';
export const fmtMoney = n => n == null || n === '' ? '' : moneyFmt.format(Number(n));
export const fmtNum = n => n == null || n === '' ? '' : numFmt.format(Number(n));
export const fmtSize = b => b == null ? '' : b < 1024 * 1024 ? Math.max(1, Math.round(b / 1024)) + ' kB' : (b / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB';

export function toLocalInput(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export const normPlate = s => (s || '').toUpperCase().replace(/[\s-]/g, '');
export const norm = s => (s || '').toString().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

// ---------- obrázky ----------

/** Zmenší fotku před nahráním (šetří místo v úložišti). Když se nepovede, vrátí null. */
export async function compressImage(file, maxSize = 1600, quality = 0.75) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = rej;
      i.src = url;
    });
    const w = img.naturalWidth, hh = img.naturalHeight;
    const scale = Math.min(1, maxSize / Math.max(w, hh));
    const c = document.createElement('canvas');
    c.width = Math.round(w * scale);
    c.height = Math.round(hh * scale);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise(res => c.toBlob(res, 'image/jpeg', quality));
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---------- podpis ----------

/** Otevře okno pro podpis prstem. Vrací Promise<Blob|null>. */
export function signatureDialog(title) {
  return new Promise(resolve => {
    const canvas = h('canvas', { class: 'sigpad' });
    let drawing = false, dirty = false, ctx;
    const close = (val) => { overlay.remove(); resolve(val); };
    const overlay = h('div', { class: 'overlay sig-overlay' },
      h('div', { class: 'sig-box' },
        h('h3', {}, title),
        h('p', { class: 'muted' }, 'Podepište se prstem nebo myší do rámečku.'),
        canvas,
        h('div', { class: 'row end' },
          h('button', { type: 'button', class: 'btn', onclick: () => close(null) }, 'Zrušit'),
          h('button', { type: 'button', class: 'btn', onclick: () => { ctx.clearRect(0, 0, canvas.width, canvas.height); dirty = false; } }, 'Smazat'),
          h('button', {
            type: 'button', class: 'btn primary', onclick: () => {
              if (!dirty) { toast('Nejdřív se podepište', 'error'); return; }
              canvas.toBlob(b => close(b), 'image/png');
            },
          }, 'Uložit podpis'))));
    document.body.append(overlay);
    const ratio = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    canvas.width = rect.width * ratio;
    canvas.height = rect.height * ratio;
    ctx = canvas.getContext('2d');
    ctx.scale(ratio, ratio);
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#111';
    const pos = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    canvas.addEventListener('pointerdown', e => {
      drawing = true; dirty = true; canvas.setPointerCapture(e.pointerId);
      const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 0.1, y + 0.1); ctx.stroke();
    });
    canvas.addEventListener('pointermove', e => {
      if (!drawing) return;
      const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke();
    });
    const stop = () => { drawing = false; };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
  });
}

// ---------- VIN ----------

const FUEL_MAP = { gasoline: 'benzin', diesel: 'nafta', electric: 'elektro', 'compressed natural gas (cng)': 'cng', 'liquefied petroleum gas (propane or lpg)': 'lpg' };

/** Dekóduje VIN přes bezplatnou službu NHTSA vPIC. U evropských aut nemusí vrátit vše. */
export async function decodeVin(vin) {
  vin = (vin || '').toUpperCase().replace(/\s/g, '');
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)) throw new Error('VIN musí mít 17 znaků (bez písmen I, O, Q).');
  const r = await fetch(`https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValues/${vin}?format=json`);
  if (!r.ok) throw new Error('Služba pro dekódování VIN neodpovídá.');
  const d = (await r.json()).Results?.[0] || {};
  const title = s => s ? s.toLowerCase().replace(/(^|[\s-])\p{L}/gu, m => m.toUpperCase()) : null;
  const engine = [
    d.DisplacementL ? Number(d.DisplacementL).toFixed(1).replace('.', ',') + ' l' : null,
    d.EngineKW ? Math.round(Number(d.EngineKW)) + ' kW' : null,
  ].filter(Boolean).join(' ');
  return {
    make: title(d.Make),
    model: d.Model || null,
    year: d.ModelYear ? Number(d.ModelYear) : null,
    engine: engine || null,
    fuel: FUEL_MAP[(d.FuelTypePrimary || '').toLowerCase()] || null,
  };
}

// ---------- kontakty ----------

export function waLink(phone) {
  let d = (phone || '').replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  else if (d.length === 9) d = '420' + d;
  return `https://wa.me/${d}`;
}

export function download(filename, text, mime = 'application/json') {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: mime })), download: filename });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

export function extFor(mime, name) {
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/png') return 'png';
  if (mime === 'application/pdf') return 'pdf';
  const m = /\.([a-z0-9]{1,5})$/i.exec(name || '');
  return m ? m[1].toLowerCase() : 'bin';
}

/** Česká množná čísla: plural(3, "závada", "závady", "závad") */
export const plural = (n, one, few, many) => `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`;

// ---------- ikony (styl Lucide) ----------
const ICONS = {
  "car": "<path d=\"M5 17H3v-5l2-5h14l2 5v5h-2\"/><circle cx=\"7.5\" cy=\"17\" r=\"2\"/><circle cx=\"16.5\" cy=\"17\" r=\"2\"/><path d=\"M9.5 17h5M3 12h18\"/>",
  "plus": "<path d=\"M12 5v14M5 12h14\"/>",
  "map": "<path d=\"M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z\"/><path d=\"M9 4v14M15 6v14\"/>",
  "settings": "<circle cx=\"12\" cy=\"12\" r=\"3\"/><path d=\"M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z\"/>",
  "search": "<circle cx=\"11\" cy=\"11\" r=\"7\"/><path d=\"m20 20-3.5-3.5\"/>",
  "back": "<path d=\"m15 18-6-6 6-6\"/>",
  "right": "<path d=\"m9 18 6-6-6-6\"/>",
  "down": "<path d=\"m6 9 6 6 6-6\"/>",
  "phone": "<path d=\"M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z\"/>",
  "message": "<path d=\"M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z\"/>",
  "camera": "<path d=\"M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z\"/><circle cx=\"12\" cy=\"13\" r=\"3\"/>",
  "wrench": "<path d=\"M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.8-3.8a6 6 0 0 1-7.9 7.9l-6.9 6.9a2.1 2.1 0 0 1-3-3l6.9-6.9a6 6 0 0 1 7.9-7.9z\"/>",
  "file": "<path d=\"M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z\"/><path d=\"M14 2v6h6\"/>",
  "pin": "<path d=\"M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0z\"/><circle cx=\"12\" cy=\"10\" r=\"3\"/>",
  "clipboard": "<rect x=\"8\" y=\"2\" width=\"8\" height=\"4\" rx=\"1\"/><path d=\"M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2\"/>",
  "pen": "<path d=\"M12 20h9\"/><path d=\"M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z\"/>",
  "trash": "<path d=\"M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6\"/>",
  "key": "<circle cx=\"7.5\" cy=\"15.5\" r=\"5.5\"/><path d=\"m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3\"/>",
  "receipt": "<path d=\"M4 2v20l3-2 3 2 3-2 3 2 3-2V2l-3 2-3-2-3 2-3-2-3 2z\"/><path d=\"M8 8h8M8 12h8M8 16h5\"/>",
  "nav": "<path d=\"m3 11 19-9-9 19-2-8z\"/>",
  "printer": "<path d=\"M6 9V2h12v7\"/><path d=\"M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2\"/><rect x=\"6\" y=\"14\" width=\"12\" height=\"8\"/>",
  "share": "<path d=\"M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8\"/><path d=\"m16 6-4-4-4 4M12 2v13\"/>",
  "logout": "<path d=\"M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4\"/><path d=\"m16 17 5-5-5-5M21 12H9\"/>",
  "history": "<path d=\"M3 12a9 9 0 1 0 3-6.7L3 8\"/><path d=\"M3 3v5h5\"/><path d=\"M12 7v5l4 2\"/>",
  "check": "<path d=\"M20 6 9 17l-5-5\"/>",
  "x": "<path d=\"M18 6 6 18M6 6l12 12\"/>",
  "note": "<path d=\"M4 4h16v12l-4 4H4z\"/><path d=\"M16 20v-4h4\"/>",
  "locate": "<circle cx=\"12\" cy=\"12\" r=\"7\"/><circle cx=\"12\" cy=\"12\" r=\"2.5\"/><path d=\"M12 2v3M12 19v3M2 12h3M19 12h3\"/>",
  "download": "<path d=\"M4 17v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3\"/><path d=\"m7 11 5 5 5-5M12 4v12\"/>",
  "clock": "<circle cx=\"12\" cy=\"12\" r=\"9\"/><path d=\"M12 7v5l3 2\"/>",
  "alert": "<path d=\"M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z\"/><path d=\"M12 9v4M12 17h.01\"/>"
};
export function icon(name, size = 20) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('ic');
  svg.innerHTML = ICONS[name] || '';
  return svg;
}
