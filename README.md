# Trial prospekt – Keboola data app

Přepis claude artifactu „Trial prospekt“ do Keboola data appky (projekt 3071 Shoptet Data Apps).
Zachovává jeho rozložení: tři části (S telefonem / K dohledání / Tier 1), přehled obchodníků,
seznam trialů s filtry a pohledy Seznam / Statistiky / Stav v SF. Je jen pro čtení.

Co z artifactu zatím chybí a proč, je v [docs/chybejici-data.md](docs/chybejici-data.md).

## Data

Jeden dotaz do Snowflake ([server/trials.ts](server/trials.ts)), jeden řádek na aktivní trial:

| Zdroj | K čemu |
| --- | --- |
| `in.c-dm-trials-data-apps.TRIAL_INFORMATION` | aktivní trialy, telefon/IČO v projektu, loginy, kategorie, FB/IG |
| `in.c-l0-salesforce-selection.project_c` | Sales tier, obchodník a datum přidělení, první kontakt, Sales outcome |
| `…lead`, `…opportunity`, `…user` | Lead Status, diskvalifikace, příležitost a MRR, jména |
| `…task_incl_deleted` | hovory, aktivity a otevřené úkoly (posledních 400 dní) |

Server drží výsledek 15 minut v paměti (data se v Keboole obnovují jednou denně) a tlačítkem
↻ v hlavičce se dá načíst znovu. Telefony, e-maily ani jména majitelů e-shopů appka nenačítá –
ukazuje jen, jestli telefon nebo IČO existuje.

Jak se počítají stavy a upozornění, je v [src/lib/model.ts](src/lib/model.ts):

- **Odbaveno v SF**: Lead Status už není nový (New Contact / Lead Received / Lead Served) nebo existuje příležitost.
- **Části**: Tier 1 = `Sales_Relevant_Tier__c = 'Tier 1'`, zbytek podle toho, jestli má trial telefon
  (v projektu, nebo na SF leadu – `Phone` / `MobilePhone`). IČO stejně (projekt, nebo `Lead.ICO__c`).
- **Obchodník**: Sales Owner na SF projektu; když chybí, vlastník SF leadu („tvůj lead“) a za datum přidělení
  se bere založení leadu.
- **SLA Tier 1**: 12:00 druhého pracovního dne po přidělení (české svátky včetně Velikonoc).
- **Upozornění**: Nepřepnuto (hovor, ale pořád New Contact), Status bez hovoru, Bez aktivity v SF,
  Končí do 3 dnů, Leží 3+ pracovní dny, Po termínu SLA / SLA dnes.

## Lokální spuštění

Potřebuješ Node 24+.

```powershell
npm install
```

Data lze do appky dostat dvěma způsoby:

- **Export přes kbagent (bez tokenu v `.env`)** – stáhne skutečná data do `.cache/trials.json`
  (gitignored) přes tvé přihlášení v kbagentu (`kbagent auth login`, projekt 3071 jako alias `data-apps`):

  ```powershell
  node scripts/export-trials.mjs
  ```

  a v `.env` nastav `TRIALS_FIXTURE=.cache/trials.json`. Data jsou k okamžiku exportu.
- **Živě přes Query Service** – do `.env` doplň vlastní Storage API token projektu 3071 (`KBC_TOKEN`)
  a `TRIALS_FIXTURE` zakomentuj. Ostatní hodnoty (`KBC_URL`, `BRANCH_ID`, `WORKSPACE_ID`, `PORT=3100`) už tam jsou.

Pak ve dvou terminálech:

```powershell
npm run dev:api
```

```powershell
npm run dev
```

a otevři http://127.0.0.1:3000.

Úplně bez Kebooly jde vyzkoušet vzhled na smyšlených datech: `mkdir .cache; node scripts/fake-trials.mjs > .cache/fake-trials.json`
a `TRIALS_FIXTURE=.cache/fake-trials.json`.

Kontrola typů a produkční build: `npm run typecheck`, `npm run build`.

## Nasazení do Keboola

Appka je postavená na šabloně Keboola python-js appek (React + Vite + Tailwind na klientu, Express na serveru),
`keboola-config/` obsahuje nginx a supervisord pro prod i dev režim.

Nasazená je v projektu 3071 jako data app **Trial prospekt**
([konfigurace](https://connection.europe-west3.gcp.keboola.com/admin/projects/3071/data-apps/01m9fvwn7bh6nxqd25x5p1zmkx),
https://trial-prospekt-74029343.hub.europe-west3.gcp.keboola.com). Přihlašuje se heslem, které je u konfigurace (Open Data App).
Má přístup ke Storage, takže může číst všechny tabulky projektu.
Kód běží z Keboola git repa appky (`keboola/app-74029343`, větev `main`), ne z tohoto repa:
nová verze se nasadí pushem této větve do `main` toho repa a redeployem (`deploy_data_app`).

Appka čte i výstup dohledání kontaktu `out.c-trial-prospecting.trial_lookup` (viz [docs/dohledani-design.md](docs/dohledani-design.md)):
telefon nalezený na veřejné stránce nebo na starším projektu se stejným e-mailem se počítá jako telefon,
karta ukazuje dohledanou firmu, jistotu, volat/emailing a odkaz na stránku s telefonem (číslo samotné ne).
