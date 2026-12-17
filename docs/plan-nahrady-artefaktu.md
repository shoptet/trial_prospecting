# Náhrada artefaktu „Trial prospekt“ data appkou v Keboole

> **Rozhodnuto 17. 12. 2026:** vše ze SF poběží **1× denně ráno nad D-1**. Týká se to i ověření (dnes 3× denně), Tier 1 SLA (dnes 4× denně) a živého čtení SF na stránce (dnes každých 5 min). Vlastní extractor ani častější stahování dělat nebudeme. Podrobná logika stránky je v [logika-artefaktu.md](logika-artefaktu.md).

## Proč jsou dnes čísla jiná
- **Jiná skupina trialů.** Artefakt ukazuje jen trialy, které rutiny rozdaly obchodníkům. Dnes je to 13 „S telefonem“, 47 „K dohledání“ a 11 Tier 1. Appka ukazuje všechny aktivní trialy (asi 4 300), včetně SK/HU, interních a těch, které už někdo má.
- **Tier 1 se určuje jinak.** Artefakt bere „CZ trial bez obchodníka, s telefonem nebo IČO“. Appka bere pole Tier ze Salesforce. Vychází 11 vs 224.
- **Appka nezná stav, který obchodník klikl** (čeká / rozpracováno / odbaveno), ani vyřazené položky. To je uložené jen v artefaktu.
- **Skončené trialy.** Artefakt je drží jako „test skončil“, appka je nevidí.

## Co dnes dělají rutiny a co s tím uděláme

### 1. Ranní hledání trialů (8:00) → část „K dohledání“
**Co dělá dnes:**
- Vezme včerejší nové CZ trialy, které nemají telefon a nemají obchodníka. Lead buď neexistuje, nebo patří frontě CZ BDR.
- AI vyřadí spam a agentury.
- Skript projde web trialu: logo, kategorie, telefon, IČO v obchodních podmínkách.
- Do hledání pošle jen slibné trialy: firemní e-mail, nebo aspoň trochu upravený e-shop, nebo 500+ produktů.
- AI agent dohledá firmu (ARES, web, logo, Google). Zkontroluje, jestli už nejsou zákazníkem.
- Výsledek rozdá obchodníkům „dokola“. Přeskočí ty, co mají ve Slacku dovolenou nebo nemoc.
- Uklidí staré položky: když lead převzal někdo jiný, přibyl telefon nebo už je naplánovaná aktivita, položku vyřadí.

**Náhrada:**
- Výběr trialů a úklid přepíšeme 1:1 podle pravidel rutiny.
- Spam a agentury poznáme podle seznamu domén a vzorů, místo AI.
- Hledání firmy dělá náš stávající lookup (web trialu, IČO, ARES). Bez Googlu a bez čtení loga.
- **Důsledek:** v „K dohledání“ bude podobný počet trialů, ne úplně stejný. Texty typu „čím se firma zabývá“ budou chudší.

### 2. Distribuce (9:00) → části „S telefonem“ a „Tier 1“
**Co dělá dnes:**
- Najde CZ trialy s platným telefonem, na kterých od začátku trialu nikdo nepracoval: žádný hovor, úkol ani schůzka.
- Rozdá je takto:
  1. Kdo už má lead, dostane ho zpět („tvůj lead“).
  2. Neinboundové leady jdou Petru Thammovi.
  3. Zbytek dostane ten, kdo za posledních 7 dní dostal nejméně.
- Tier 1 = CZ trial bez obchodníka s telefonem nebo IČO. Když už trial je v „S telefonem“ nebo „K dohledání“, vytvoří jen odkaz na tu položku.
- Sám zavře položky, u kterých už v SF někdo zavolal.

**Náhrada:** tohle je celé napsané jako pravidla, takže přepíšeme 1:1.

### 3. Ověření odbavení (3× denně)
**Co dělá dnes:**
- Když obchodník klikne „odbaveno – volal“ nebo „odbaveno – mail“, rutina v SF hledá hotový hovor nebo e-mail od něj.
- Výsledek je jeden z těchto:
  - OK;
  - jiný typ aktivity;
  - jiný obchodník;
  - chybí aktivita;
  - chybí lead nebo opportunity.
- Z toho vzniká číslo „bez záznamu v SF“.
- Ukládá i výsledky pro statistiky obchodníků (vznikla opportunity, vyhráno nebo prohráno, schůzka) a přehled stavu v SF (status leadu, poslední hovor, naplánovaný úkol).

**Náhrada:** stejná pravidla. Poběží ale **1× ráno nad včerejšími daty**, takže obchodník uvidí výsledek kontroly až druhý den.

### 4. Tier 1 SLA (4× denně)
**Co dělá dnes:**
- Tier 1 musí být odbaven do 12:00 druhého pracovního dne. Počítá se se svátky.
- Rutina připomíná ve Slacku. Po termínu předá trial jinému obchodníkovi a pak upozorní vedení.

**Náhrada:**
- Termíny a předávání stejně.
- Kontrola 1× ráno nad včerejšími daty, takže předání proběhne nejdřív další ráno.
- Do Slacku pošleme ranní souhrn: „kdo nestihl, komu se předává“.

### 5. Kliky obchodníků
**Co dělá dnes:** v artefaktu obchodník mění stav, píše poznámky a vyřazuje položky.

**Náhrada:**
- Appka se to musí naučit. Dnes umí jen číst.
- Musí poznat, kdo kliká. Dnes se do ní chodí jedním společným heslem, takže přejdeme na osobní přihlášení přes Keboolu.

## Na co jsme narazili

| Problém | Proč vadí | Co s tím |
|---|---|---|
| V Keboole chybí **schůzky ze SF** | Distribuce podle nich pozná, že se na trialu už pracuje. Statistiky z nich počítají „schůzka“. | Požádat datový tým o doplnění. Do té doby jen úkoly a hovory. |
| Chybí **kontakty a kontaktní role** ze SF | Rutina z nich bere telefon | Doplnit, nebo se bez toho obejít (telefon jen z projektu, leadu a webu) |
| Chybí pole Leadu **„Attempting Contact“ a „Contact Made“** (datum) | Tier 1 SLA z nich pozná, kdy byl trial odbaven | Doplnit. Dočasně vezmeme datum poslední změny leadu. |
| SF data jsou **jen ze včerejška** | Kontrola odbavení a SLA se zpozdí o den | Přijali jsme. V appce napíšeme „ověří se zítra“. |
| **Dovolené a nemoci** se čtou ze Slack statusu | Keboola to neumí jednoduše přečíst | Vedoucí zadá v appce „kdo je mimo od–do“ |
| **Rozdílné časy** (v zimě posun o hodinu, „dnes“ podle prohlížeče) | Trial vytvořený kolem půlnoci padne do špatného dne | Všechno počítat v pražském čase |
| Telefony z **katalogů firem** (firmy.cz apod.) se počítají jako „má telefon“ | Obchodník volá na špatné číslo | Počítat jen telefon ze SF, z webu trialu nebo z webu firmy |
| **MRR se sčítá přes měny** | Nesmyslný součet | Sčítat zvlášť CZK, EUR, HUF |
| Neznáme přesně, jak stránka artefaktu počítá **statistiky obchodníků a „hnití“** | Mohli bychom to spočítat jinak | Přečíst kód stránky jako první krok |

## Postup

1. **Přečíst kód stránky artefaktu.** Sepsat, jak počítá každé číslo a co se uloží při kliknutí.
   - Výstup: krátký dokument „logika artefaktu“.
2. **Navrhnout, kde budou data v Keboole.** Seznam položek (kdo co dostal a kdy), historie kliků, poznámky, výsledky kontrol, Tier 1 termíny, seznam obchodníků, „kdo je mimo“.
   - Ukážu ti návrh dřív, než něco založím.
3. **Postavit ranní automatiku** v tomto pořadí: výběr trialů → dohledání firem → rozdání → kontrola odbavení → Tier 1 SLA → Slack souhrn.
   - Spustí se každý pracovní den po stažení SF dat (kolem 6:00).
   - Nahradí dnešní ranní lookup.
4. **Naučit appku ukládat.** Tlačítka stavů jako v artefaktu, poznámky, vyřazení, „kdo je mimo“, osobní přihlášení.
5. **Upravit pohledy appky.**
   - Úvodní dlaždice, seznamy a statistiky budou počítat z rozdaných položek.
   - Doplníme, co chybí:
     - statistiky obchodníků (odbaveno, schůzky, opportunity, vyhráno);
     - Tier 1 termíny;
     - přehled ranních běhů (kolik trialů přišlo, kolik vyřazeno, kolik rozdáno).
   - Pohled „všechny aktivní trialy“ zůstane jako samostatný přehled.
6. **Převést historii z artefaktu.** Jednorázově, aby obchodníci nepřišli o rozdané položky, stavy a poznámky.
   - Hotovo 17. 12. 2026 (`scripts/migrate-artifact.mjs`): „S telefonem“ 117 položek a Tier 1 2 položky s končícím testem od 17. 12. Do `udalosti` šel poslední stav každé položky (`zdroj = artifact`, `kdo_jmeno` = ID uživatele artefaktu, e-mail není).
   - „K dohledání“ se nepřevádí. Artefakt data vydá jen přes chat a 215 položek by se ručně přepisovalo s chybami. Položky založí ranní běh, jejich dosavadní stavy a poznámky z artefaktu se nepřenesou.
7. **Souběh 3–5 pracovních dní.** Rutiny i Keboola běží zároveň. Každý den porovnám:
   - počty v každé části;
   - kdo dostal jaké trialy;
   - výsledky kontrol u 10 vzorových položek.

   Rozdíly ti vysvětlím. Pak obchodníci přejdou do appky a rutiny i artefakt se vypnou.

## Jak poznáme, že je hotovo
- Dlaždice v appce (čeká / rozpracováno / bez záznamu v SF / test skončil) ukazují stejná čísla jako artefakt. U „K dohledání“ s vysvětleným rozdílem.
- Rozdání obchodníkům sedí s rutinou.
- Klik v appce se uloží a druhý den ráno má výsledek kontroly.

## Potřebujeme od ostatních
- **Datový tým:** do SF dat v Keboole doplnit schůzky, kontakty, kontaktní role a pole Leadu „Attempting Contact“ a „Contact Made“.
- **Správce Slacku:** webhook do kanálu Tier 1 SLA. Je to adresa, přes kterou Keboola pošle zprávu do Slacku.
- **Ty:**
  - souhlas před každou změnou v produkčním projektu 3071;
  - potvrzení seznamu obchodníků a pravidla „neinbound → Petr Thamm“.
