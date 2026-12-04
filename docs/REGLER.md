# Svenska viktregler i simulatorn

Data finns i `src/regulations/se-data.ts` och logiken i `src/regulations/evaluate.ts` (enskilt fordon) och
`src/regulations/combination.ts` (fordonståg enligt 4 kap. 13 § och UNECE R55).

## Källa och verifiering

**Primärkälla:** Trafikförordning (1998:1276) i lydelse **t.o.m. SFS 2026:1052**. Texten hämtades 2026-11-27 från
[riksdagen.se](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/trafikforordning-19981276_sfs-1998-1276/).
Ett ordagrant utdrag av 4 kap. 11–14 §§ och bilaga 1–4 finns sparat i
[`sources/trafikforordningen_4kap_bilagor_2026-11-27.txt`](sources/trafikforordningen_4kap_bilagor_2026-11-27.txt).

Testet `tests/regulations-source.test.ts` läser den sparade texten och kontrollerar automatiskt att varje rad i
bilaga 1–4, släpvagnstabellen och alla fyra rader i 4 kap. 13 § första stycket stämmer med regeldatat. Det gäller
46 + 64 + 51 + 56 + 4 rader samt släpvagnstabellen.

Alla regler har status `primary`. **När förordningen ändras** ska ett nytt utdrag sparas och regeldatat
uppdateras. Testet larmar om de två inte längre stämmer överens.

**Definitioner:** Lag (2001:559) om vägtrafikdefinitioner 2 §, ändrad t.o.m. SFS 2017:360, hämtad 2026-12-01 från
[riksdagen.se](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/lag-2001559-om-vagtrafikdefinitioner_sfs-2001-559/).
Utdraget finns i [`sources/vagtrafikdefinitioner_lag2001-559_2026-12-01.txt`](sources/vagtrafikdefinitioner_lag2001-559_2026-12-01.txt).
Lag (1972:435) om överlastavgift 1 a § hänvisar till samma definitioner.

* **Boggi:** "Två hjulaxlar på ett fordon med ett inbördes avstånd som är mindre än 2 meter."
* **Trippelaxel:** "Tre hjulaxlar på ett fordon med ett inbördes avstånd mellan den första och den tredje axeln som
  är mindre än 5 meter."

Två axlar med minst 2,0 m mellan sig (eller tre med minst 5,0 m mellan första och tredje) bildar alltså ingen boggi
(trippelaxel). Då gäller inget boggi- eller trippelaxeltryck, bara axeltrycken och bruttoviktstabellen, och
regelutvärderingen visar gruppen som en vägledande rad. Regeln infördes i v1.2.0; konstanten `AXLE_GROUP_DEFINITION`
i `se-data.ts` och den sparade källan kom i v1.4.1. `tests/regulations-source.test.ts` jämför gränserna ordagrant med texten och prövar gränsfallen
1,999/2,000 m och 4,999/5,000 m.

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
  * **Alternativt bränsle och utsläppsfri drift (v2.3.1, bilaga 1 a, c, e & bilaga 2 a):** om ett motorfordon drivs
    helt eller delvis med alternativt bränsle får gränserna i bilaga 1 a (2 axlar, 18 t), c (3 axlar, 25 t) och
    bilaga 2 a (2 axlar, 18 t) överskridas med den faktiska teknikvikten (`powertrain.alternativeFuelExtra_kg`), dock
    högst **+1 t** (eller **+2 t** vid utsläppsfri drift, `powertrain.zeroEmission: true`). Tillägget höjer inte
    villkorsgränsen 28 t (d) eller fyraxlade fordon (f/g). För CMO123 och EAO533 saknas uppgift om extra teknikvikt,
    så inget tillägg antas.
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
* **Fordonståg (4 §, v0.39):** `trainOverloadFee` (`src/game/weighing.ts`) beräknar dels en bruttoviktsavgift enligt 3 § för hela fordonstågets bruttoviktsöverlast fördelad över samtliga aktiva axlar i tåget (`4 § 1 st.`), dels summan av dragbilens och släpets respektive enskilda 2–3 §-avgifter, och tar ut det högsta beloppet (`4 § 2 st.`). Visas direkt i `Regler → Fordonståg` när tillkopplat släp överskrider tillåten tågvikt eller släpvikt.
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

## Lastsäkring (TSFS 2017:25, v0.13)

Källor, sparade i `docs/sources/`:

* Transportstyrelsens föreskrifter och allmänna råd **TSFS 2017:25** om lastsäkring
  (`tsfs_2017_25_lastsakring_utdrag_2026-11-28.txt`).
* Europeiska kommissionens **riktlinjer för bästa praxis – lastsäkring för vägtransport (2014)**, som 7 § allmänt råd
  hänvisar till (`eu_bpg_lastsakring_2014_utdrag_2026-11-28.txt`). Riktlinjerna återger formlerna ur EN 12195-1 och
  provkraven ur EN 12642.

Siffrorna i koden jämförs med källtexterna i `tests/securing-source.test.ts`.

| Regel | Källa | I appen |
| --- | --- | --- |
| 0,8 × lastens vikt framåt, 0,5 i sidled, 0,5 bakåt | TSFS 2017:25 7 § | `SECURING_REQ` |
| 0,6 i sidled vid risk för tippning | 8 § allmänt råd | tippkontroll och tippsurrning i sidled |
| Förstängning: sammanlagt fritt utrymme högst 15 cm | 16 § | blockeringskedjan mot väggen |
| Dörrar konstruerade för förstängning räknas som avgränsning | 16 § allmänt råd | bakdörrarna räknas som vägg, med okänd hållfasthet |
| Fordonsdelar som används ska klara påfrestningarna | 15 § | vägglasten jämförs med EN 12642-provkravet |
| Friktionsfaktorer; μ = 0,2 utan intyg | bilaga 1 (EN 12195-1 bilaga B) | friktionsväljaren, standard 0,2 |

**Förstängning (16 §).** Ett kolli är förstängt i en riktning om en kontaktkedja når väggen och det sammanlagda fria
utrymmet längs kedjan är högst 15 cm. Två kollin stöttar varandra om de överlappar minst 5 cm (modellval). Den kedja
som ger minst fritt utrymme används. Staplat gods räknas inte som förstängt av väggen, utom gods på bomplanet (Plan 2),
som räknas mot väggens övre del (se nedan).

**Friktion (bilaga 1).** Värdet 0,2 ska användas om ytorna inte är rena eller om materialkombinationen inte finns i
tabellen. Högre värden kräver intyg, till exempel från friktionsprov. Appen märker dem "kräver intyg".

**Tippning och rullning (8 §).** Enligt EN 12195-1 ekv. 3 är kollit tippstabilt om b > c·d. Här är b avståndet från tyngdpunkten till tippkanten och d tyngdpunktens höjd (c = 0,6 i sidled enligt 8 § allmänt råd, 0,8 framåt, 0,5 bakåt). För **rullande cylindriskt gods** (`ROLL_LY`, `COIL`, `DRUM`, v1.0.0) ger glidfriktion ensam inget rullskydd: klossning ($c_{\text{rull}} = \sqrt{2Rh - h^2}/(R - h)$) eller stålvagga ($\tan\theta$) krävs upp till 0,8 g / 0,5 g. Saknas klosshöjd (`null`) redovisas `"kan inte fastställas"`.

**Väggarnas hållfasthet (EN 12642, riktlinjerna avsnitt 2.1–2.3).** Kraften från förstängt gods, Σ m·(c − μ)·g,
jämförs med väggens provkrav s·P·g, där P är nyttolasten (för CMO123 verifierade 14 797 kg).

| Vägg | Kod L | Kod XL |
| --- | --- | --- |
| Sidoväggar | 0,3 P (skåp; gardinsidor L räknas bara som väderskydd) | 0,4 P |
| Framstam | 0,4 P, högst 5 000 daN | 0,5 P |
| Bakre vägg och dörrar | 0,25 P, högst 3 100 daN | 0,3 P |

Klassen är **okänd** som standard: CMO123:s registeruppgifter anger inte EN 12642. Då redovisas kraften med
"kan inte fastställas". Hela riktlinjernas tabell 1 (lastvikt mot en L-framstam på 5 000 daN, μ 0,15–0,60) räknas
om i testerna. Enligt riktlinjernas avsnitt 6.3 redovisas även den högsta tillåtna total- och pallvikten utan surrning
(`m_t = F_B / ((c − μ)·g)`, `m_p = m_t / (N·k)`) när karossklassen är känd (v0.24).

**Spärrbalk.** En balk direkt bakom sista raden räknas som avgränsning bakåt, på samma sätt som en vägg. Kraften
Σ m·(c − μ)·g jämförs med antal balkar × märkt kapacitet. Appen har inga typvärden för spärrbalkar, så utan angiven
kapacitet blir resultatet "kan inte fastställas".

**Låst 2-zons mellanvägg (v1.3.0, rättad i v1.4.1, märkt kapacitet i v1.5.0).** Gods som förstängs mot en mellanvägg
som är låst i sidoskenorna prövas mot mellanväggens egen kapacitet, inte mot framstammens eller bakdörrarnas provkrav.
Utan angiven märkning prövas lasten mot ett uppskattat typvärde på 800 daN (`THERMO_WALL_MODEL`): en kraft över 800 daN
blir "klarar inte" och en kraft under den "kan inte fastställas", aldrig "klarar". Sedan v1.5.0 kan användaren ange
väggens **märkta låskapacitet (daN)** i *Påbyggnad & Kaj → 2-zons Mellanvägg* (på samma sätt som spärrbalkens
kapacitet), och då prövas kraften skarpt mot det märkta värdet så att last mot väggen kan godkännas. Före v1.4.1
jämfördes kraften med framstammens provkrav (upp till 5 000 daN), så omkring 8,5 t kunde visas som säkert förstängt mot väggen.

**Bomplan, Plan 2 (v1.3.0, rättad i v1.4.1).** Gods på Plan 2 som förstängs mot en vägg räknas med i hela väggens
kraft. Enligt riktlinjerna avsnitt 6.3 prövas det övre lagret dessutom mot väggens övre del. Med jämnt fördelad
vägghållfasthet är andelen (H − h)/H, där H är invändig höjd och h bomplanets höjd. Är H okänd, som för CMO123 och
EAO533, kan andelen inte fastställas. Med spärrbalk når gods på Plan 2 inte balken utan bakdörrarnas övre del.

**Överfallssurrning (EN 12195-1 ekv. 10 och 16 enligt riktlinjerna kapitel 6).**

```
glidning:          m = n·2·μ·sin α·F_T / (g·(c − μ)·f_s)        f_s = 1,25 framåt, 1,1 i sidled och bakåt
tippning i sidled: m = 2·n·F_T·sin α / (g·(c_y·h/w − 1)·f_s)
```

* F_T är bandets förspänning (STF enligt etiketten). Riktlinjerna anger 250–500 daN som vanligt för 50 mm band.
  Appen använder 250 daN som standard.
* För deformerbart gods halveras F_T.
* Vinkeln α räknas ur lastens höjd och avståndet till surrningspunkterna, som *antas* sitta vid golvkanten.
* Tippning räknas med c_y = 0,6 och F_T = STF. Riktlinjerna räknar med c_y 0,5 och STF, eller c_y 0,6 och 0,5·LC.
  Appens val ger aldrig färre band än något av dem.
* Formlerna är kontrollerade mot riktlinjernas räkneexempel: 16,0 t i sidled och 2,0 t framåt med två band
  (ekv. 10), 8,9 och 8,1 t mot tippning (ekv. 16) och 8,2 t med grimma (ekv. 35).
* **Direktsurrning och surrningspunkter i golvet (TSFS 2017:25 15 § / EN 12640, v0.28):** `directDiagonalSliding`
  beräknar symmetrisk diagonalsurrning (även vid `μ = 0`), och `lashingPlan` kontrollerar bandkraften mot skåpets
  märkta surrningspunktskapacitet `LC_fästpunkt` (`min(LC_band, LC_fästpunkt)` för grimma). Är fästpunktens märkning
  okänd när spännband behövs redovisas `"kan inte fastställas"`.
* **Beräkningsbesked (`src/report.ts`, v0.28):** Exporterar ett läsbart svenskt planeringsunderlag med förbehåll,
  axeltryck, osäkerhetsband, lossningsförlopp och lastsäkringsplan där alla okända gränser uttryckligen skrivs ut som
  `"kan inte fastställas"`.

Kontrollen ingår inte i laglighetsbedömningen av vikterna. Den ersätter inte lastsäkringsprotokoll eller intyg enligt
11–13 §§.

## Fordonståg och koppling (4 kap. 13 § och UNECE R55, v0.25)

Implementerat i `src/regulations/combination.ts` med regeldata i `src/regulations/se-data.ts` och handräknade tester i
`tests/combination.test.ts`. Alla släpvagnsuppgifter anges av användaren i fritt läge (Regler-fliken) – inga
påhittade släpdata lagras för något fordon.

### Minsta avstånd mellan kopplade fordon (4 kap. 13 § första stycket)

Avstånd mellan dragbilens sista aktiva axel och släpvagnens första axel:

| Axelpar över kopplingen | BK1 | BK2 | BK3 | BK4 |
| --- | --- | --- | --- | --- |
| 1. Båda axlarna är enkelaxlar | 3 m | 3 m | 3 m | 3 m |
| 2. En enkelaxel och en axel i boggi eller trippelaxel | 3 m | 4 m | 4 m | 3 m |
| 3. Axlarna ingår i var sin boggi | 4 m | 4 m | 4 m | 4 m |
| 4. Boggi mot trippelaxel, eller båda i trippelaxel | 5 m | – | – | 4 m |

### Delkombinationer (4 kap. 13 § andra stycket)

Om minsta avstånd enligt första stycket underskrids (eller anges som "–") prövar `evaluateCombination` automatiskt
**varje möjlig sammanhängande kombination av axlar** inom fordonståget mot bruttoviktstabellen i bilaga 1–4. I BK1
tillämpas även bilaga 1:s särskilda släpvagnstabell (≥ 6,6 m: 34–38 t) även när dragfordonet ingår i jämförelsen,
precis enligt 4 kap. 13 § andra stycket andra meningen.

### Kopplingskrafter D, Dc och V samt stödlast S (UNECE R55, v0.25–v0.26)

* **Släpvagn:** `D = g · T · R / (T + R)` (T = dragbilens vikt, R = släpvagnens vikt i ton).
* **Släpkärra (centralaxelsläp):** `Dc = g · T · C / (T + C)` (T = dragbilens vikt inkl. S, C = summan av kärrans
  axellaster i ton).
* **Dynamisk vertikal kraft på släpkärra (V-värde, v0.26):** `V = a · max(1, X² / L²) · C` [kN] enligt UNECE R55
  bilaga 7 § 2.11.4, med `a = 1,8 m/s²` vid luftfjädring på dragbilens bakaxel och `2,4 m/s²` utan (tre-värd logik ger
  "kan inte fastställas" om fjädringstypen är okänd och kravet hamnar mellan 1,8- och 2,4-värdet).
* **Vertikal stödlast S och hävstångsverkan på dragbilen:** prövas mot `coupling.maxVertical_kg`, och
  `analyzeWithCouplingLoad` (`src/analysis.ts`) räknar om dragbilens axeltryck med punktlasten S vid dragkrokens läge
  (saknas kopplingsläget returneras "kan inte fastställas"). I `evaluateCombination` undviks dubbelräkning av stödlasten
  `S` i `allAxles`, släpaxlar sorteras parvis med sina laster och **teknisk maxvikt för släpkärra**
  (`coupling.maxCenterAxleTrailer_kg`, t.ex. verifierade **24 000 kg** för CMO123 i profilrevision 4) prövas separat när
  släptypen är släpkärra (v0.39).
* Saknas en teknisk uppgift i dragbilens profil (t.ex. D-värde på EAO533) blir kontrollen **"kan inte fastställas"**,
  aldrig ett falskt godkännande.
* **Vändskivans D-värde (UNECE R55 § 2.6.1, v2.0.0):** För dragbil med vändskiva och påhängsvagn/HCT räknas
  `D = g · 0,6 · T · R / (T + R − U)` (`requiredFifthWheelDValue_kN` i `src/regulations/combination.ts`), där `T` är dragbilens vikt inkl. vändskivelast `U`, `R` är det dragna ekipagets totala massa och `U` är vertikal kingpin-last.

## Längd-, HCT- och > 64 t-bestämmelser (TrF 4 kap. 15–17 f §§, TSFS 2025:17, TSFS 2026:74 & TSFS 2018:40, v2.0.0–v2.0.1)

* **Ordagranna primärkällor i `docs/sources/`:**
  * **Trafikförordning (1998:1276) 4 kap. 15–17 f §§** sparat i [`sources/trafikforordningen_4kap_langd_utdrag_2026-12-02.txt`](sources/trafikforordningen_4kap_langd_utdrag_2026-12-02.txt).
  * **TSFS 2025:17** (1–46 §§ + Bilaga 1, ikraft 2025-04-15; ersatte TSFS 2023:42) sparat ordagrant från Transportstyrelsens PDF i [`sources/tsfs_2025_17_hct_utdrag_2026-12-02.txt`](sources/tsfs_2025_17_hct_utdrag_2026-12-02.txt).
  * **TSFS 2026:74** (ändring av 11 § skyltning *"Långt fordonståg"* / *"34 m EMS2"*, ikraft 2026-07-14) sparat ordagrant i [`sources/tsfs_2026_74_skylt_utdrag_2026-12-02.txt`](sources/tsfs_2026_74_skylt_utdrag_2026-12-02.txt).
  * **TSFS 2018:40** (konsoliderad t.o.m. TSFS 2023:44, tekniska krav för fordonståg > 64 t och ≤ 25,25 m) sparat ordagrant i [`sources/tsfs_2018_40_over64t_utdrag_2026-12-02.txt`](sources/tsfs_2018_40_over64t_utdrag_2026-12-02.txt).
  * Samtliga gränsvärden i `src/regulations/hct.ts` kontrolleras automatiskt mot de ordagranna källutdragen i `tests/hct-regulations-source.test.ts`.
* **Längd-, bredd- och vändcirkelgränser (`TRF_LENGTH_LIMITS`):**
  * **Allmän väg (`'public_road'`):** grundgräns **24,0 m** (4 kap. 17 § första meningen) och modulsystem **25,25 m** på **alla allmänna vägar** (inget utpekat vägnät krävs!) när villkoren 17 § 1–11 uppfylls: motorfordon ≤ **12,0 m** (17 § 2), släpvagn utom påhängsvagn ≤ **12,0 m** (17 § 3), kingpin → bakkant ≤ **12,0 m** (17 § 4), kingpin → framkant ≤ **2,04 m** (17 § 5), sammanlagd lastlängd ≤ **21,86 m** (17 § 6) och ytteravstånd ≤ **22,90 m** (17 § 7, båda villkorade av totallängd `> 24,0 m`).
  * **Utpekat HCT-vägnät (`'hct_345m'`):** upp till **34,5 m** enligt 4 kap. 17 f § (sammanlagd lastlängd ≤ **29,25 m**, 17 f § 5; kingpin → bakkant ≤ 12,0 m; framkant ≤ 2,04 m).
  * **Lokal trafikföreskrift (`'local_max_24m'`):** t.ex. Älvbrons spelpremiss (max 24 m) separerad från själva bärighetsklassen **BK2** (som enbart styr axel-/boggigränser och bilaga 2 bruttovikt).
  * **Bredd (4 kap. 15 §, 17 § 8–9, 17 f § 6–7):** upp till **2,55 m** generellt i `> 24 m` modulsystem; **2,56–2,60 m** kräver explicit egenskap `isTemperatureControlled: true` (saknad uppgift ger `'indeterminate'`, `false` ger `'over'`).
  * **Vändcirkel (4 kap. 17 § 10):** **12,50 m yttre / ≥ 5,30 m inre radie** prövas enbart på varje ingående **motordrivet fordon** (`motorVehiclePassesTrf17_10`). Tågets flerledade svepbredd visas enbart informativt utan lagstatus.
* **TSFS 2025:17 (> 25,25 m fordonståg):** godkända kombinationer är **A-dubbel**, **AB-dubbel**, **B-dubbel** (link ≤ 12,0 m), **C-dubbel** och **Nordisk kombination**. `evaluateHct` prövar axelantal (5 §: lastbil ≥ 3, släp ≥ 2), styrbar axel ≤ 40 km/h (6 §), ESC (7 §), EBS (9 §), skyltning (11 § + TSFS 2026:74), bruttovikt > 64 t (12 §: ≥ 2 drivaxlar & ≥ 310 kW), fordonsgeometri för A-dubbel (13–17 §§), AB-dubbel (24–26 §§), B-dubbel (32–35 §§), C-dubbel (38–40 §§) samt kopplingsklasser/D-/Dc-/V-krav (18–22, 28–29, 37, 42, 44–46 §§). Saknad fordonsuppgift ger `'indeterminate'`.
  * *Tolkningsnot om 12 § (ägarbeslut 2026-12-04):* 4 § hänvisar till 12–23 §§ under A-dubbel, men 12 § står under egen rubrik *Bruttovikt över 64 ton* före A-dubbelavsnittet och talar allmänt om *"lastbilen"*. Simulatorn tillämpar därför 12 § konservativt på samtliga HCT-fordonståg > 25,25 m över 64 t (inkl. nordisk kombination).
* **TSFS 2018:40 (> 64 t och ≤ 25,25 m fordonståg):** `evaluateHct` prövar vältstabilitet ≥ 3,5 m/s² / 19,6° (7 §), RWA ≤ 2,4 vid 80 km/h (8 §), parkeringsbroms i 12 % (10 §), motoreffekt 5 kW/t t.o.m. 44 t + 2 kW/t 44–64 t (13 §) samt ≥ 20 % av tågvikten på drivaxlarna eller backstartsintyg (EU) 1230/2012 (14 § — för 6×2 `CMO123` vid 65 t blir drivaxelkvoten ≤ 17,7 %, vilket ger minst `'indeterminate'`).
* **Släpets bruttovikt på väg, BK1 släpvagnstabell, dollyboggi & full överlastavgift (`Lag (2001:559) 2 §`, `TrF 4 kap. 12 §`, `Lag (1972:435) 2–5 §§`):**
  * Enligt lag (2001:559) 2 § räknas både påhängsvagnens och släpkärrans (centralaxelsläpets) juridiska bruttovikt på väg i `evaluate.ts` och `combination.ts` som summan av lasterna via fordonets egna hjulaxlar (v2.3.1), medan kingpin-lasten `U` resp. stödlasten `S` bärs av dragbil/dolly och ingår i tågvikten.
  * I BK1 tillämpas bilaga 1:s särskilda släpvagnstabell (≥ 6,6 m → max 38 t vid ≥ 7,8 m) i stället för huvudtabellen i både `evaluate.ts` och `combination.ts` (`trailerGrossTableLimit`, rättad v2.3.1), medan delkombinationer enligt 4 kap. 13 § 2 st. fortfarande använder `combinationSubLimit`.
  * `evaluateMultiUnitCombination` prövar samtliga enskilda axlar och axelgrupper (inkl. 2-axlig dollyboggi mot `BOGIE_BANDS`) samt flaggar negativ kopplingslast (`U < 0`) som `'over'`.
  * `fullTrainOverloadFee` (`src/game/weighing.ts`) beräknar 2 § (axel/boggi/trippel över dragbil, dolly och alla släp med en enda 2 000 kr grundavgift), 4 § 1 st. (fordonståg med bevarat 3 §-avdrag över verkliga hjulaxlar — exkl. dragöglan `K`), 4 § 2 st. (summa per ingående fordon) och tar det högsta beloppet enligt 5 §.

## Inte implementerat

* Verifierade släpvagnsprofiler för specifika registrerade släpfordon (kombinationskontrollen enligt 4 kap. 13 §, bilaga 1:s släpvagnstabell, D/Dc/V, `maxCenterAxleTrailer_kg` och 4 § överlastavgift finns för användarangivna släpdata, och fyra lastbara antagna typsläp med tydlig `estimated`-proveniens finns i v1.0.0 vid Kajport B och i provkörningen).
* 4 kap. 14 §: undantag för internationell trafik (bland annat 26 t för treaxligt motorfordon).
* Transportstyrelsens föreskrifter om villkor för BK4, lokala trafikföreskrifter, dispenser, tillfälliga
  begränsningar (tjäle) och krav på däckens bärförmåga.
* Mellanliggande spärrbalkar mellan rader i 3D och formellt lastsäkringsintyg enligt 11–13 §§ (grimma framåt,
  symmetrisk direktsurrning, 15 § surrningspunktskontroll och textrapport finns sedan v0.25–v0.28).
