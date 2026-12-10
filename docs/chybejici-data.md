# Co z artifactu v data appce zatím chybí

Artifact bral data ze dvou míst: z vlastní databáze, kterou plnily rutiny (`bdr-distribuce-trialu`,
`bdr-trials-denni-v2`, `stav_sf.py`, SLA rutina), a živě ze Salesforce. V Keboole je jen to, co jde
z denního extraktu Salesforce a z vrstvy `TRIAL_INFORMATION`. Všechno níže je proto z appky zatím vynechané.

## Potřebuje transformaci nebo nový zdroj

Seřazeno podle priority. Bod 1 je nutný: bez něj appka u většiny trialů nemá kontakt, a tedy co volat.

| # | Co | V artifactu | Co je potřeba |
| --- | --- | --- | --- |
| 1 | **Dohledání kontaktu na webu** (nutné, rozpracováno – viz [dohledani-design.md](dohledani-design.md)): firma, IČO, telefon a kde byl nalezen, podklady, obor, co prodává, migrace z jiné platformy, existující web, popis „V testu“ | rutina `bdr-trials-denni-v2` v 8:00 | Obohacovací krok nad trialy bez kontaktu, který výsledek zapíše do tabulky v Keboole (např. `out.c-trial-prospecting.enrichment`, klíč `project_id`). Před hledáním na webu zkontrolovat, co už je v SF (lead, account, contact – viz tabulky níže), a po něm rejstříky (IČO → firma, telefon). Logo a názvy kategorií podle Asana tasku v datech nejsou vůbec. |
| 2 | **Rozdělování trialů obchodníkům** (kdo co dostal, kdy, přesuny, pool) | rutina `bdr-distribuce-trialu` v 9:00 | V SF to není: `Sales_Owner__c` a `Sales_Owner_Assigned_Date__c` se vyplní, až na lead obchodník sáhne (u trialů s obchodníkem je 99 % už mimo New Contact). Appka teď bere Sales Ownera, jinak vlastníka leadu, a jako datum přidělení založení leadu. Potřeba transformace, která rozdělení vytvoří (nebo převezme z rutiny) jako tabulku přidělení s historií – bez ní nejde poctivě počítat „Leží 3+ dny“, „Bez aktivity“ ani SLA od přidělení. |
| 3 | **Zařazení do částí** S telefonem / K dohledání / Tier 1 | rutiny | Teď: Tier 1 podle SF tieru, zbytek podle telefonu v projektu nebo na leadu. Přesná pravidla rutin (vyřazení, odkazy mezi částmi, výběr trialů na den) patří do stejné transformace jako bod 2 a využijí výstup bodu 1. |
| 4 | **Statistiky běhů rutin** (trychtýř: kolik trialů prošlo, kolik vyřazeno a proč) | kolekce `*_runs` | Vznikne s body 1–3, pokud transformace bude logovat své běhy. |
| 5 | **Výsledky – schůzky** | kolekce `*_vysledky` (Event) | Tabulka `Event` ze Salesforce v Keboole není (viz níže). |
| 6 | **Top priorita / předání Tier 1** (zkrácené SLA na 1. pracovní den, důvod `sla` / `mimo`) | `tier1_sla` 4× denně | Zdroj pro „top“ neznám; potřebuje definici a transformaci. Základní SLA (12:00 druhého pracovního dne) appka počítá sama. |
| 7 | **Čerstvost stavu v SF** | `stav_sf.py` 3× denně + živé SOQL | Extrakt SF se teď obnovuje jednou denně (kolem 1:00), appka tedy ukazuje stav ze včerejška. Pro kontrolu během dne je potřeba častější (inkrementální) extrakci `lead`, `opportunity`, `task`, `project_c`. |
| 8 | **Chybějící sloupce SF** | živé SOQL | Do výběru extraktoru přidat `Lead.Attempting_Contact_Date__c`, `Lead.Contact_Made_Date__c`, `Lead.Disqualified_Reason_Detail__c` a `Opportunity.LastStageChangeDate`. |

## Tabulky ze Salesforce, které je potřeba přidat

Ve sdíleném bucketu `in.c-l0-salesforce-selection` (projekt 2010, nalinkovaný do 3071) jsou teď:
`account`, `lead`, `opportunity`, `OpportunityFieldHistory`, `project_c`, `recordtype`, `task_incl_deleted`,
`user`, `invoice__c`, `Sales_Plan__c`.

| Tabulka | Na co | Pro bod |
| --- | --- | --- |
| `Contact` (`Phone`, `MobilePhone`, `Email`, `AccountId`) | Telefon na kontaktu existujícího zákazníka nebo převedeného leadu. Bez ní dohledání nepozná, že kontakt už v SF je, a hledá zbytečně na webu. | 1 |
| `Event` (`WhoId`, `WhatId`, `OwnerId`, `ActivityDate`, `Subject`, `Type`, `IsDeleted`) | Naplánované a proběhlé schůzky. | 5 |
| `LeadHistory` (`LeadId`, `Field`, `OldValue`, `NewValue`, `CreatedDate`, `CreatedById`) | Kdy a kdo změnil `Status` a `OwnerId` – přesné „kdy přidělen“ a „kdy odbaven“ pro SLA a „Leží 3+ dny“. Nahradí i sloupce z bodu 8. | 2, 6, 8 |

Co dohledání potřebuje a v Keboole už je: `lead` (`Phone`, `MobilePhone`, `ICO__c`, `Website`, `E_commerce_platform__c`),
`account` (`Phone`, `ICO__c`, `Website`), `project_c` (`Phone__c`, `ICO__c`). Mimo Salesforce má projekt 2010 i kontakty
z Bizmachine (`out.c-l1-bizmachine.COMPANY_CONTACTS_PHONES`, `COMPANY_CONTACTS_EMAILS`) – telefon podle IČO bez hledání
na webu. Do 3071 nejsou nalinkované.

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
