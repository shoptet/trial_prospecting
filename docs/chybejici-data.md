# Co z artifactu v data appce zatím chybí

Artifact bral data ze dvou míst: z vlastní databáze, kterou plnily rutiny (`bdr-distribuce-trialu`,
`bdr-trials-denni-v2`, `stav_sf.py`, SLA rutina), a živě ze Salesforce. V Keboole je jen to, co jde
z denního extraktu Salesforce a z vrstvy `TRIAL_INFORMATION`. Všechno níže je proto z appky zatím vynechané.

## Potřebuje transformaci nebo nový zdroj

| # | Co | V artifactu | Co je potřeba |
| --- | --- | --- | --- |
| 1 | **Rozdělování trialů obchodníkům** (kdo co dostal, kdy, přesuny, pool) | rutina `bdr-distribuce-trialu` v 9:00 | V SF to není: `Sales_Owner__c` a `Sales_Owner_Assigned_Date__c` se vyplní, až na lead obchodník sáhne (u trialů s obchodníkem je 99 % už mimo New Contact). Appka je ukazuje jako filtr „S obchodníkem v SF“, ale nenahrazují rozdělení. Potřeba transformace, která rozdělení vytvoří (nebo převezme z rutiny) jako tabulku přidělení s historií – bez ní nejde poctivě počítat „Leží 3+ dny“, „Bez aktivity“ ani SLA od přidělení. |
| 2 | **Zařazení do částí** S telefonem / K dohledání / Tier 1 | rutiny | Teď: Tier 1 podle SF tieru, zbytek podle `HAS_PHONE_FLG`. Přesná pravidla rutin (vyřazení, odkazy mezi částmi) patří do stejné transformace jako bod 1. |
| 3 | **Dohledání kontaktu na webu**: firma, zdroj telefonu, kde byl nalezen, podklady, obor, co prodává, migrace z jiné platformy, existující web, popis „V testu“, logo/produkty/lišta/customizace | rutina `bdr-trials-denni-v2` v 8:00 | Obohacení mimo Keboolu. Buď ho rutina bude zapisovat do tabulky v Keboole, nebo nový obohacovací krok. Logo a názvy kategorií podle Asana tasku v datech nejsou vůbec. |
| 4 | **Statistiky běhů rutin** (trychtýř: kolik trialů prošlo, kolik vyřazeno a proč) | kolekce `*_runs` | Vznikne s body 1–3, pokud transformace bude logovat své běhy. |
| 5 | **Výsledky – schůzky** | kolekce `*_vysledky` (Event) | Tabulka `Event` ze Salesforce v Keboole není. Přidat do extraktoru. |
| 6 | **Top priorita / předání Tier 1** (zkrácené SLA na 1. pracovní den, důvod `sla` / `mimo`) | `tier1_sla` 4× denně | Zdroj pro „top“ neznám; potřebuje definici a transformaci. Základní SLA (12:00 druhého pracovního dne) appka počítá sama. |
| 7 | **Čerstvost stavu v SF** | `stav_sf.py` 3× denně + živé SOQL | Extrakt SF se teď obnovuje jednou denně (kolem 1:00), appka tedy ukazuje stav ze včerejška. Pro kontrolu během dne je potřeba častější (inkrementální) extrakci `lead`, `opportunity`, `task`, `project_c`. |
| 8 | **Chybějící sloupce SF** | živé SOQL | Do výběru extraktoru přidat `Lead.Attempting_Contact_Date__c`, `Lead.Contact_Made_Date__c`, `Lead.Disqualified_Reason_Detail__c` a `Opportunity.LastStageChangeDate`. |

## Potřebuje rozhodnutí: zápis z appky

Artifact uměl zapisovat a appka je zatím jen pro čtení:

- **stav položky** v platformě (čeká, rozpracováno, odbaveno telefonem / mailem, neodpovídající, duplicita, nerelevantní, nejde) a kdo ho kdy změnil
- **poznámky** k trialu
- **týdenní deník změn**
- **ověření** (`overeni`)

Možnosti:

1. Zapisovat do Keboola tabulek. Appka dostane zapisovatelné výstupní tabulky (`direct-grant`), například
   `out.c-trial-prospecting.item_state`, `notes` a `events`. Uživatele zná z přihlášení přes Okta.
2. Stav v platformě zrušit a za pravdu brát jen Salesforce. Appka už teď ukazuje stav podle SF.
   Poznámky by se psaly přímo do SF.

Doporučuji druhou možnost: stejná informace se pak nevede na dvou místech.
