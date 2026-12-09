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
- **Části**: Tier 1 = `Sales_Relevant_Tier__c = 'Tier 1'`, zbytek podle toho, jestli má trial telefon.
- **SLA Tier 1**: 12:00 druhého pracovního dne po přidělení (české svátky včetně Velikonoc).
- **Upozornění**: Nepřepnuto (hovor, ale pořád New Contact), Status bez hovoru, Bez aktivity v SF,
  Končí do 3 dnů, Leží 3+ pracovní dny, Po termínu SLA / SLA dnes.

## Lokální spuštění

Potřebuješ Node 24+.

```powershell
npm install
```

Do souboru `.env` (je v `.gitignore`, necommituje se) doplň vlastní Storage API token projektu 3071
s plným přístupem (Keboola → Settings → API Tokens). Ostatní hodnoty už tam jsou:

```
KBC_URL=https://connection.europe-west3.gcp.keboola.com
BRANCH_ID=395600
WORKSPACE_ID=9295512
KBC_TOKEN=<tvůj token>
PORT=3100
```

Pak ve dvou terminálech:

```powershell
npm run dev:api
```

```powershell
npm run dev
```

a otevři http://127.0.0.1:3000.

Bez tokenu jde vyzkoušet aspoň vzhled na smyšlených datech: `mkdir .cache; node scripts/fake-trials.mjs > .cache/fake-trials.json`
a v `.env` odkomentuj `TRIALS_FIXTURE=.cache/fake-trials.json`.

Kontrola typů a produkční build: `npm run typecheck`, `npm run build`.

## Nasazení do Keboola

Appka je postavená na šabloně Keboola python-js appek (React + Vite + Tailwind na klientu, Express na serveru),
`keboola-config/` obsahuje nginx a supervisord pro prod i dev režim. Do Keboola zatím nasazená není.
