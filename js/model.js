// Číselníky a kontrolní seznam. Úpravou tohoto souboru se dá appka přizpůsobit servisu.

export const STATUSES = [
  { k: 'prijato', l: 'Přijato', c: '#2563eb' },
  { k: 'v_oprave', l: 'V opravě', c: '#0d9488' },
  { k: 'ceka', l: 'Čeká na díly / zákazníka', short: 'Čeká', c: '#d97706' },
  { k: 'hotovo', l: 'Hotovo – k vyzvednutí', short: 'Hotovo', c: '#16a34a' },
  { k: 'predano', l: 'Předáno', c: '#64748b' },
];
// starší názvy stavů z první verze
const STATUS_ALIAS = { diagnostika: 'v_oprave', ceka_dily: 'ceka', ceka_schvaleni: 'ceka' };
export const normStatus = k => STATUS_ALIAS[k] || k || 'prijato';
export const statusInfo = k => STATUSES.find(s => s.k === normStatus(k)) || STATUSES[0];

export const FUELS = [
  ['', '—'], ['benzin', 'Benzín'], ['nafta', 'Nafta'], ['hybrid', 'Hybrid'], ['plugin', 'Plug-in hybrid'],
  ['elektro', 'Elektro'], ['lpg', 'LPG'], ['cng', 'CNG'],
];

export const FUEL_LEVELS = [['0', 'Rez.'], ['1/4', '¼'], ['1/2', '½'], ['3/4', '¾'], ['1', 'Plná']];

export const ACCESSORIES = [
  ['servisni_knizka', 'Servisní knížka'], ['orv', 'Technický průkaz'], ['rezerva', 'Rezerva / lepicí sada'],
  ['klic_kola', 'Klíč na kola / pojistné šrouby'], ['zvedak', 'Zvedák'], ['lekarnicka', 'Lékárnička'],
  ['trojuhelnik', 'Výstražný trojúhelník'], ['vesta', 'Reflexní vesta'], ['nabijeci_kabel', 'Nabíjecí kabel'],
  ['detska_sedacka', 'Dětská sedačka'], ['druhy_klic', 'Druhý klíč'], ['parkovaci_karta', 'Parkovací karta / dálniční známka'],
];

// Stavy položek kontroly. Nevyplněno = nekontrolováno.
export const STATES = [
  { k: 'ok', l: 'OK' },
  { k: 'pozor', l: 'Pozor' },
  { k: 'zavada', l: 'Závada' },
];
export const STATE_LABEL = { ok: 'OK', pozor: 'Brzy řešit', zavada: 'Závada' };

// Položka: [klíč, popis, jednotka?] – jednotka 'text' = volné textové pole.
export const CHECKLIST = [
  { key: 'motor', title: 'Motor', items: [
    ['olej_hladina', 'Hladina a stav oleje'],
    ['olej_unik', 'Úniky oleje'],
    ['chladici', 'Chladicí kapalina (hladina, úniky)'],
    ['nemrz', 'Bod tuhnutí chladicí kapaliny', '°C'],
    ['rozvody', 'Rozvodový řemen / řetěz'],
    ['remen_prisl', 'Řemen příslušenství, napínák'],
    ['chod', 'Chod motoru (volnoběh, zvuky)'],
    ['startovani', 'Startování'],
    ['zapalovani', 'Svíčky / žhavení'],
    ['vzduch_filtr', 'Vzduchový filtr'],
    ['palivo', 'Palivová soustava (úniky, filtr)'],
    ['turbo', 'Turbo / sání'],
    ['vyfuk', 'Výfuk, katalyzátor, DPF'],
    ['ulozeni_motoru', 'Uložení motoru (silentbloky)'],
  ] },
  { key: 'prevodovka', title: 'Převodovka a spojka', items: [
    ['razeni', 'Řazení'],
    ['spojka', 'Spojka (záběr, prokluz)'],
    ['setrvacnik', 'Dvouhmotový setrvačník'],
    ['prev_olej', 'Olej / úniky z převodovky'],
    ['poloosy', 'Poloosy a manžety'],
    ['kardan', 'Kloubový hřídel / rozvodovka (4x4)'],
  ] },
  { key: 'podvozek', title: 'Podvozek a řízení', items: [
    ['tlumice_p', 'Tlumiče přední'],
    ['tlumice_z', 'Tlumiče zadní'],
    ['pruziny', 'Pružiny'],
    ['ramena', 'Ramena a silentbloky'],
    ['cepy', 'Kulové čepy'],
    ['stabilizator', 'Stabilizátor, tyčky'],
    ['tyce_rizeni', 'Tyče a čepy řízení'],
    ['hreben', 'Hřeben / posilovač řízení'],
    ['loziska', 'Ložiska kol'],
    ['geometrie', 'Geometrie (tahání do strany)'],
    ['koroze_podvozek', 'Koroze podvozku, prahy'],
  ] },
  { key: 'brzdy', title: 'Brzdy', items: [
    ['desticky_p', 'Destičky přední', 'mm'],
    ['desticky_z', 'Destičky / čelisti zadní', 'mm'],
    ['kotouce_p', 'Kotouče přední'],
    ['kotouce_z', 'Kotouče / bubny zadní'],
    ['brzd_kapalina', 'Brzdová kapalina (obsah vody)', '%'],
    ['hadicky', 'Brzdové hadičky a trubky'],
    ['rucni', 'Ruční / parkovací brzda'],
    ['abs', 'ABS / ESP'],
  ] },
  { key: 'kola', title: 'Pneumatiky a kola', items: [
    ['pneu_lp', 'Pneu levá přední – dezén', 'mm'],
    ['pneu_pp', 'Pneu pravá přední – dezén', 'mm'],
    ['pneu_lz', 'Pneu levá zadní – dezén', 'mm'],
    ['pneu_pz', 'Pneu pravá zadní – dezén', 'mm'],
    ['pneu_typ', 'Rozměr, typ (letní/zimní), DOT', 'text'],
    ['tlak', 'Tlak v pneu / TPMS'],
    ['disky', 'Disky kol'],
    ['rezerva_stav', 'Rezerva / lepicí sada'],
  ] },
  { key: 'elektro', title: 'Elektro a diagnostika', items: [
    ['baterie', 'Baterie', 'V'],
    ['dobijeni', 'Dobíjení (alternátor)', 'V'],
    ['kontrolky', 'Kontrolky na palubní desce'],
    ['chyby', 'Chybové kódy (diagnostika)', 'text'],
    ['svetla_p', 'Světla přední'],
    ['svetla_z', 'Světla zadní, brzdová, směrovky'],
    ['stirace', 'Stěrače a ostřikovače'],
    ['klima', 'Klimatizace / topení'],
    ['okna', 'Okna, zrcátka, centrální zamykání'],
    ['multimedia', 'Rádio / navigace / multimédia'],
    ['houkacka', 'Houkačka'],
  ] },
  { key: 'karoserie', title: 'Karoserie', items: [
    ['lak', 'Lak (škrábance, odřeniny)'],
    ['promackliny', 'Promáčkliny'],
    ['koroze', 'Koroze karoserie'],
    ['celni_sklo', 'Čelní sklo'],
    ['skla', 'Ostatní skla'],
    ['zrcatka', 'Zrcátka'],
    ['narazniky', 'Nárazníky'],
    ['dvere', 'Dveře, kapota, víko kufru'],
    ['tesneni', 'Těsnění'],
  ] },
  { key: 'interier', title: 'Interiér a kosmetika', items: [
    ['sedadla', 'Sedadla a čalounění'],
    ['palubka', 'Palubní deska'],
    ['volant', 'Volant, řadicí páka'],
    ['pasy', 'Bezpečnostní pásy'],
    ['airbagy', 'Airbagy (kontrolka)'],
    ['koberce', 'Koberce, kufr'],
    ['cistota', 'Čistota vozu'],
    ['zapach', 'Zápach / vlhkost'],
  ] },
  { key: 'kapaliny', title: 'Kapaliny a filtry', items: [
    ['ostrikovac', 'Kapalina do ostřikovačů'],
    ['posilovac', 'Kapalina posilovače'],
    ['kabinovy', 'Kabinový (pylový) filtr'],
    ['adblue', 'AdBlue'],
  ] },
];

export const PHOTO_CATS = [
  ['prijem', 'Při příjmu'],
  ['poskozeni', 'Poškození'],
  ...CHECKLIST.map(s => [s.key, s.title]),
  ['dily', 'Díly'],
  ['parkovani', 'Parkování'],
  ['ostatni', 'Ostatní'],
];
export const photoCatLabel = k => (PHOTO_CATS.find(c => c[0] === k) || [k, k])[1];

export const DOC_TYPES = [
  ['plna_moc', 'Plná moc'],
  ['orv', 'Technický průkaz (ORV)'],
  ['objednavka', 'Objednávka / souhlas zákazníka'],
  ['nabidka', 'Cenová nabídka'],
  ['faktura', 'Faktura / účtenka'],
  ['stk', 'STK / emise'],
  ['pojistka', 'Pojištění / škodní událost'],
  ['jine', 'Jiné'],
];
export const docTypeLabel = k => (DOC_TYPES.find(c => c[0] === k) || [k, 'Dokument'])[1];

export const WORK_STATUSES = [['planovano', 'Plánováno'], ['hotovo', 'Hotovo']];
export const PART_STATUSES = [['objednat', 'Objednat'], ['objednano', 'Objednáno'], ['skladem', 'Na skladě'], ['namontovano', 'Namontováno']];

export const DEFAULT_SETTINGS = {
  service_name: 'Autoservis',
  address: '',
  ico: '',
  phone: '',
  email: '',
  terms: 'Zákazník svým podpisem potvrzuje předání vozidla do servisu ve stavu popsaném v tomto protokolu a souhlasí s provedením uvedených prací. Práce nad rámec odsouhlaseného odhadu budou provedeny až po předchozím souhlasu zákazníka. Servis neodpovídá za cennosti ponechané ve voze, které nejsou uvedeny v protokolu.',
  gdpr: 'Osobní údaje zákazníka (jméno, kontaktní údaje, údaje o vozidle) zpracovává servis za účelem provedení zakázky a vedení servisní evidence, a to po dobu nezbytnou podle právních předpisů.',
};

const RANK = { ok: 1, pozor: 2, zavada: 3 };
const worse = (a, b) => (RANK[a] || 0) >= (RANK[b] || 0) ? a : b;

/** Celkový stav části vozu: ruční volba části a nejhorší z podrobných položek. */
export function sectionState(data = {}, sec) {
  let st = data._sec?.[sec.key] || null;
  for (const [k] of sec.items) if (data[k]?.s) st = worse(st, data[k].s);
  return st;
}

/** Seznam věcí, které nejsou v pořádku (části i podrobné položky). */
export function inspectionIssues(data = {}) {
  const out = [];
  for (const sec of CHECKLIST) {
    const manual = data._sec?.[sec.key];
    if (manual === 'zavada' || manual === 'pozor') {
      out.push({ section: sec.title, label: sec.title, state: manual, note: data._notes?.[sec.key] });
    }
    for (const [k, l, unit] of sec.items) {
      const e = data[k];
      if (e && (e.s === 'zavada' || e.s === 'pozor')) {
        out.push({ section: sec.title, label: l, state: e.s, note: e.n, value: e.v, unit });
      }
    }
  }
  return out.sort((a, b) => (a.state === 'zavada' ? 0 : 1) - (b.state === 'zavada' ? 0 : 1));
}
