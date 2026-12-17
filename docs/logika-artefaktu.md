# Logika stránky artefaktu „Trial prospekt“

Zdroj: kód stránky artefaktu (slug `a9799466-…`, verze `1796721987-4872`, 4 263 řádků), přečteno 17. 12. 2026.

Dokument popisuje, jak stránka počítá čísla a co ukládá. Je to zadání pro data appku: co musíme spočítat stejně a kde se vědomě lišíme.

**Rozhodnutí:** všechno ze SF poběží **1× denně nad daty D-1**. Kde artefakt čte SF častěji, data appka to dělat nebude:
- rutiny 3× a 4× denně;
- živé čtení na stránce každých 5 minut.

Nebude ani vlastní extractor, ani častější stahování.

---

## 1. Části a kolekce

| Část | Kolekce položek | Poznámky | Ověření | Deník | Výsledky | Běhy |
|---|---|---|---|---|---|---|
| S telefonem | `distribuce` | `distribuce_poznamky` | `distribuce_overeni` | `distribuce_denik` | `distribuce_vysledky` | `distribuce_runs` |
| K dohledání | `leads` | `poznamky` | `overeni` | `denik` | `vysledky` | `runs` |
| Tier 1 | `tier1` | `tier1_poznamky` | `tier1_overeni` | `tier1_denik` | `tier1_vysledky` | `tier1_runs` |

Společné kolekce:
- `stav_sf`: jeden dokument na obchodníka;
- `tier1_sla/stav`.

### Načtení
- Položky s `vyrazeno` se nezobrazují, ale zůstávají pro historii.
- **Tier 1 v přehledu** = vlastní dokumenty `tier1` (bez `odkaz`) + položky jiných částí, na které vede nevyřazený odkaz `tier1/odkaz-…`.
  - Je to tentýž objekt, takže stav je společný.
  - Ověření, výsledky a poznámky se pro Tier 1 slučují ze všech tří částí.
- **Klíč položky** = `eshopId` dokumentu, jinak id dokumentu (u `distribuce` je to Lead Id nebo Project Id).

### Obchodníci
Pořadí je pevné pro každou část.

| Část | Pořadí |
|---|---|
| S telefonem a Tier 1 | Smékal, Frimmel, Drbal, Šindelář, Thamm, Kühnel, Šup |
| K dohledání | Thamm, Frimmel, Smékal, Drbal, Šindelář, Kühnel, Šup |

---

## 2. Stavy, které obchodník kliká

| Klíč | Text |
|---|---|
| `ceka` | Čeká na odbavení |
| `rozpracovano` | Rozpracováno |
| `odbaveno_tel` | Odbaveno – zavoláno |
| `odbaveno_mail` | Odbaveno – poslán e-mail |
| `neodpovidajici` | Nelze kontaktovat |
| `duplicita` | Duplicita v SF |
| `nerelevantni` | Nerelevantní |
| `nejde` | Nejde odbavit – jiný důvod (jen S telefonem; vyžaduje poznámku) |

Pravidla:
- **Aliasy:** `nedohledano` → `neodpovidajici`, `odbaveno` → `odbaveno_tel`.
- **Neznámý nebo prázdný stav** = `ceka`.
- **„Skončil“** (`eff`) = stav `ceka`/`rozpracovano` a test vypršel. Přesně: `dnyOd(konciDne) > 0`, kde `konciDne` se čte jako půlnoc UTC, takže to platí od `konciDne + 1 den`. Ve stavu se nic nemění, obchodník může dál přepínat.
- **Rodiny:**
  - `odbaveno_tel` + `odbaveno_mail` se počítají jako „odbaveno“;
  - u S telefonem a Tier 1 se slepé uličky (`neodpovidajici`, `duplicita`, `nerelevantni`, `nejde`) počítají jako „nejde“.

---

## 3. Úvodní obrazovka – tři dlaždice

Pro každou část se počítá z nevyřazených položek. Když je přihlášený obchodník z jejího seznamu, počítají se **jen jeho položky**.

| Číslo | Definice |
|---|---|
| čeká | `eff == ceka` (nevypršelý test) |
| rozpracováno | `eff == rozpracovano` |
| odbaveno bez záznamu v SF | všechny podmínky níže |

Podmínky pro „odbaveno bez záznamu v SF“:
- stav je `odbaveno_tel`/`odbaveno_mail`;
- `stavBy` je vyplněné;
- existuje `overeni[eshopId]`;
- `overeni.proStavAt == stavAt`;
- `vysledek != ok`.

Pro Tier 1 se `overeni` bere ze sloučené mapy.

> Data appka (`src/lib/platform.ts`) to počítá stejně. Jediný rozdíl je hranice „skončil“: my máme `konciDne < dnes`, artefakt `konciDne + 24 h (UTC) <= teď`. Sjednotit na verzi artefaktu.

---

## 4. Seznam (pohled „Seznam“)

### Karty obchodníků
Zobrazují se, když je vybraný víc než jeden obchodník. Počty jsou z položek zobrazené části.

| Údaj | Definice |
|---|---|
| čeká | `eff == ceka` |
| rozpracováno | `eff == rozpracovano` |
| odbaveno za 7 dní | rodina odbaveno a `stavAt` nejvýš před 7 dny |
| 3+ dny | stupeň 3 (viz níže) |
| bez SF | ověření `chybi` nebo `nesedi` |
| propadlo | `eff == skoncil` |

### Pruh čísel (stav)
- **S telefonem a Tier 1:** čeká, rozpracováno, odbaveno, nejde, vše.
- **K dohledání:** čeká, rozpracováno, odbaveno, nelze kontaktovat, duplicita, nerelevantní, vše.

### Výstrahy

| Výstraha | Definice |
|---|---|
| Bez aktivity v SF | ověření `vysledek == chybi_aktivita` |
| Končí do 3 dnů | `ceka`/`rozpracovano`, nevypršelý, do konce testu 0–3 dny |
| Leží 3+ dny | stupeň 3 |
| Propadlé testy | `eff == skoncil` |
| Nepřepnuto (jen když > 0) | v SF odbaveno, v platformě pořád čeká nebo rozpracováno |
| Top priorita (kde je Tier 1) | převzatá položka Tier 1, v SF neodbavená |
| Tier 1 neodbaveno / čisto (kde je Tier 1) | položky Tier 1, v SF neodbavené |
| Status bez hovoru (kde je Tier 1) | `t1Stav.k == bez_hovoru` |

### Doba u obchodníka (barva vpravo dole)
- **Od kdy:** `prideleno`. Když chybí, bere se nejpozdější z `pridano`/`presunuto`/`zPoolu`. Samotné datum se čte jako 8:00.
- **Pracovní čas:** milisekundy bez sobot a nedělí. **Svátky se tady nepočítají.**
- **Stupně:**

  | Stupeň | Kdy | Barva |
  |---|---|---|
  | 0 | méně než 1 den | bez barvy |
  | 1 | 1 den a víc | žlutá |
  | 2 | 2 dny a víc | oranžová |
  | 3 | 3 dny a víc | červená |

  Jen pro otevřené (čeká, rozpracováno) a ne skončené.
- **Lhůty pro oranžový text:**
  - čeká déle než **2** pracovní dny (`pracDnyOd`);
  - rozpracováno déle než **3** pracovní dny od prvního `rozpracovanoOd`.

### Filtry v panelu
- **Všechny části:** typ nebo skupina, přihlášení (0 / 1 / 2–4 / 5+), test končí, test vznikl, odbavení v SF (ok / čeká / chybí / nesedí).
- **Jen K dohledání:** nalezeno přes (logo / e-mail / IČO / jiné), web, lead, duplicita v SF, e-shop (migrace / první), „v testu má“.
- **Jen Tier 1:** na projektu (IČO / telefon).

### Skupina
- **K dohledání:** počítá se z dat, ne ze záznamu: `telefonOk` → telefon, `ico` → ico, jinak podklady.
- **Ostatní části:** `typ`, tedy lead nebo bez_leadu.

### Výchozí řazení
1. rodina stavu;
2. skupina;
3. migrace;
4. `konciDne` vzestupně;
5. `pridano` sestupně.

Top priorita jde vždy úplně nahoru.

---

## 5. Kontrola v SF na kartě (`*_overeni`)

Týká se jen položek, které obchodník přepnul na odbaveno (`stavBy`). Výsledek patří ke konkrétnímu kliku (`proStavAt == stavAt`). Když se stav změní, čeká se na novou kontrolu.

| `vysledek` | Kategorie | Text |
|---|---|---|
| `ok` | ok | ✓ v SF |
| `chybi_aktivita` | chybí | Nedoloženo v SF |
| `chybi_vazba` | chybí | Projekt není propojený |
| `jiny_typ` | nesedí | Nesedí typ |
| `jiny_obchodnik` | nesedí | Zapsal někdo jiný |

Po `konecKontroly` (14 dní) je výsledek konečný a zobrazí se plnou oranžovou.

---

## 6. Tier 1 – termín a odbavení (`t1Stav`)

### Odbaveno v SF
- Lead Status **není** New Contact / New / Lead Received / Lead Served, **nebo** existuje opportunity.
- Samotný úkol, hovor ani e-mail nestačí.
- Projekt bez leadu odbavený není.

### Čas odbavení
Nejdřívější z těchto údajů, který je ≥ hranice:
- `Attempting_Contact_Date__c`;
- `Contact_Made_Date__c`;
- `Disqualified_Date__c` (jen u Disqualified);
- `ConvertedDate`;
- `CreatedDate` opportunity.

**Hranice** = půlnoc dne `max(min(zacalDne, prideleno), prideleno − 30 dní)`.

### Termín
- 12:00 **2.** pracovního dne po dni přidělení.
- U top priority (převzaté) 12:00 **1.** pracovního dne po převzetí.
- Pracovní dny = po–pá bez českých svátků, včetně Velkého pátku a Velikonočního pondělí.

### Stav položky

| Stav | Kdy |
|---|---|
| včas | odbaveno ≤ termín |
| pozdě | odbaveno > termín |
| běží | neodbaveno, termín ještě neuplynul |
| po termínu | neodbaveno, termín uplynul |
| nelze určit | chybí datum přidělení nebo stav ze SF |

### Varování
- `nc_po_hovoru` = v SF je dokončený hovor nebo e-mail, ale položka není odbavená.
- `bez_hovoru` = odbaveno (Attempting Contact / Contact Made), není opportunity a chybí dokončený hovor i e-mail.

### Zdroje
- Priorita: `tier1_sla/stav` (rutina) → `stav_sf` → živé čtení SF ze stránky.
- **V data appce:** jen D-1 z Keboola, přepočet 1× denně ráno. Termín a fáze se dopočítají stejným vzorcem.

---

## 7. „Stav v SF“ (pohled)

Řádky = položky všech částí (volitelně jen zobrazené části). U Tier 1 se berou jen vlastní dokumenty, sdílené jsou ve své části.

### Filtr období podle `prideleno`
Tento týden, minulý týden, tento měsíc, minulý měsíc, celkově, rozmezí.

### Lead Status (`stKey`)
Pořadí kontroly:

| Pořadí | Podmínka | Výsledek |
|---|---|---|
| 1 | bez leadu i opportunity a nestaženo | `nez` |
| 2 | opportunity | `cv` |
| 3 | Converted | `cv` |
| 4 | Disqualified | `dq` |
| 5 | Contact Made | `cm` |
| 6 | Attempting Contact | `ac` |
| 7 | jakýkoli jiný lead | `nc` |
| 8 | nic z výše uvedeného | `bez` |

### Aktivita
- `done` = dokončený hovor nebo e-mail;
- `plan` = jen otevřený úkol;
- `none` = nic.

### Pokyn (`ukol`) – skupiny
- **odbav** – je potřeba něco udělat:
  - není dokončený hovor ani Disqualified;
  - nebo po hovoru lead zůstal New Contact;
  - nebo je status posunutý bez hovoru;
  - nebo je otevřený úkol;
  - nebo projekt nemá lead.
- **srovnej** – je potřeba dořešit:
  - Disqualified bez Category/Reason;
  - v přehledu zavřené, v SF lead otevřený;
  - po hovoru víc než 7 dní nic a nic naplánováno.
- **ok**, **nez** (nestaženo).

### Čtyři až pět čísel nahoře
Odbavit, Tier 1 k odbavení (z celku), Top priorita, Tier 1 termín dnes/zítra, Tier 1 po termínu (+ % včas).

**Včas %** = včas ÷ (včas + pozdě + po termínu).

### Tabulka po obchodnících
Odbavit, Tier 1, Top, Předáno (`top.duvod == sla`), ◷ SLA, ✗ SLA, NC bez aktivity, NC po hovoru, status bez hovoru, odbaveno jen v přehledu, Dořešit, Nepřepnuto, SLA včas %, Položek.

### Další tabulky
- Matice Lead Status × aktivita.
- Opportunity: počet podle Stage, MRR (součet v Kč, **bez převodu měn**), po obchodnících otevřené / Won / MRR / Lost.
  - Bere se nejnovější opportunity vzniklá po hranici položky.

### Varovné značky položek (`sfRadek`)
- převzato, ale nevoláno;
- odbaveno, ale v SF nic;
- projekt bez leadu i opportunity;
- úkol po termínu: 1 den oranžově, 2 a víc červeně;
- lead pořád New Contact po hovoru;
- slepá ulička, ale lead otevřený;
- Disqualified bez důvodu;
- opportunity stojí víc než **14** dní;
- lead v jednání bez kroku víc než **7** dní.

---

## 8. Statistiky

### Výkon za období (všechny části)
**Zdroj:** deník změn (`*_denik`), ne aktuální stav, takže přežije přerozdělení.
- Za každou položku platí **poslední** stav, který v období dostala.
- Počítá se podle obchodníka v události:

  | Sloupec | Obsah |
  |---|---|
  | uzavřeno | součet konečných stavů bez „propadlo“ |
  | zavoláno, e-mail | odbavení podle typu |
  | nelze kontaktovat, duplicita, nerelevantní, nejde | slepé uličky |
  | propadlo | událost `skoncil`, kterou zapisuje rutina |

- Schůzka, opportunity, vyhráno, prohráno se berou z `*_vysledky` podle data v období.
- **Období:** dnes, včera, tento nebo minulý týden či měsíc, konkrétní den, vlastní.

### Rychlost a záznam v SF (po obchodnících)
- **medián reakce** = od přidělení do prvního kroku: rozpracováno nebo uzavření;
- **medián do uzavření**;
- **teď čeká nejdéle**;
- **ověřeno / bez záznamu / %**.

Počítá se v kalendářním čase. Položky uzavřené bez `stavBy` (rutina, Slack) se do časů nepočítají.

### K dohledání
- **Trychtýř:** součet přes `runs`: trialy, po junku, kandidáti, dohledáno, v přehledu, odbaveno.
- **Rozpad podle stavu.**
- **Telefon podle zdroje** (`telefonZdroj`): testovačka, web firmy, lead, opportunity, katalogy, jinde.
- **Odbavenost s číslem a bez čísla.**
- **Tabulky podle skupiny a podle obchodníka.**

### S telefonem a Tier 1
- rozděleno, odbaveno, nejde, čeká + rozpracováno, skončil;
- tabulky podle typu a podle obchodníka.

---

## 9. Co stránka zapisuje (nutné převzít do data appky)

1. **Změna stavu**, při zápisu do `<kolekce položek>/<id>` (`update`):
   - pole `stav`, `stavBy` (id uživatele), `stavAt` (ISO);
   - `rozpracovanoOd` jen při **prvním** přepnutí na rozpracováno.
2. **Událost do deníku**, při každé změně stavu:
   - dokument `<deník>/<pondělí YYYY-MM-DD>`, pole `<id položky>-<ms>`;
   - obsah: `{polozka, entita, stav, predtim, obchodnik, kdo, kdoJmeno, at, nazev, sfUrl}`.
3. **Poznámka:** `<poznámky>/<id>` = `{text, by, at}` (set, přepisuje).
   - U stavu `nejde` je poznámka **povinná**. Bez ní se stav neuloží a nejde ji smazat, dokud stav trvá.
4. **Smazání ukázkových dat** (`demo`): pro data appku nepotřebujeme.

### Identita
- `user.me()` vrací id a jméno, `user.can("data.write")` určuje, zda smí zapisovat.
- Když jméno odpovídá obchodníkovi, výběr se nastaví na něj.
- Obchodníka s neodbaveným Tier 1 stránka po otevření rovnou přepne na jeho Tier 1.
- **V data appce** je potřeba osobní přihlášení a mapování e-mail → jméno obchodníka.

---

## 10. Co v data appce nebude (vědomě)

- **Živé čtení SF ze stránky:** stránka každých 5 minut čte přes konektor diváka Project, Lead, Opportunity, Task a User pro Tier 1, otevřené položky a položky přidělené za 45 dní, a přebíjí tím `stav_sf`. V appce bude jen D-1.
- **Ověření 3× denně a SLA 4× denně:** v appce **1× denně ráno**.
- **Text „Data ze SF se obnovují v 10:30, 13:30, 16:30“** změnit na „jednou denně ráno (data ze včerejška)“.
- **Odkaz `#p=<kolekce>/<id>`** na konkrétní položku ze Slacku: jde udělat i v data appce, je to volitelné.
