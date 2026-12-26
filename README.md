# Servis – evidence vozidel

Jednoduchá webová appka pro autoservis: příjem aut, kontrola stavu, fotky, dokumenty, poloha zaparkovaného auta, práce a díly, protokol s podpisem zákazníka. Funguje na telefonu (přidaná na plochu jako appka) i na počítači. Provoz je zdarma.

## Co umí

- **Zakázky:** přehled aut v servisu podle stavu (přijato → diagnostika → čeká na schválení → čeká na díly → v opravě → hotovo → předáno), hledání podle SPZ, VIN a jména, upozornění na zakázky po termínu.
- **Příjem:** SPZ, VIN (s automatickým doplněním značky, modelu a roku), majitel a kontakt, tachometr, palivo, kde jsou klíče, věci ve voze, požadavek zákazníka, odhad ceny, termín. Když auto už v servisu bylo, appka ho najde a předvyplní.
- **Kontrola vozu:** zhruba 80 položek v 9 sekcích (motor, převodovka, podvozek, brzdy, pneu, elektro, karoserie, interiér, kapaliny). U každé položky jde nastavit OK / Pozor / Závada, připsat poznámku nebo naměřenou hodnotu (mm, %, V) a ke každé sekci přidat fotky.
- **Fotky:** podle kategorií. Před nahráním se automaticky zmenší, aby šetřily místo.
- **Dokumenty:** plné moci, technické průkazy, faktury a další. Jdou uložit k zakázce nebo trvale k vozidlu.
- **Poloha:** jedním tlačítkem uloží GPS pozici auta. K tomu popis místa, fotka a název AirTagu. Navigace k autu přes Apple nebo Google Mapy.
- **Práce a díly:** položky s cenou a stavem (objednáno, na skladě, …) a součty. Souhrn jde jedním tlačítkem poslat zákazníkovi (SMS, WhatsApp, e-mail).
- **Deník:** poznámky se časem, například „volal majitel, schválil opravu“.
- **Protokol:** zakázkový list s fotkami, závadami, cenou a podpisem zákazníka prstem (při převzetí i předání). Jde vytisknout nebo uložit jako PDF.
- **Historie vozidla:** všechny návštěvy daného auta.
- **Záloha:** export všech dat do souboru.

## Vyzkoušení bez nastavení (demo)

Dokud nevyplníš `js/config.js`, appka běží v **demo režimu** a data ukládá jen do prohlížeče. Spuštění lokálně:

```
npx serve .
```

a otevřít adresu, kterou to vypíše (např. http://localhost:3000).

## Nasazení zdarma (asi 15 minut)

### 1. Supabase (databáze, přihlášení a úložiště souborů)

1. Zaregistruj se na <https://supabase.com> (nejlépe účtem majitele servisu, aby data patřila jemu).
2. **New project**: zadej název, heslo k databázi (ulož si ho) a jako region zvol **Central EU (Frankfurt)**, data pak zůstanou v EU.
3. Vlevo **SQL Editor** → **New query** → vlož celý obsah souboru [`supabase/schema.sql`](supabase/schema.sql) → **Run**. Má skončit hláškou „Success“.
4. **Authentication → Sign In / Providers**: vypni **Allow new users to sign up**, aby se nemohl registrovat nikdo cizí.
5. **Authentication → Users → Add user → Create new user**: zadej e-mail a heslo, kterými se kamarád bude přihlašovat. Zaškrtni **Auto Confirm User**.
6. **Project Settings → API** (případně **API Keys**): zkopíruj **Project URL** a **anon / publishable key** a vlož je do souboru `js/config.js`:

   ```js
   export const SUPABASE_URL = 'https://xxxxxxxx.supabase.co';
   export const SUPABASE_ANON_KEY = 'eyJ…';   // nebo sb_publishable_…
   ```

   Tenhle klíč je veřejný a smí být v kódu. Data chrání přihlášení a pravidla v databázi. Klíč **service_role / secret** sem nikdy nedávej.

### 2. Hosting webu (Vercel)

1. Nahraj tuto složku do repozitáře na GitHubu (může být soukromý).
2. Na <https://vercel.com> se přihlas přes GitHub → **Add New → Project** → vyber repozitář.
3. Framework Preset: **Other**, nic dalšího se nenastavuje → **Deploy**.
4. Dostaneš adresu typu `https://servis-xyz.vercel.app`. Každá další změna nahraná do GitHubu se nasadí sama.

(Stejně dobře poslouží Cloudflare Pages nebo Netlify. Jde jen o statické soubory bez build kroku.)

### 3. Na iPhonu

1. Otevři adresu v **Safari**.
2. **Sdílet** (čtvereček se šipkou) → **Přidat na plochu**.
3. Spusť appku z plochy a přihlas se. Přihlášení vydrží.
4. Při prvním ukládání polohy povol přístup k poloze.

Na Androidu: Chrome → menu ⋮ → **Přidat na plochu / Nainstalovat aplikaci**.

## Limity bezplatného provozu

| | Zdarma |
|---|---|
| Databáze | 500 MB (pro textová data prakticky neomezeně) |
| Fotky a dokumenty | 1 GB. Zmenšená fotka má asi 250 kB, vejde se zhruba 3–4 tisíce fotek. Zaplnění ukazuje Nastavení. |
| Přenos dat | 5 GB měsíčně |

- Supabase **uspí projekt, když ho 7 dní nikdo nepoužije**. Data se neztratí. Projekt se probudí v dashboardu Supabase tlačítkem **Restore project**.
- Bezplatný plán nedělá automatické zálohy, které by šlo stáhnout. Občas proto použij **Nastavení → Stáhnout zálohu**.
- Až dojde místo na fotky, řešením je placený plán Supabase (25 USD měsíčně) nebo mazání starých předaných zakázek.

## AirTag

Apple neumožňuje číst polohu AirTagu z jiných aplikací. Appka proto ukládá vlastní GPS polohu z telefonu („auto stojí tady“), popis místa a fotku. U zakázky si pamatuje i název AirTagu, který je v autě, a ten se pak dohledá v aplikaci **Najít**.

## Úpravy

- Kontrolní seznam, stavy zakázky, typy dokumentů, kategorie fotek a výchozí text podmínek jsou v [`js/model.js`](js/model.js).
- Údaje servisu na protokolu (název, adresa, IČO, podmínky) se nastavují přímo v appce v **Nastavení**.

## Struktura

```
index.html               kostra stránky
css/app.css              vzhled (mobil, počítač, tmavý režim, tisk)
js/app.js                obrazovky a logika
js/model.js              číselníky a kontrolní seznam
js/ui.js                 pomocné funkce (formuláře, fotky, podpis, VIN)
js/api.js                výběr úložiště (Supabase / demo)
js/backend-supabase.js   práce s Supabase
js/backend-local.js      demo režim v prohlížeči
js/config.js             připojení k Supabase
supabase/schema.sql      databáze a zabezpečení
```
