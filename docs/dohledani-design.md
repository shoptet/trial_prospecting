# Dohledání kontaktu k trialům (bod 1)

Deterministická náhrada rutiny `bdr-trials-denni-v2`, jen pro CZ. Nepoužívá LLM, Bizmachine ani zápis do Salesforce.
Kód: [`transformations/lookup/`](../transformations/lookup/).

## Kroky

1. **Fronta**: SQL transformace [`queue.sql`](../transformations/lookup/queue.sql) nad `project_c`, `lead` a `user`.
   - Bere trialy (`Mode__c = Trial`) bez Accountu, `shoptet.cz`, založené za posledních 30 dní, bez dnešních.
   - Vyřadí e-maily `@shoptet.*` a `@team.blue`.
   - Výstup `lookup_queue`: jen signály, telefon jen jako *zdroj* (projekt / lead / starší projekt se stejným e-mailem).
     Telefonní čísla a celé e-maily ze SF do výstupu nejdou.
   - Druhý výstup `customer_ico`: IČO všech produkčních projektů a projektů s Accountem, pro kontrolu „už zákazník“.
2. **Dohledání**: Python transformace [`lookup.py`](../transformations/lookup/lookup.py), jen standardní knihovna.
   Pro každý trial ve frontě:
   1. **Odpad, bez síťových dotazů.** Testovací a partnerské adresy, agentury, neplatné domény, studentské účty
      a překlepy ve freemailu. IČO ze SF patřící zákazníkovi = `uz_zakaznik`.
   2. **Screener testovací verze.** Prochází úvodní stránku, obchodní podmínky a kontakty a zjišťuje:
      - logo, vlastní kategorie (bez výchozích), sociální sítě, telefon, IČO;
      - skóre podle METODIKA: IČO 5, telefon 4, logo 3, sítě 3, kategorie 1/3/4.
   3. **Brána** (METODIKA §3). Firemní doména, nebo freemail se skóre ≥ 3, nebo ≥ 500 produktů či ≥ 50 kategorií.
      Jinak `prazdny_test`.
   4. **Web firmy.**
      - Z domény e-mailu se projde úvodní stránka a až 4 odkazované stránky (kontakt, podmínky, o nás).
      - Když IČO pořád chybí, zkusí se běžné cesty (`/kontakt/`, `/kontakty/`, `/obchodni-podminky/`…).
      - Doména podle značky z loga se bere, jen když sedí titulek nebo když běží na Shoptetu.
      - Web na Shoptetu = `uz_zakaznik`.
   5. **IČO.** Kandidáti a jejich body:
      - ze SF (projekt, lead) +3;
      - z testovací verze podle kontextu;
      - z webu firmy +2;
      - shoda názvu v ARES s doménou nebo značkou ×3;
      - neaktivní subjekt −5.

      Remíza = nerozhodnuto, kandidáti se vypíšou. Bez kandidátů se v ARES hledá jediná přesná shoda názvu firmy
      ze SF, nebo názvu shodného s doménou e-mailu.
   6. **Telefon.** Ze SF jen zdroj. Z testovací verze a z webu firmy se ukládá i číslo s URL stránky.
   7. **Platforma webu.** Fingerprinty jen v technickém markupu. Výsledek: Shoptet / košík → migrace /
      platforma bez košíku → pravděpodobně migrace / jinak první e-shop.
   8. **Zahraniční registrace bez vazby na ČR** = `zahranicni_bez_vazby_na_cr`.
   9. **Výstup záznamu.** `jistota` (high / medium / low), `skupina` (telefon / ico / podklady),
      `tabor` (volat / emailing / nic), `poznamka`, `podklady` (URL).
      Fyzická osoba se zapisuje jako „OSVČ“, ne jménem.

## Výstupy

| Tabulka | Klíč | Obsah |
| --- | --- | --- |
| `trial_lookup` | `eshop_id`, inkrementálně | Jeden řádek na trial: stav (`dohledano` / `nenalezeno` / `preskoceno` + důvod), firma, IČO a zdroj, obor (NACE), co prodává, web, platforma, migrace, telefon a zdroj, jistota, skupina, tábor, poznámka. |
| `trial_lookup_runs` | `run_id` | Statistika běhu: počty, důvody přeskočení, zdroje telefonů, volání ARES, chyby. |

Předchozí `trial_lookup` je vstupem dalšího běhu. Trial se zpracuje znovu, když:
- je nový;
- změnily se jeho signály (produkty, loginy, customizace, IČO, telefon v SF); když test povyrostl, je označený jako oživlý;
- skončil jako `nenalezeno` a od posledního pokusu uplynuly 3 dny (nejvýš 3 pokusy).

Proměnné prostředí: `LOOKUP_DATA_DIR`, `LOOKUP_WORKERS` (8), `LOOKUP_LIMIT`, `LOOKUP_ONLY`, `LOOKUP_RETRY_DAYS` (3),
`LOOKUP_MAX_ATTEMPTS` (3).

## Lokální spuštění

```powershell
node scripts/export-lookup-queue.mjs
```

```powershell
$env:LOOKUP_DATA_DIR='.cache/lookup'; python -I transformations/lookup/lookup.py
```

```powershell
python -I -m pytest -q transformations/lookup/tests
```

Export plní `.cache/lookup/in/tables/` přes `kbagent` (workspace 9295512) a výsledek je v `.cache/lookup/out/tables/`.
Před dalším během zkopírujte `out/tables/trial_lookup.csv` do `in/tables/`, jinak se vše zpracuje znovu jako nové.

## Výsledek na celé frontě (10. 12. 2026)

Fronta 2 317 trialů, 12 vláken, 6 minut, 788 volání ARES, 0 chyb.

| Stav | Počet |
| --- | --- |
| dohledáno (IČO nebo telefon) | 273 |
| nenalezeno (prošlo bránou, kontakt chybí) | 242 |
| přeskočeno – prázdný test | 1 556 |
| přeskočeno – už zákazník | 131 |
| přeskočeno – zahraniční bez vazby na ČR | 53 |
| přeskočeno – agentura / partner / test, studentský účet, překlep, neplatná doména | 62 |

Z 515 trialů, které prošly bránou:
- 246 jde volat. Zdroje telefonu: web firmy 112, patička testu 68, projekt v SF 64, lead v SF 51.
- 167 má IČO.
- Jistota: 79 high, 81 medium, 355 low.

**Srovnání s ručním dohledáním v artefaktu.** 216 trialů od 10. 11.:
- 53 už ve frontě nejsou. Mezitím přešly do Production nebo dostaly Account, vyřazení je správné.
- Ze zbylých 163:
  - **Telefon.** Artefakt našel 44, my 38 z nich. Navíc máme 17 dalších, většinou z leadu v SF nebo z patičky testu.
    Chybí 6: 3 weby, kde rutina číslo našla a my ne (stránky vykreslené JavaScriptem), 2 z katalogů přes WebSearch,
    1 z testu.
  - **IČO.**
    - Shoda 28.
    - 7 jen v artefaktu: 2× remíza na webu, 3× shoda názvu bez webu, 1× z Accountu, 1× ze staršího produkčního projektu.
    - 5 jen u nás, ze SF nebo z testu.
    - 1 rozdíl: firma s více IČO na webu.
  - **Přeskočení.** 11 trialů, které artefakt zpracoval. 3× „už zákazník“ (IČO nebo duplicita v SF),
    5× zahraniční bez vazby, zbytek junk.

## Odchylky od rutiny

- **Bez LLM.**
  - Značku z loga bere jen z názvu souboru, obrázek nečte.
  - Poznámka a „co prodává“ jsou skládané z faktů (kategorie v testu, popis webu). Nejsou psané volně.
- **Bez WebSearch a katalogů.** Telefon z katalogu (ceskestavby.cz, zivefirmy.cz) nenajde.
  V ručním vzorku to bylo 5 ze 43 telefonů.
- **Bez Bizmachine.** Doplnila by telefon podle IČO.
- **Remíza IČO se nerozhoduje.** Více IČO na webu se stejnou váhou (sdružení, holding) zůstane jako kandidáti
  k ručnímu výběru.
- **Kontakt v SF se nekontroluje.** Chybí tabulky `Contact` a `OpportunityContactRole`, proto se nepozná
  kontakt existujícího účtu. Starší projekty a leady se stejným e-mailem kontrolované jsou.
- **Jen CZ.** SK trialy (`shoptet.sk`) do fronty nejdou.

## Nasazení do Keboola (projekt 3071, 10. 12. 2026)

| Krok | Konfigurace | Výstup |
| --- | --- | --- |
| Fronta (Snowflake SQL, `queue.sql`) | [Trial lookup – fronta](https://connection.europe-west3.gcp.keboola.com/admin/projects/3071/transformations-v2/keboola.snowflake-transformation/01m9fmp585ng113z2jvnjzqea1) | `out.c-trial-prospecting.lookup_queue`, `lookup_customer_ico` |
| Dohledání (Python, `lookup.py`) | [Trial lookup – dohledání](https://connection.europe-west3.gcp.keboola.com/admin/projects/3071/transformations-v2/keboola.python-transformation-v2/01m9fms88bhe9nkyrym29jfjjn) | `out.c-trial-prospecting.trial_lookup` (PK `eshop_id`), `trial_lookup_runs` (PK `run_id`), obojí inkrementálně |

- Python krok čte vlastní předchozí výstup `trial_lookup` jako stav.
  Druhý běh hned po prvním zpracoval 0 trialů.
- V Keboole se `lookup.py` vkládá bez bloku `if __name__ == '__main__'`, na konci volá rovnou `main()`.
  Keboola spouští skript jako tělo, takže by se blok nevykonal.
- První běh (fronta 42 s, dohledání 8,5 min, 0 chyb):
  - dohledáno 268, nenalezeno 246, přeskočeno 1 803;
  - telefon 243, IČO 164.
  - Odchylka od lokálního běhu je pár webů, které tentokrát neodpověděly.

Zbývá:
1. ~~Flow každý den po extraktu SF~~ – hotovo: [Trial lookup – denně](https://connection.europe-west3.gcp.keboola.com/admin/projects/3071/flows-v2/01m9fxrqcap4z2bnr7wdwma55y), každý den v 6:00 (Europe/Prague), fronta → dohledání. Appka se nerestartuje: čte živě s 15min cache.
2. ~~Napojit data app na `trial_lookup`~~ – hotovo, appka Trial prospekt je nasazená (viz README).
3. Pět dní souběhu s artefaktem.
