# Svenska viktregler i simulatorn

Data finns i `src/regulations/se-data.ts` och logiken i `src/regulations/evaluate.ts`.

## Källa och verifiering

**Primärkälla:** Trafikförordning (1998:1276) i lydelse **t.o.m. SFS 2026:1052**. Texten hämtades 2026-11-27 från
[riksdagen.se](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/trafikforordning-19981276_sfs-1998-1276/).
Ett ordagrant utdrag av 4 kap. 11–14 §§ och bilaga 1–4 finns sparat i
[`sources/trafikforordningen_4kap_bilagor_2026-11-27.txt`](sources/trafikforordningen_4kap_bilagor_2026-11-27.txt).

Testet `tests/regulations-source.test.ts` läser den sparade texten och kontrollerar automatiskt att varje rad i
bilaga 1–4 stämmer med regeldatat. Det gäller 46 + 64 + 51 + 56 rader samt släpvagnstabellen.

Alla regler har status `primary`. **När förordningen ändras** ska ett nytt utdrag sparas och regeldatat
uppdateras. Testet larmar om de två inte längre stämmer överens.

### Rättelser mot v0.1.0 (sekundärkällor)

| | v0.1.0 | Gällande (primärkälla) |
|---|---|---|
| Treaxligt motorfordon, BK1, med villkor | 26 t | **28 t** (bilaga 1 d) |
| Villkorets alternativ 2 | drivaxel ≤ 9,5 t | **dubbelmonterade hjul på varje drivaxel *och*** ingen axel > 9,5 t |
| Boggi 1,0–1,3 m BK2/BK3 | saknades | 16 / 12 t |
| Trippelaxel BK3 < 2,6 m, BK4 < 2,6 m, 4,4–4,7 m, ≥ 4,7 m | saknades | 13 t; 21 t; 25/22/13/25 t; 26/22/13/26 t |
| Bruttoviktstabeller | delvis | fullständiga bilaga 1–4 |
| BK4 | BK1-tabellen som ersättning | bilaga 4 (egen tabell) |

## Axeltryck (4 kap. 12 § 1)

| | BK1 | BK2 | BK3 | BK4 |
|---|---|---|---|---|
| Ej drivande axel | 10 t | 10 t | 8 t | 10 t |
| Drivande axel | 11,5 t | 10 t | 8 t | 11,5 t |

## Boggitryck (4 kap. 12 § 2)

| Avstånd mellan axlarna | BK1 | BK2 | BK3 | BK4 |
|---|---|---|---|---|
| < 1,0 m | 11,5 | 11,5 | 11,5 | 11,5 |
| 1,0 – < 1,3 m | 16 | 16 | 12 | 16 |
| 1,3 – < 1,8 m | 18 | 16 | 12 | 18 |
| 1,3 – < 1,8 m med villkor\* | 19 | 16 | 12 | 19 |
| ≥ 1,8 m | 20 | 16 | 12 | 20 |

\*Villkoret: drivaxeln har dubbelmonterade hjul och luftfjädring (eller likvärdig fjädring), **eller**
drivaxlarna har dubbelmonterade hjul och vikten överstiger inte 9,5 t på någon av axlarna. Simulatorn tolkar
"någon av axlarna" som boggins axlar.

## Trippelaxeltryck (4 kap. 12 § 3)

| Avstånd mellan de yttre axlarna | BK1 | BK2 | BK3 | BK4 |
|---|---|---|---|---|
| < 2,6 m | 21 | 20 | 13 | 21 |
| 2,6 – < 4,4 m | 24 | 22 | 13 | 24 |
| 4,4 – < 4,7 m | 25 | 22 | 13 | 25 |
| ≥ 4,7 m | 26 | 22 | 13 | 26 |

## Bruttovikt

* **Tabeller:** bilaga 1 (BK1), 2 (BK2), 3 (BK3) och 4 (BK4) är fullständigt inlagda. För EAO533 är avståndet
  mellan första och sista axel 6,055 m, vilket ger BK1 31 t, BK2 24,2 t, BK3 17,5 t och BK4 31 t. Över 22 m i BK3
  gäller 37,5 t + 0,25 t per 0,2 m. Simulatorn räknar konservativt bara hela 0,2 m-steg.
* **Motordrivet fordon efter antal axlar:**
  * Bilaga 1 (BK1): två axlar 18 t (buss 19,5 t), **tre axlar 25 t, eller 28 t med villkor\*\***, fyra eller
    fler axlar 31 t, eller 32 t med villkor\*\*.
  * Bilaga 2 (BK2): endast två axlar, 18 t (buss 19,5 t).
  * Bilaga 3 och 4 innehåller ingen sådan begränsning. Axel- och boggigränserna begränsar ändå.

\*\*Villkoret: drivaxeln har dubbelmonterade hjul och luftfjädring (eller likvärdig), eller varje drivaxel har
dubbelmonterade hjul och vikten överstiger inte 9,5 t på **någon axel**. Simulatorn tillämpar detta på
fordonets alla axlar.

* **Med upplyft axel** räknar simulatorn konservativt bara axlarna i marken. EAO533 med lyft stödaxel bedöms
  alltså mot gränsen 18 t för tvåaxliga fordon.

## Tre-värd logik

Om tvillingmontage eller luftfjädring är okänt utvärderas villkoret som *okänt*. Ett värde mellan grundgränsen och
den förhöjda gränsen ger då **"kan inte fastställas"**. Det godkänns aldrig felaktigt.

## Juridiskt vs tekniskt

* **Juridiskt:** gränserna ovan.
* **Tekniskt:** fordonets tekniskt tillåtna axel-, grupp- och totalvikt från profilen. Okänd teknisk gräns ger
  "kan inte fastställas".
* **Vägledande:** styraxellast ≥ 20 % och drivaxellast ≥ 25 %. Påverkar inte laglighetsstatusen.

## Statusregler

| Status | Villkor |
|---|---|
| Inom gräns | marginal ≥ 3 % av gränsen och hela osäkerhetsbandet ≤ gräns |
| Nära gräns | marginal < 3 % eller bandets övre kant > gräns |
| Överskriden | nominellt värde > gräns |
| Kan inte fastställas | gräns, villkor eller fysikalisk giltighet saknas |

## Överlastavgift (spelets kontrollvägning)

Källa: lag (1972:435) om överlastavgift, lydelse t.o.m. SFS 2024:1090, hämtad 2026-11-28 från riksdagen.se
([docs/sources/overlastavgift_lag1972-435_2026-11-28.txt](sources/overlastavgift_lag1972-435_2026-11-28.txt)).
Implementerad i `src/game/weighing.ts` och testad mot handräkning i `tests/weighing.test.ts`.

* **Gräns (1 §):** det lägsta av vägens gräns (bärighetsklass) och fordonets garanterade axelbelastning enligt
  registreringsbeviset, alltså simulatorns juridiska och kända tekniska gränser.
* **Axel, boggi och trippelaxel (2 §):**
  1. Överlasten avrundas nedåt till hela 100 kg.
  2. Därefter dras **1 000 kg per axel**.
  3. Grundbelopp **2 000 kr**, plus en avgift per enhet enligt trappan nedan, där varje del av överlasten har sin egen taxa:

  | Del av överlasten | Avgift |
  | --- | --- |
  | 100–2 000 kg | 400 kr per 100 kg |
  | 2 100–4 000 kg | 600 kr per 100 kg |
  | 4 100–6 000 kg | 800 kr per 100 kg |
  | 6 100 kg och däröver | 1 000 kr per 100 kg |

* **Avdraget per axel:** lagtexten säger "för varje axel". Förarbetena visar att avdraget räknas per axel, så att
  en boggi får dubbelt avdrag. Prop. 1989/90:17 räknar med 300 kg per axel och därmed 600 kg för en boggi, och prop.
  1994/95:23 höjde avdraget till 1 000 kg per axel. Simulatorn drar därför **2 000 kg för en boggi** och 3 000 kg för
  en trippelaxel. Se [utdragen ur förarbetena](sources/overlastavgift_forarbeten_utdrag_2026-11-28.txt).
* **Bruttovikt (3 §):** överlasten fördelas lika på fordonets axlar. Andelen per axel avrundas nedåt till hela
  100 kg och minskas med 500 kg. Därefter tas grundbelopp och avgift enligt samma tabell ut.
* **Både axel och bruttovikt överskridna (5 §):** det högsta av beloppen tas ut.
* **Förenklingar i spelet:**
  * Överskrids både en axel i en boggi och boggin räknas båda som egna enheter, enligt ordalydelsen "för varje
    axel, boggi eller trippelaxel".
  * Återfall (+50 %), nedsättning och eftergift (8 §) ingår inte. Inte heller böter enligt trafikförordningen ingår.
* **Ingen avgift betyder inte att färden är tillåten.** Även överlast inom avdraget är otillåten färd.
  Transportstyrelsens broschyr *Lasta lagligt* (2026) anger att man kan drabbas av böter, se
  [utdraget](sources/lasta_lagligt_2026_utdrag.txt).

**Vägningen i spelet:** "verkligheten" är ett stickprov inom fordonsprofilens dokumenterade osäkerheter. Det gäller
tomvikt per axel, boggins fördelning, lastutrymmets läge och varje kollis massa och läge. Fördelningarna är desamma
som för analysens osäkerhetsband, och implementationen är gemensam (`perturbedSolve` i `src/analysis.ts`).
Analysen redovisar också **risken för överlast vid vägning**, det vill säga andelen Monte Carlo-stickprov där någon
känd gräns överskrids. Vågens upplösning antas vara 10 kg (spelantagande).

## Lastsäkring – förenklad kontroll (v0.12)

Transportstyrelsens *Lasta lagligt* (2026) anger att lastsäkringen ska klara en kraft framåt på minst 80 % av lastens
vikt, och bakåt och åt sidorna minst halva lastens vikt. Reglerna finns i TSFS 2017:25.

`src/physics/securing.ts` kontrollerar för varje pall och riktning:

* **Blockering:** en kontaktkedja mot vägg eller framstam, med högst 3 cm glipa och minst 5 cm överlapp.
* **Friktion:** ett *antaget* friktionstal som användaren väljer. Friktionstal är inte verifierade.
* **Tippning:** för stel kropp tippar pallen om kravet × tyngdpunktshöjden är större än halva fotavtrycket.

Kontrollen ingår inte i laglighetsbedömningen. Väggarnas hållfasthet beror på karossens certifiering, som är okänd.
Föreskriftens metoder för att dimensionera spännband är inte implementerade.

## Inte implementerat

* 4 kap. 13 § (minsta avstånd mellan fordon i fordonståg) och kombinationskontroll för fordonståg.
* 4 kap. 14 §: undantag för internationell trafik (bland annat 26 t för treaxligt motorfordon).
* Tillägg för alternativa bränslen (högst +1 t, eller +2 t vid utsläppsfri drift).
* Transportstyrelsens föreskrifter om villkor för BK4, lokala trafikföreskrifter, dispenser, tillfälliga
  begränsningar (tjäle) och krav på däckens bärförmåga.
* Beräkning av lastsäkring (se ovan).
