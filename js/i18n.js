// Přepínání jazyka rozhraní (čeština / ruština).
//
// Kód aplikace píše texty česky. V ruském režimu se texty na obrazovce
// (text, placeholder, title, aria-label) i v dialozích confirm/alert/prompt
// přeloží podle slovníku v i18n-ru.js. Co ve slovníku chybí, zůstane česky
// a zapíše se do window.__i18nMissing, aby šlo slovník doplnit.
// Prvky s atributem data-i18n="off" (protokol pro zákazníka) se nepřekládají.

import { RU as DICT, RU_RULES as RULES, RU_PREFIXES as PREFIXES } from './i18n-ru.js';

export const LANGS = [['cs', 'Čeština'], ['ru', 'Русский']];

function detect() {
  const saved = localStorage.getItem('lang');
  if (saved === 'cs' || saved === 'ru') return saved;
  if (saved === 'uk') return 'ru'; // dřívější ukrajinština
  return /^(ru|uk|be)/i.test(navigator.language || '') ? 'ru' : 'cs';
}
export const LANG = detect();

export function setLang(lang) {
  localStorage.setItem('lang', lang);
  location.reload();
}

const CZ = /[áčďéěíňóřšťúůýžÁČĎÉĚÍŇÓŘŠŤÚŮÝŽ]/;
const missing = new Set();

function translateCore(core) {
  if (Object.hasOwn(DICT, core)) return DICT[core];
  for (const [re, fn] of RULES) {
    const m = core.match(re);
    if (m) return fn(m, translateCore);
  }
  for (const p of PREFIXES) {
    if (core.startsWith(p) && core.length > p.length) {
      const rest = core.slice(p.length);
      const restT = translateCore(rest.trim());
      return DICT[p.trim()] + (p.endsWith(' ') ? ' ' : '') + (restT ?? rest);
    }
  }
  return null;
}

/** Přeloží jeden text (zachová mezery na začátku a konci). */
export function tr(s) {
  if (LANG === 'cs' || typeof s !== 'string') return s;
  const core = s.trim();
  if (!core) return s;
  const r = translateCore(core);
  if (r == null) {
    if (CZ.test(core) && !/[\u0400-\u04FF]/.test(core)) missing.add(core);
    return s;
  }
  return s.slice(0, s.indexOf(core)) + r + s.slice(s.indexOf(core) + core.length);
}

const ATTRS = ['placeholder', 'title', 'aria-label'];
const off = el => !!el?.closest?.('[data-i18n="off"]');

function doText(t) {
  const p = t.parentElement;
  if (!p || off(p) || p.closest('textarea, script, style, .leaflet-control-attribution')) return;
  const v = t.nodeValue, n = tr(v);
  if (n !== v) t.nodeValue = n;
}
function doEl(el) {
  if (off(el)) return;
  for (const a of ATTRS) {
    if (!el.hasAttribute(a)) continue;
    const v = el.getAttribute(a), n = tr(v);
    if (n !== v) el.setAttribute(a, n);
  }
}
function walk(root) {
  if (root.nodeType === 3) return doText(root);
  if (root.nodeType !== 1) return;
  doEl(root);
  const w = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let n;
  while ((n = w.nextNode())) n.nodeType === 3 ? doText(n) : doEl(n);
}

/** Zapne překládání celé stránky (jen v ruském režimu). */
export function startI18n() {
  document.documentElement.lang = LANG;
  if (LANG === 'cs') return;
  window.__i18nMissing = missing;
  walk(document.body);
  new MutationObserver(ms => {
    for (const m of ms) {
      if (m.type === 'characterData') doText(m.target);
      else if (m.type === 'attributes') doEl(m.target);
      else m.addedNodes.forEach(walk);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });

  const title = document.querySelector('title');
  const fixTitle = () => {
    const parts = document.title.split(' · ');
    const n = parts.map(tr).join(' · ');
    if (n !== document.title) document.title = n;
  };
  new MutationObserver(fixTitle).observe(title, { childList: true, characterData: true, subtree: true });

  const c = window.confirm.bind(window), a = window.alert.bind(window), p = window.prompt.bind(window);
  window.confirm = m => c(tr(m));
  window.alert = m => a(tr(m));
  window.prompt = (m, d) => p(tr(m), d);
}
