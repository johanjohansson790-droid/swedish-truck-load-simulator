# Fysikmodell

Fysikmotorn (`src/physics/`) är fristående från gränssnitt, fordonsdatabas och regelverk. Den arbetar i SI-enheter
(kg, m, N) och omvandlar till kg/ton/mm först i presentationen.

## Koordinatsystem

| Axel | Riktning | Nollpunkt |
|---|---|---|
| x | positiv **bakåt** | framaxelns (A1) centrum |
| y | positiv åt **vänster** (förarsidan) | fordonets centrumlinje |
| z | positiv uppåt | marken |

Lastutrymmets koordinater (u, v, w) mäts från framstammen, vänster innervägg och golvet:
`x = framstam + u`, `y = B/2 − v`, `z = golvhöjd + w`.

Varje last omvandlas till en punktkraft `F = m · g` (g = 9,80665 m/s²) i kollits tyngdpunkt.

## Jämviktsvillkor

För en stel fordonsenhet med axelreaktioner Rᵢ på xᵢ och laster Fⱼ på xⱼ:

```
(1) Kraftjämvikt:   Σ Rᵢ = Σ Fⱼ = W
(2) Momentjämvikt:  Σ Rᵢ · xᵢ = Σ Fⱼ · xⱼ = M
```

Med två axlar är systemet statiskt bestämt:

```
R_bak  = W · x_G / L        (x_G = M / W, L = axelavstånd)
R_fram = W − R_bak
```

## Treaxligt fordon – statiskt obestämt

Med tre axlar finns tre obekanta men bara två ekvationer. Den inbördes fördelningen i boggin bestäms av fjädringen
(luftbälgstryck, mekanisk balansering, fjäderstyvhet), **inte** av statiken. Motorn kräver därför en explicit,
kalibrerbar fördelningsmodell. Ingen fördelning antas automatiskt.

### Gruppmodell (`kind: 'groups'`)

Axlarna delas i en främre och en bakre stödgrupp. Varje grupp har andelar sₖ (Σ sₖ = 1). Gruppens effektiva
belastningscentrum:

```
x_eff = Σ sₖ · xₖ
```

Med de två effektiva centra är systemet åter bestämt:

```
R_bakgrupp  = (M − W · x_eff,fram) / (x_eff,bak − x_eff,fram)
R_framgrupp = W − R_bakgrupp
Rₖ          = sₖ · R_grupp
```

`x_eff,bak − x_eff,fram` redovisas som **teoretiskt axelavstånd**.

Fördelningsmodeller:

* `fixed`: konstanta andelar.
* `table`: andelar som funktion av gruppens last (linjär interpolation). Det gör systemet olinjärt, så det löses
  med fixpunktsiteration: R → s(R) → R … Efter 20 iterationer används dämpning 0,5. Konvergenskravet är |ΔR| < 10⁻⁶ N
  och en andelsändring < 10⁻¹². Om lösningen inte konvergerar rapporteras ett fel.

Grund för andelarna (`shareBasis`), se även nedan:

* `increment`: andelarna gäller lasttillskottet utöver den uppmätta tomvikten. Tomvikterna per axel används exakt
  som de uppmätts. Det passar fjädring med fast förhållande.
* `total`: andelarna gäller gruppens totala last. Det passar ECU-styrd luftfjädring med tryckreglering.

### Elastisk modell (`kind: 'elastic'`)

Stel ram på linjära fjädrar: Rᵢ = kᵢ (w + θ xᵢ). Med (1)–(2) blir det ett 2×2-system i w och θ. Om en axel skulle
få dragkraft (Rᵢ < 0) tas den bort (aktiv-mängd-metod), och systemet löses om. Modellen fungerar för godtyckligt
antal axlar, till exempel för framtida släpvagnar.

### Total-basis med uppmätt tomvikt

För `shareBasis: 'total'` (t.ex. luftfjädring som reglerar boggins fördelning efter last, CMO123) gäller
andelarna **hela** grupplasten. Lösaren fördelar tomvikt och last tillsammans,
`R_allt = fördela([tomvikt, last…])`. Uppmätt tomvikt bevaras genom en självbalanserande restterm:

```
R = R_allt + (R_tom,uppmätt − R_tom,modell)
```

Resttermen summerar till noll (kraft och moment). Den är liten när tabellen stämmer med den uppmätta
fördelningen vid tomvikt (CMO123: < 4 kg).

## Tomvikt

Tomviktens tyngdpunkt härleds ur tomvikterna per axel: `x_tom = Σ Tᵢ xᵢ / Σ Tᵢ`. Om lyftkonfigurationen är samma
som vid tomviktsbestämningen används de uppmätta tomvikterna direkt. Annars, till exempel med lyft stödaxel,
fördelas tomvikten om statiskt som en punktlast. Det fungerar eftersom tomvikten innehåller den lyfta axelns egen
massa, som efter lyftet bärs av ramen vid samma x.

## Upplyft stödaxel och lastöverföring

En lyft axel får andelen 0, och resterande andelar normaliseras. För EAO533 flyttas boggins effektiva centrum då
från 5 242 mm till 4 700 mm. Det **avlastar framaxeln** och belastar drivaxeln. `liftTransfer()` och gränssnittet
redovisar ändringen per axel. Summan av ändringarna är noll (testat).

## Lateral fördelning (uppskattning)

För varje axel beräknas sidomomentet `Mᵢ = Σⱼ cᵢⱼ Fⱼ yⱼ`, där cᵢⱼ är lastens influenskoefficient på axeln, alltså
den andel av lasten j som axel i bär. Hjulsidornas laster blir:

```
Vänster = Rᵢ/2 + Mᵢ/sᵢ      Höger = Rᵢ/2 − Mᵢ/sᵢ      (sᵢ = spårvidd)
```

**Antagande:** varje lasts sidomoment tas av axlarna i samma proportion som dess vertikallast. Ramens
vridstyvhet och fjädringens rollstyvhet påverkar den verkliga fördelningen, så värdena är uppskattningar. Om
spårvidden saknas beräknas ingen vänster/höger-fördelning för axeln. Negativ hjullast flaggas som hjullyft.

## Kvasistatiska fall (förberett för dynamik)

Lutning θ och longitudinell acceleration aₓ (bromsning negativ) ger normalkraften `m g cos θ` och en
längskraft `m (g sin θ + aₓ)` på höjden z. Momentet kring marklinjen motsvarar en förskjutning:

```
Δx = z · (g sin θ + aₓ) / (g cos θ)        Δy = −z · a_y / (g cos θ)
```

Tomvikten får samma behandling. Den uppmätta tomviktsfördelningen behålls, och endast lastöverföringen adderas.
Funktionen är **inte validerad** mot verkliga mätningar och påverkar inte laglighetsbedömningen.

## Fysikaliskt orimliga fall

* Negativ axelreaktion (tyngdpunkten bakom bakre stöd, eller framför främre) ger felet `NEGATIVE_REACTION`, och
  resultatet markeras ogiltigt. Ingen laglighetsbedömning görs.
* Negativ hjullast ger felet `WHEEL_LIFT`.
* Ogiltiga indata (NaN, negativa massor, andelar ≠ 1, okända axlar, lyft av icke lyftbar axel) ger
  `PhysicsInputError`. Inga tysta standardvärden används.

## Osäkerhet

`src/analysis.ts` beräknar ett osäkerhetsband per axel på två sätt:

1. Boggiandelens ytterlägen (± `shareUncertainty`), deterministiskt.
2. Monte Carlo (200 stickprov, frö 20141, likformiga fördelningar): tomvikt per axel ± proveniensens osäkerhet,
   axelpositioner ± 10 mm, lastmassor ± 2 %, lastpositioner ± 30 mm. Från stickproven används 2,5- och
   97,5-percentilerna.

Bandet är enveloppen av båda. Regelkontrollen markerar "nära gräns" om bandets övre kant passerar gränsen.

**Bruttovikt:** bruttovikten är en summa av oberoende termer, nämligen tomvikt per axel och varje kollis massa.
Därför beräknas dess 95 %-intervall analytiskt, med samma fördelningar som Monte Carlo-analysen:

```
σ² = Σ_axlar u_i²/3 + Σ_kollin (f · m_j)²/3        (likformig ±u har varians u²/3)
bruttovikt = nominell ± 1,96 σ
```

För grundscenariot gäller σ² = 3·300²/3 + 13·18²/3 = 91 404 kg², vilket ger ±592,6 kg. Fram till v0.2 summerades
osäkerheterna linjärt (värsta fall, ±1 134 kg). Det var inkonsekvent med axlarnas 95 %-intervall.

## Lastkapacitet längs flaket (`src/capacity.ts`)

Frågan är hur mycket mer last (kg) som får plats med tyngdpunkten på en viss position u innan någon gräns nås.

För fast boggiandel är alla axellaster linjära i en tillskottslast m vid x = framstam + u:

```
R_i(m) = R_i(0) + k_i(x) · m        k_A1 = 1 − x/x_eff,  k_boggi = x/x_eff,  k_A2 = s·x/x_eff,  k_A3 = (1−s)·x/x_eff,  k_brutto = 1
```

1. Varje gräns ger en övre gräns: `m_i = (gräns_i − värde_i) / k_i` om k_i > 0. En axel som avlastas
   (k_i < 0) får inte bli negativ: `m ≤ R_i / |k_i|`.
2. `m_lin = min m_i` är en övre gräns. Gränser kan bara bli strängare när lasten ökar: villkoret
   "ingen axel över 9,5 t" kan upphöra att gälla, men aldrig börja gälla av att last läggs till.
3. Resultatet verifieras med fullständig utvärdering (fysikmotor + regelverk) vid m_lin/4, m_lin/2, 3m_lin/4 och
   m_lin. Om någon punkt inte är tillåten söks gränsen exakt med intervallhalvering (1 kg). Det fångar också
   lastberoende boggifördelning (tabellmodell), som inte är linjär.

"Tillåten" betyder att ingen juridisk gräns och ingen *känd* teknisk gräns överskrids eller är "kan inte
fastställas". Tekniska gränser som saknas redovisas men begränsar inte. Beräkningen avser nominella värden och en
punktlast mitt i bredd, och tar inte hänsyn till om golvytan är ledig.

**Exempel (handräknat, testat), EAO533 med dubbelmontage och luftfjädring, 13 pallar:**

| u | Kapacitet | Begränsas av |
|---|---|---|
| 0 (framstam, x = 1,045) | 704,2 / (1 − 1,045/5,242) = **879 kg** | A1 10 t |
| 2,53–7,26 m | 27 000 − 24 785 = **2 215 kg** | totalvikt 27 t (teknisk) |
| 7,4 (bakkant, x = 8,445) | 3 510,8 / (8,445/5,242) = **2 179 kg** | boggi 19 t |

## Åtgärdsförslag: flytta hela lasten (`src/remedy.ts`)

Alla lastade, olåsta kollin flyttas lika mycket, Δ, inom det lediga utrymmet (från −främre lucka till +bakre
lucka). Varje Δ i hela cm utvärderas med fysikmotor och regelverk på nominella värden. Ett Δ är tillåtet om ingen
juridisk gräns och ingen känd teknisk gräns överskrids eller är "kan inte fastställas". Resultatet anger:

* **minsta förflyttning**: närmaste tillåtna Δ, och det sammanhängande tillåtna intervallet runt det,
* **rekommenderat läge**: Δ i intervallet med störst minsta relativa marginal till axel- och gruppgränser
  (bruttovikt ingår inte, den påverkas inte av placering),
* **konservativt krav**: minsta Δ om framstammen sitter `u_front` längre fram (lasten u_front närmare A1),
* **avlastning**: när en bruttoviktsgräns är överskriden hjälper ingen förflyttning. Då anges antal kg att lasta av.

Exempel, handräknat: A1 ≤ 8 000 kg kräver `x_last ≥ x_eff · (1 − (8 000 − 5 800)/11 700) = 4,2563 m`. Från
3,6758 m blir det Δ ≥ 0,5806 m, alltså **59 cm**. Juridisk boggi ≤ 18 000 kg kräver A1 ≥ 6 785 kg, vilket ger
Δ ≤ 1,1249 m, alltså **112 cm**.

## Systematisk och slumpmässig lägesosäkerhet

Monte Carlo-analysen varierar varje kollis läge oberoende (±30 mm). Dessutom varieras lastutrymmets läge
(framaxel → framstam, ±u_front) **en gång per stickprov för alla kollin**. Ett fel i framstammens läge flyttar ju
hela lasten. För 11,7 t ger ±100 mm ungefär ±223 kg på A1, betydligt mer än oberoende fel per pall.

## Lossningsförlopp (`src/unloading.ts`)

För varje lossningsstopp k (stigande) analyseras lasten som är kvar: kollin utan stopp, och kollin med stopp
större än k. När bakre rader lossas flyttas lastens tyngdpunkt framåt. Framaxelns andel `1 − x_G/x_eff` ökar då,
och A1 kan bli tyngre trots att bruttovikten minskar. Exempel (13 pallar, stopp rad för rad bakifrån):
A1 = 9 296 kg vid avgång, 9 502 kg efter stopp 1 och 9 504 kg efter stopp 2. För varje steg prövas också om
lyftbara axlar kan lyftas lagligt.

## Väglag, start i backe, stoppsträcka och kurvgräns (`src/physics/road.ts`, v0.13)

Friktionstalen för vägbanan är **uppskattade typvärden**: torr asfalt 0,8, våt 0,5, packad snö 0,25 och is 0,1.
Verkligt grepp varierar med däck, mönsterdjup, temperatur, fart och vattenfilm. Värdena påverkar aldrig
laglighetsbedömningen.

**Start i uppförsbacke.** Den största lutningen θ där drivhjulens grepp räcker för att starta:

```
μ_väg · N_driv(θ) ≥ m · (sin θ + C_rr · cos θ)
```

* N_driv(θ) tas från fysikmotorns kvasistatiska fall med lutningen θ. Där ingår cos θ och lastöverföringen bakåt från
  tyngdpunktens höjd.
* Lutningen söks med bisektion. Effekten och utväxlingen antas räcka (krypfart).
* Om fysikmotorn inte hittar någon giltig lösning, till exempel för att framaxeln avlastas helt i en brant backe,
  redovisas det som gräns: "en axel avlastas helt".
* Jämförelsen med stödaxeln upplyft visar dragkraftshjälpen och om drivaxeln då blir överlastad.

Kontroll: på is med tom CMO123 ger formeln utan lastöverföring sin θ ≈ μ·andel − C_rr. Med lastöverföringen blir
lutningen något större, eftersom drivaxeln sitter bakom tyngdpunkten. Vid den beräknade lutningen är drivkraft minus
backmotstånd ≈ 0.

**Stoppsträcka.** `s = v·t_r + v²/(2·μ·g)`, med reaktionstiden 1,0 s (uppskattad). Ideala bromsar (alla hjul vid
friktionsgränsen) ger en **nedre** gräns för stoppsträckan. Exempel: 80 km/h på torr asfalt ger 22,2 + 31,5 = 53,7 m.

**Högsta fart i kurva.** `v = √(a·R)` för tre gränser. Den lägsta styr:

* sladd, med a = μ_väg·g
* tippning, med stel kropp ur `stability.ts` (en övre gräns)
* osäkrat gods på flaket: det glider vid μ·g, eller tippar vid g·b/d. Gods som är förstängt i sidled eller surrat
  räknas inte.

## Lastsäkring och surrning (`src/physics/securing.ts`, `src/physics/lashing.ts`, v0.13)

Reglerna och källorna beskrivs i [REGLER.md](REGLER.md#lastsäkring-tsfs-201725-v013).

* **Förstängning:** blockeringskedjan räknas som kortaste väg i en kontaktgraf. Kanterna är fria avstånd mellan
  kollin med minst 5 cm överlapp, och startvärdet är avståndet till väggen. Ett kolli är förstängt om summan är
  högst 0,15 m.
* **Rader för surrning:** golvkollin vars längder längs flaket överlappar minst halva det kortare kollit bildar en
  tvärgående rad. Staplat gods följer raden under.
* **Band per rad:** för varje riktning räknas massan av kollin som varken är förstängda eller hålls av friktionen.
  Antalet band tas ur ekv. 10 och avrundas uppåt. Samma band verkar i alla riktningar, så raden får det största
  antalet.
* **Tippning i sidled:** räknas per kolli med ekv. 16. Här är h/w = d/b, det vill säga tyngdpunktens höjd delad med
  kortaste hävarmen till tippkanten. För en tyngdpunkt i mitten är det samma sak som h/w.
* **Formsluten last utan surrning (v0.24–v0.26):** `formFitCapacity` räknar enligt EU-riktlinjerna avsnitt 6.3 ut högsta
  tillåtna totalvikt `m_t = F_B / ((c − μ)·g)` i varje riktning och högsta pallvikt `m_p = m_t / (N·k)` vid jämn
  fördelning mot EN 12642-väggar. `stackedFormFitCapacity` (v0.26) prövar tvålagers pallstaplar i två steg enligt
  avsnitt 6.3 sista stycket: dels det övre lagret separat mot mellanfriktionen och väggens övre del, dels hela
  tvåpallsstapeln mot golvfriktionen. Är karossklassen eller nyttolasten okänd returneras null ("kan inte fastställas").
* **Samverkan mellan överfallssurrning och grimma samt dubbel tippkontroll (v0.26):** `combinedForwardSliding` och
  `lashingPlan` låter befintliga överfallssurrningar bidra med sin framåtfriktion (ekv. 10) så att grimman (ekv. 35)
  endast dimensioneras för återstående massa framåt enligt avsnitt 6.2.4 (`2,0 + 8,2 = 10,2 t`). När bandets LC anges
  prövar `topOverTippingDual` både `c_y = 0,5` med `F_T = STF` och `c_y = 0,6` med `F_T = 0,5·LC` enligt avsnitt 6.2.6.
* **Direktsurrning och surrningspunkternas hållfasthet (v0.28):** `directDiagonalSliding` beräknar glidkapaciteten för
  symmetriska diagonalpar `m = 2·pairs·F_R·(μ·f_μ·sin α + cos α·cos β) / (g·(c − μ·f_μ·c_z))` med
  `F_R = min(LC_band, LC_fästpunkt)`, vilket även fungerar vid `μ = 0`. `lashingPlan` prövar surrningspunkternas
  kapacitet i golvet enligt TSFS 2017:25 15 § och EN 12640 (`anchorCheck`): för grimma takas `F_R` till
  `min(LC_band, LC_fästpunkt)`, för överfallssurrning jämförs fästpunktskraften (`F_T` eller `0,5·LC` vid tippsurrning)
  med fästpunktens `LC`, och saknas fästpunktens märkning blir `ok = null` ("kan inte fastställas").
* **Provbromsning och provsväng** (`slideForward`, `slideSideways`) är illustrationer. Kollin som kräver säkring eller
  har tipprisk och inte är surrade glider tills de tar emot ett annat kolli eller väggen.

## Backe, friktionscirkel och kombinerade fall (v0.15)

**Stoppsträcka i backe.** a = g·(μ·cos θ − sin θ) nedför och g·(μ·cos θ + sin θ) uppför. Om a ≤ 0 kan bilen inte
stanna på greppet.

**Inbromsning i kurva.** Däcken ger högst μ·g sammanlagt (friktionscirkeln). Med a_y = v²/R återstår
√((μg)² − a_y²) för inbromsning.

**Kombinerat fall.** Fysikmotorn tar a_x och a_y samtidigt. Sidomomentet fördelas på axlarna efter deras
vertikallast, och den ändras av lastöverföringen vid inbromsning. Fallet är därför inte linjärt i (a_x, a_y), men
axellasterna blir desamma som vid bara inbromsning. Det kontrolleras i `tests/road.test.ts`.

**Grimma framåt** (EN 12195-1 ekv. 35):

```
m = 2·n·F_R·(μ·f_μ·sin α + cos α·cos β) / (g·(c_x − μ·f_μ))
```

Här är F_R = LC och f_μ = 0,75. Geometrin är antagen: grimman ligger an mot radens framsida på halva höjden och fästs
i golvkanten vid sidoväggarna, en radlängd bakåt. Då blir α = atan((h/2)/√(L² + s²)) och β = atan(s/L), där s är
sidoglipan.

## Fordonsdata för dynamiken (v0.16)

Uppgifterna finns inte i registret. Profilen har fältet `dynamics` (krängvinkel per g, krängaxelns höjd och
bromsfördelning) och `powertrain.engineBrake_kW`. Saknas en uppgift blir resultatet null, och appen visar "kan inte
fastställas".

* **Motorbroms och bromsvärme:** `downhillHoldSpeed`, v = P / (m·g·(sin θ − C_rr·cos θ)). Luftmotståndet ingår inte,
  så det är en nedre gräns. `downhillAuxBrakeHold` (v0.24) kontrollerar dessutom att drivaxelns grepp
  μ_väg·N_driv(−θ)·g räcker i nedförsbacken (där last flyttas framåt och avlastar drivaxeln), eftersom motorbroms och
  retarder bara verkar på drivande axlar. `downhillBrakePower` (v0.25) beräknar det kontinuerliga bromseffektbehovet i
  en given lutning och fart (både konservativt och med luftmotstånd), hur mycket hjälpbromsen täcker inom drivaxelns
  grepp, återstående värmeeffekt på färdbromsarna (`serviceBrake_kW`) samt den totala värmeenergin
  `serviceEnergy_MJ = serviceBrake_kW · L / v` över backlängden L.
* **Jämviktsfart i uppförsbacke och transportenergi (v0.24–v0.26):** `uphillBalanceSpeed` löser min(η·P/v,
  μ_väg·N_driv(θ)·g) = m·g·(sin θ + C_rr·cos θ) + ½·ρ·C_d·A·v² upp till fartspärren 90 km/h, där P och frontarean
  A = bredd × höjd tas ur fordonsprofilen (saknas någon uppgift blir resultatet null). `cruiseEnergyBudget` (v0.26)
  redovisar rull-, luft- och lutningsmotstånd [N], effekt på hjul/motor [kW] samt mekaniskt arbete per mil [MJ och kWh]
  utan motorspecifika bränsleantaganden, och `roadWearEsal` beräknar relativt vägslitage enligt AASHO:s
  fjärdepotensregel `Σ (N_i / 10 t)⁴`.
* **Krängning:** `rolloverWithRoll`. Tyngdpunkten flyttas (h − h_r)·φ utåt, där φ = R_φ·a_y/g.

## 3D-tröghetstensor, 4-DOF chassi och tvåvägs lastfysik (v0.29)

Tre samverkande moduler (`src/physics/inertia.ts`, `src/physics/cargoDynamics.ts` och `src/physics/drive.ts`) kopplar
ihop hur lastens 3D-placering direkt styr fordonets dynamik i realtid (uppskattade chassi- och däckparametrar för
tunga 22,5"-skåpbilar enligt UMTRI/Gillespie; påverkar aldrig laglighetskontrollen):

* **3D-tröghetstensor (`computeMassProperties`):** Med Steiners sats (parallellaxelsatsen) summeras tom bil och varje
  placerat kolli (`I = m·(a²+b²)/12 + m·d²`) till girtröghetsmoment `I_zz`, krängningströghetsmoment `I_xx` (kring
  krängaxeln `z_r`) och nigningströghetsmoment `I_yy`. Polaritetskvoten `κ_z = I_zz / (M·a·b)` skiljer koncentrerad
  mittlast (`κ_z < 0,95`) från utspridd hantellast (`κ_z > 1,10`).
* **Krängningspendel och styrbalans (`computeHandlingMetrics`):** Gravitationsavstyvningen `k_φ,eff = k_φ − M·g·h_s`
  ger egenfrekvensen `f_φ = (1/2π)·√(k_φ,eff / I_xx)`, dämpkvoten `ζ_φ`, dynamisk krängningsgradient `R_φ`, statisk
  snedlutning `φ_0 = M·g·y_G / k_φ,eff` och dynamisk undanmanöver-översläng. Däckens lastkänslighet
  `C_α(N) = c_0·N·g·(1 − λ·N/N_ref)` ger SAE J670-understyrningsgradienten `K_us = W_f/C_αf − W_r/C_αr` [°/g].
* **4-DOF realtids-chassidynamik (`stepDrive` med `chassis`):**
  * 2-DOF sidodynamik (`v_y`, girhastighet `r`) med Fiala/tanh-däckkrafter, lastkänslighet över vänster/höger hjul,
    friktionsellips per axel, boggiskrubb, äkta driftvinkel `β` och fungerande motstyrning (mjukt blandad mot exakt
    Ackermann vid krypfart `< 1,5 m/s` och backning).
  * 2:a ordningens krängnings- och nigningsoscillatorer (`φ, φ̇, θ, θ̇`) som ger live 4/6-hjulslaster, hjullyft när
    inre hjulet når 0 kg och dynamisk tippning vid undanmanöver-översläng.
  * 12-stegs automatlåda (I-Shift-modell med nedväxling vid VEB+ och varvtalsberoende motorbromskurva) samt termisk
    färdbromsmodell (`brakeTemp_C`) med linjär bromsfading från 320 °C ned mot 55 % vid 650 °C.
* **Tvåvägskopplad lastfysik i skåpet (`stepCargoDyn`):** Varje osurrat kolli accelererar på skåpets lutande golv
  (`a_v = a_y·cos φ + g·sin φ`, `a_u = a_x − g·sin θ`) mot golvfriktionen `μ·g_n`, kolliderar med grannkollin och
  väggar, och höga kollin tippar fysiskt över när `|a_v| > g_n·b/d`. Väggsmällar skickar en krängnings-/nigningsimpuls
  `J = m·Δv·h_c` tillbaka in i chassit, och all glidning/tippning uppdaterar fordonets tyngdpunkt `(Δx_G, Δy_G)` i
  realtid.

## Vätskeskvalp (Housner), ESC/RSP/ASR/ABS och körbar backlutning (v0.30)

* **Housners mekaniska skvalpmodell & fri-yta-effekt (`src/physics/slosh.ts`):** För delvis fyllda vätsketankar utan
  skvalpskott (t.ex. 1 000 l IBC-tank med `0,05 < fill < 0,98`) beräknas den statiska fri-yta-effekten
  `Δz_fs = B_t²/(12·h_f)` (bidrag på ekipaget `Σ(m_liq·Δz_fs)/M_tot`) samt den dynamiska 1:a konvektiva skvalpmoden
  enligt Housner (1963) / NASA SP-106:
  * Egenfrekvens `ω_1 = √((π·g / B_t)·tanh(π·h_f / B_t))` (≈ `0,88 Hz` i sidled för 60 % fylld 1 000 l IBC).
  * Konvektiv massa `m_1 = m_liq · (8/π³)·(B_t / h_f)·tanh(π·h_f / B_t)` med låg viskös dämpning `ζ = 0,06`.
  * I realtid (`stepSloshSystem`) integreras skvalposcillatorn i sid- och längsled och återför både förskjuten
    tyngdpunkt `(Δx_G, Δy_G)` och direkt dynamiskt väggmoment `(rollTorque_Nm, pitchTorque_Nm)` in i 4-DOF-chassit.
    Vid `≥ 98 %` fyllnad (eller `≤ 5 %`) begränsas den fria ytan till noll.
* **Elektroniska stödsystem (`stepDrive`, `escEnabled`):**
  * **RSP (Roll Stability Program):** prediktiv kontroll på krängning, krängningshastighet och sidoacceleration. Strypning
    av gaspådrag, progressiv färdbroms och hård ytterframhjulsbromsning som mättar framaxelns friktionscirkel
    längsgående (kontrollerad understyrning + öppnad kurvradie) innan tippgränsen nås.
  * **ESC (antisladd):** korrigerar girhastighetsfel `r − r_ref` med selektivt bromsgirmoment `M_ESC`.
  * **ASR (antispinn):** begränsar drivkraften till `0,94·F_grepp` för att förhindra hjulspinn på halt underlag.
  * **ABS:** flaggar aktiv låsningsreglering vid mättad bromsfriktion.
* **Körbar väglutning (`gradePct`):** Gravitationskraft `m·g·sin θ`, normalkraftsskalning `cos θ` och längsgående
  lastöverföring `g·sin θ` verkar direkt i provkörningen – i nedförsbacke accelererar lastbilen av tyngdkraften så
  färdbromsarna värms och fadar om inte `VEB+` används.

## Ledat ekipage – centralaxelsläp (RWA, inskärning, knäckning & krängning, v0.31)

* **Exakt leddynamik kring dragkroken (`src/physics/trailer.ts`):** För antagna 2-axliga centralaxel-typsläp (12 t
  och 18 t, märkta som spel-/beräkningsantaganden och ej registrerade profiler) integreras momentjämvikten kring
  kopplingspunkten (`I_H = I_zz,t + m_t·c_t²`):
  `I_H · ṙ_t = −L_t · F_y,t + m_t · c_t · a_h,t_lat − M_scrub,t + M_TSM`
  med Fiala/tanh-däckkrafter, lastkänslighet, EBS-bromsning och släpets egen 1-DOF krängningspendel (hjullyft och
  släpvältning). Dragkrokskrafterna (`hitchLongForce_N`, `hitchHoldForce_N`, `hitchLatForce_N`, `hitchYawTorque_Nm`)
  och släpets längsmassa (`externalMass_kg`) kopplas tvåvägs tillbaka in i dragbilens `stepDrive`.
* **Bakåtförstärkning (RWA) & inskärning (`trailerOffTracking`, `analyzeTrailerCombination`):** I snabb 0,5 Hz dubbel
  undanmanöver ger ledoscillatorn och dragkrokens bakre överhäng äkta pisksnärtsförstärkning (`RWA > 1,15–1,8×`). I
  stadig kurva av radie `R` med bakre överhäng `d_oh` blir geometrisk inskärning
  `ΔR = R − √(R² + d_oh² − L_t²)`. Vid krypfart och backning övergår modellen till exakt ledkinematik
  `r_t = v_hitch_lat / L_t` med knäckvarning vid `45°` och fysiskt stopp vid `70°`.
* **Manuell I-Shift-växling (`manualGear`):** Låter föraren låsa vald växel (`1–12`) för högre varvtal och maximal
  `VEB+`-effekt i nedförsbackar med 40+ t tågvikt, med inbyggt övervarvningsskydd vid `2 450 rpm`.

## Pneumatiska tryckluftsbromsar, stormbyar, ramvridning & utökad lastfysik (v0.32)

* **2-krets tryckluftsbromssystem (`src/physics/pneumatics.ts`, UNECE R13-typvärden):**
  * Första ordningens svälltid i bromscylindrarna: `τ_apply = 0,18 s` och `τ_release = 0,14 s`.
  * Varje positiv tryckökning `Δu_broms` drar `0,58 bar · Δu_broms` (`×1,35` med släp) ur förrådstankarna (`10,5 bar`
    nominellt). Kompressorregulatorn arbetar med hysteres `9,4–10,8 bar` och varvtalsskalad laddhastighet
    `0,16 · (rpm / 1 500) bar/s`.
  * Under `6,5 bar` takas färdbromstrycket proportionellt (`p / 6,5`), under `6,0 bar` tänds lågtrycksvarning, och
    under `4,5 bar` går den mekaniska **fjäderbromsen** automatiskt in upp mot `0,38` bromsandel samtidigt som
    gaspådraget kopplas ur.
* **Aerodynamisk sidvind & stormbyar (`src/physics/wind.ts`, SAE J1252 / Hucho):**
  * Ur relativ luftflödesvektor `(v_rel,long, v_air,lat)` beräknas `F_y,vind = ½·ρ·A_sida·V_rel²·C_s(β)` där
    `C_s(β) = C_s90·sin β·(0,75 + 0,25·|sin β|)`.
  * Ger direkt krängningsmoment `M_φ = −F_y,vind·(z_cp − z_r)` och girmoment `M_z = −F_y,vind·(x_cp − x_G)` på både
    dragbil och tillkopplad skåpkärra.
* **2-sektions torsionsmodell för chassiram (`torsionalRolloverThreshold` i `src/physics/stability.ts`):**
  * Löser det kopplade 2×2-systemet `(k_f,eff + K_frame)·φ_f − K_frame·φ_r = M_f,sprung(a_y)` och
    `−K_frame·φ_f + (k_r,eff + K_frame)·φ_r = M_r,sprung(a_y)` med P-delta-avstyvning `k_eff = k − N·g·h_s` och
    uppskattad ramvridstyvhet `K_frame = 320 kNm/rad` (UMTRI). Saknas spårvidd på någon aktiv axel returneras `null`.
* **Framåttippning, ändlig klämkraft & fallande travat gods (`src/physics/cargoDynamics.ts`):**
  * Längsgående tippning `pitchTiltRad` när `|−a_u| > g_n,eff · (b_u / d)` och fri glipa finns framför/bakom kollit.
  * Faktisk klämkraft `F_clamp = 2·n·sin α·F_T` ger ändlig normalacceleration `g_n,eff = g_n + F_clamp / m`.
  * Travade kollin (`w > 0`) med `< 35 %` horisontellt bärande överlapp accelererar nedåt i tyngdkraften till lägre
    stöd eller flakgolv (`w = 0`) och avger krängnings- och slagimpuls vid nedslag.
* **Bromsfördelning:** `brakeLimit`. Axel i låser när s_i·m·a > μ·g·N_i(a). N_i(a) räknas ur fysikmotorn och är inte
  linjär för boggin med lastberoende fördelning, så gränsen söks med bisektion. Resultatet gäller utan ABS/EBS.

## Provkörning (`src/physics/drive.ts`, v0.19)

Realtidsfysiken räknas i delsteg om högst 5 ms.

**Längsled.** Drivkraften är min(η·P/v, μ·N_driv·g)·gaspådrag. Motståndet är C_rr·m·g + ½·ρ·C_d·A·v². Bromsningen
är högst μ·g, eftersom ABS antas. Broms och motstånd kan stoppa bilen men inte vända den. Backväxeln ger högst
2,5 m/s.

**Sidled.** Kinematisk cykelmodell: girhastigheten r = v·tan δ / L och a_y = v·r. L är det effektiva axelavståndet
ur fysikmotorn, så boggins belastningscentrum ingår, och med lyft stödaxel blir L avståndet till A2. Om a_y > μ·g
begränsas r till μ·g/v (understyrning). Modellen gäller vid måttliga sidoaccelerationer. Däckens sidokrafter och
fördröjning ingår inte.

**Gränser varje steg.**

* Tippning vid |a_y| ≥ tippgränsen i aktuell kurvriktning (vänster- och högerkurva räknas var för sig vid sidoförskjuten
  last, v0.24). Gränsen per riktning är den lägsta av den stela gränsen och den valda externa uppskattningen.
* Hjullyft vid den externa uppskattningens gräns för första hjulet.
* Osäkrat gods glider eller tippar vid |a_y| > godsets gräns åt det håll tröghetskraften verkar (`cargoDirectionLimit`:
  höger i vänsterkurva, vänster i högerkurva; v0.24). Framåt glider eller tippar det när inbromsningen överstiger
  `cargoForwardLimit` (`min(μ_gods·g, g·b_fram/d)`). Vid samtidig kurva och inbromsning prövas även friktionsellipsen
  (|a_y|/gräns_y)² + (a_broms/gräns_x)² > 1 (v0.23).

**Antaganden.** Största hjulvinkel 40°, eftersom styrgeometrin är okänd. C_d = 0,6. Krängningen i 3D är illustrativ
med 6 °/g, om profilen inte har en krängvinkel.

**Tvågruppers friktionscirkel, över-/understyrning och hjälpbroms (v0.20–v0.26).** Vid inbromsning i kurva får
bromsningen högst √((μ·g)² − a_y²). Hjälpbromsen (tangent B) ger min(P/v, μ_eff·N_driv(a_x)·g) och verkar bara via
drivaxeln. Från v0.26 beräknas kvarvarande sidokraftskapacitet separat för framaxeln (`frontLatLimit_mps2`) och
bakgruppen (`rearLatLimit_mps2`, summan av drivaxel och icke-driven stödaxel) ur varje axels dynamiska normalkraft och
längskraft: avlastad framaxel under gaspådrag ger **understyrning** (`skidMode = 'understeer'`), medan en av VEB+ eller
hjulspinn mättad drivaxel (särskilt med upplyft stödaxel på snö/is) ger **bakvagnssladd / överstyrning**
(`skidMode = 'oversteer'`, med omvänd sladdvinkel `slipRad`).

## Styrgeometri, svepbredd och boggiskrubb (`src/physics/turning.ts`, v0.26)

* **Ackermann-geometri:** `ackermannAngles` beräknar styrvinklarna för inre och yttre framhjul ur `cot|δ_yttre| − cot|δ_inre| = T_1 / L`, och `rearSteerAngle` ger styrvinkeln `−sgn(δ_1)·atan((x_axel − x_piv) / R)` för medstyrande stöd- eller pusher-axlar.
* **Boggiskrubb:** `turningScrub` placerar det bakre vridcentrumet på medianen av de ostyrda bakaxlarnas normalkrafter, vilket minimerar Coulomb-skrubbmomentet `M_skrubb = μ·g · Σ N_i·|x_i − x_piv|`. Kvoten mellan styraxelns sidokraftkrav `M_skrubb / (x_piv − x_A1)` och styraxelns sidogrepp `μ·N_A1·g` är oberoende av `μ`. Är styrbarheten okänd på någon aktiv bakaxel returneras null ("kan inte fastställas").
* **Svepbredd, bakutsväng och EU-vändcirkel:** `sweptPathAtRadius` och `euTurningCircle` beräknar yttre radie `√((R + B/2)² + d_fram²)`, inre radie `R − B/2`, korridorbredd och bakre karosshörns utsväng `Δ_bak = √((R + B/2)² + d_bak²) − (R + B/2)` samt prövar EU:s vändcirkelkrav (yttre radie 12,50 m, inre radie ≥ 5,30 m enligt förordning (EU) nr 1230/2012). Saknas yttermått eller bakre överhäng returneras null.

## Däckens radialfjädring, pneumatiskt eftersprång & Split-μ (`src/physics/tyres.ts`, v0.34)

* **Vertikal däcknedfjädring och kontaktyta (`computeTyreDeflection`):** Med uppskattad radialstyvhet `k_t = 980 kN/m` för enkelhjul (385/55 R22,5) och `1 720 kN/m` för tvillingpar (2 × 315/70 R22,5) ges vertikal nedfjädring `δ_z = F_z / k_t`, belastad rullradie `R_l = R − δ_z` och kontaktytans kordalängd `L_c = 2·√(2·R·δ_z − δ_z²)`.
* **Pneumatiskt eftersprång och styrkänsla (`computeSteeringFeelTorque`):** Det pneumatiska eftersprånget `t_p(α) = t_p0 · (1 − tanh(|α| / α_sat))` avtar när framhjulens slipvinkel `α` når friktionsgränsen, så det självcentrerande rattmomentet minskar påtagligt precis när framaxeln börjar understyra.
* **Split-μ och mekanisk differentialspärr (`analyzeSplitMu` samt `muLeft`/`muRight`/`diffLock` i `drive.ts`):**
  * Vid full inbromsning på asymmetriskt underlag (`μ_H` respektive `μ_L`) utan EBS GMA uppstår bromsgirmomentet `M_z = ¼·(μ_H − μ_L)·m·g·T` mot högfriktionssidan. Med `escEnabled = true` dämpar EBS GMA + ESC girningen.
  * Vid igångsättning på Split-μ begränsar en öppen differential drivkraften till `2·min(F_V, F_H)`, elektronisk ASR-bromsdiff adderar delmoment, och mekanisk diffspärr (`diffLock = true`, automatiskt urkopplad över `30 km/h`) låser axelhalvorna för full `F_V + F_H`-dragkraft. Saknas spårvidd returnerar `analyzeSplitMu` `null` ("kan inte fastställas").

## Vattenplaning, 2-DOF vertikal fjädring (ISO 8608), DUOMATIC-släpbroms & direktsurrning (v0.35)

* **Dynamisk vattenplaning (NASA TN D-2056 / Horne) & 1-nods däcktermik (`src/physics/tyres.ts`, `drive.ts`):**
  * Kritisk vattenplaningshastighet beräknas ur varje axels lastberoende medelkontakttryck `p_mean [kPa]`:
    `v_p = 6,34 · √(p_kPa) · k_tread(d, h_w)` `[km/h]`,
    där `k_tread` skalar med mönsterdjup `d ∈ [0, 14] mm` (12 mm nytt → `~1,04`, 2 mm slitet → `~0,70`) och stående vattendjup `h_w [mm]`. Lätt belastade axlar (lågt kontakttryck) eller slitna däck vattenplanar därmed långt tidigare än fullastade axlar. Saknas kontakttryck eller är axeln lyft returneras `null` ("kan inte fastställas").
  * Över `0,72·v_p` vid `h_w ≥ 1,5 mm` kollapsar våtgreppet mjukt ned mot restfriktionen `0,14×` och det pneumatiska eftersprånget skalar som `gripScale²`, så ratten tappar självcentrerande motstånd när vattenkilen bär däcket.
  * `stepTyreTemperature` integrerar en 1-nods termisk balans mellan rullmotståndshysteres + glidningsarbete och fartvinds-/vattenkylning (jämvikt `~62 °C` i torr landsvägsfart, snabb nedkylning i 6 mm vatten; optimalt grepp `40–85 °C`).
* **2-DOF vertikal fjädring, ISO 8608 vägprofiler & dynamiskt vägslitage (`src/physics/suspension.ts`):**
  * **ISO 8608** vägklasser A (`G_d(n_0) = 16·10⁻⁶ m³`), B (`64·10⁻⁶ m³`) och C (`256·10⁻⁶ m³`) genereras deterministiskt via en 7-moders spatial fassumma `isoRoadElevation(x, z, roadClass)` med rumsfrekvenser `0,05–1,2 cykel/m`, kombinerat med kontinuerliga halvsine-vägbulor (`bumpElevationAt`).
  * Varje aktiv axel modelleras som ett **2-DOF kvartsbilssystem** (ofjädrad massa `m_u`: `760 / 1 180 / 690 kg` för styr-, driv- och stödaxel; fjäderstyvhet `k_s`, stötdämpare `c_s`, däckets radialstyvhet `k_t`). Ur fjädringens egenfrekvens (`f_s ≈ 1,3–2,1 Hz`), hjulstudsfrekvens (`f_u ≈ 8–11 Hz`) och vägprofilen skattas **Dynamic Load Coefficient (DLC)** `σ_Fz / F_z0` och Eisenmanns / OECD DIVINE:s dynamiska fjärdepotensslitagefaktor:
    `D_dyn = 1 + 6·DLC² + 3·DLC⁴`.
  * I provkörningens 5 ms-steg integrerar `stepSuspension` vertikal chassirörelse (`z_s`), ofjädrad hjulrörelse (`z_u`), hjulstuds (tappad vägkraft när `F_z → 0`) samt nignings-/krängningsimpulser direkt in i 4-DOF-greppet och 3D-fjädringen.
* **2-lednings tryckluftsbroms för släp (DUOMATIC), bromskompatibilitet & släpbromsfading (`src/physics/pneumatics.ts`, `src/physics/trailer.ts`):**
  * `stepTrailerPneumatics` modellerar röd matarledning (släpets egen förrådstank `10,5 bar`, automatisk **katastrof-/nödbroms** om matarledningen faller under `4,5 bar` eller bryts) och gul manöverledning (valbart **EBS** `τ = 0,22 s` eller äldre **fördröjd reläventil** `τ = 0,48 s` + `0,16 s` löptid).
  * `analyzeBrakeCompatibility` utvärderar UNECE R13 bilaga 10 kompatibilitetskorridor (`z_släp` vs. `z_dragbil` vid `p_m = 6,5 bar`) och räknar ut resulterande **kopplingskraft i dragstången** (`couplingCompressive_kN`: positiv = släpet skjuter på dragbilen → knäckningsrisk; negativ = dragbilen drar sträckt).
  * `stepTrailer` integrerar släpets egen bromstemperatur `brakeTemp_C` och termiska bromsfading (`> 320 °C`) samt släpaxelns egen vattenplaning – en överhettad eller fördröjd släpbroms ökar direkt tryckkraften i dragkroken under inbromsning.
* **Direktsurrning / diagonalsurrning enligt EN 12195-1 (`src/physics/lashing.ts`, `src/physics/cargoDynamics.ts`):**
  * `lashingPlan` stöder nu valet `direct: { lc_daN }` (4 symmetriska diagonalband per kryss med geometri `directGeometry` och hållkraft enligt `directDiagonalSliding`). Blir genomförbar även på friktionsfri yta (`μ = 0`), takar effektiv kraft `F_R` mot svagare golvöglor (`anchorLc_daN`, `directCappedByAnchor`) och låser diagonalsurrade kollin direkt i realtidens `cargoDynamics` (`directSecuredIds`).

## 2-leds 24 m vändskivesläp / fullsläp & varvtalsberoende motorvridmomentskurva (v0.36)

* **2-leds svenskt 24 m fullsläp med styrbar dolly (`full32` i `src/physics/trailer.ts`):**
  * Antaget typsläp (ej registrerad profil): 32 t 4-axligt vändskivesläp (`2-axlig` styrbar främre dolly + `2-axlig` bakboggi, `0 kg` vertikal stödlast på dragkroken, dragkrok → dolly/vändkrans `L_d = 3,15 m`, vändkrans → bakboggi `L_w = 7,45 m`, 12,2 m skåp → ~24 m / ~56 t svenskt fjärrtåg bakom CMO123).
  * **Exakt 2-leds geometrisk inskärning (`fullTrailerOffTracking`):**
    `R_H = √(R² + d_oh²)`, `R_D = √(R_H² − L_d²)`, `R_T = √(R_D² − L_w²)`, `ΔR = R − R_T`.
    I en kurva med radie `R = 16 m` och `d_oh = 3,3 m` blir inskärningen `ΔR ≈ 1,81 m` (över tre gånger så stor som 12 t centralaxelkärrans `0,56 m`).
  * **Kaskadkopplad 2-leds realtidsdynamik (`stepTrailer`):** Integrerar både främre dollyns kurs/girhastighet (`ψ₁ = θ_dolly − θ_bil`) kring dragkroken och släpskåpets kurs/girhastighet (`ψ₂ = θ_släp − θ_dolly`) kring vändkransen med kaskadkopplad bakåtförstärkning (RWA), individuella Fiala/tanh-sidokrafter på dolly- och bakboggi, egen 1-DOF krängningspendel och 2-leds kinematik vid krypfart/backning med mekaniskt `70°`-knäckstopp på båda lederna.
* **Varvtalsberoende motorvridmomentskurva (`engineTorqueAtRpm` i `src/physics/drive.ts`):**
  * Härleds direkt ur fordonets registrerade märkeffekt `P_rated` utan att fabricera separata vridmomentsdata:
    * **Grönt vridmomentsband (`950–1 400 rpm`):** konstant maxvridmoment `T_max = P_rated / ω(1 400 rpm)` (t.ex. `345 kW` på CMO123 → `2 353 Nm`).
    * **Laddtrycksuppbyggnad (`600–950 rpm`):** linjärt från `58 %` till `100 %` av `T_max` (lugging på för hög växel i backe tappar dragkraft).
    * **Konstant effektband (`1 400–1 850 rpm`):** konstant märkeffekt `P_rated` (`T = P_rated / ω`).
    * **Regulatoravtrappning (`> 1 850 rpm`):** effekten avtar mjukt ned till `35 %` vid `2 250 rpm`.
  * I `stepDrive` beräknas drivkraften ur `T(rpm) · utväxling · η / R_hjul` (med slirkoppling vid `1 050 rpm` under `2,2 m/s` för backstart med ~56–64 t ekipage), så rätt växel i 12-stegslådan märks direkt i `+8 % / +10 %` motlut.

## 5-axligt 25,25 m BK4-fullsläp & live lastfördelning på släp (v0.37)

* **5-axligt 38 t BK4-vändskivesläp (`full38` i `src/physics/trailer.ts`):**
  * Antaget typsläp (ej registrerad profil): `2-axlig` styrbar främre dolly (`L_d = 3,15 m`) + `3-axlig` bakre trippelboggi (`rearBogieAxles = 3`, inbördes avstånd `1,32 m`, total trippelspännvidd `2,64 m` → svensk BK1/BK4-gräns `24 t`), axelavstånd vändkrans → trippelcentrum `L_w = 8,35 m`, 13,6 m skåp och `0 kg` stödlast på dragkroken (~25,25 m och ~63,6 t BK4-tågvikt bakom CMO123).
  * **Djupare 2-leds inskärning:** Med `d_oh = 3,3 m`, `L_d = 3,15 m` och `L_w = 8,35 m` ger `fullTrailerOffTracking(16, 3.3, 3.15, 8.35)` bakspårsradien `R_T = √(16² + 3,3² − 3,15² − 8,35²) ≈ 13,684 m` → `ΔR ≈ 2,32 m` (`+0,51 m` djupare än 24 m `full32`).
  * **Trippelboggi-skrubb & 5-axels bromstermik:** I `stepTrailer` beräknas Coulomb-skrubbmomentet för 3-axlig trippelboggi från ytteraxlarnas hävarm (`(2/3) · m_bak · s_boggi`, där mittaxeln har noll hävarm), och bromsvärmen skalas över samtliga 5 axlar (`thermalScale = 2,25`).
* **Live lastfördelning & exakt statisk balkjämvikt på släp (`applyTrailerLoadPreset`, `computeTrailerAxleLoads`):**
  * Fyra lägen (`balanced` / `front` / `rear` / `high`) förskjuter nyttolastens tyngdpunkt (`Δx = ±0,18 · L_skåp · (1 − egenviktsandel)`) eller höjer tyngdpunkten (`+0,48 m`, ökat `I_xx` och sänkt krängningsfrekvens `f_φ`).
  * **Fullsläp (`full32`, `full38`):** Jämvikt mellan främre dollyboggi (gräns `18 t`) och bakre boggi/trippelboggi (gräns `18 t / 24 t`). Framtung last på `full38` höjer dollylasten från `15,96 t` till `23,76 t` (`> 18 t`, höjer led-1-RWA); baktung last höjer trippelboggin från `22,04 t` till `29,84 t` (`> 24 t`). Steiners sats ökar `I_zz` med `m_last · Δx²`.
  * **Centralaxelkärra (`box12`, `box18`):** Jämvikt kring dragkroken (`S = m · (1 − c / L_t)`). Framtung last på `box12` driver upp kroktrycket `S` från `1 000 kg` till `2 954 kg` (`> 1 500 kg`); baktung last ger **negativ lyftande stödlast** (`S = −954 kg < 0`) samt strikt högre bakåtförstärkning (RWA).

## Däckpunktering – enkelhjul fram vs. dubbelmontage bak (v0.38)

* **Asymmetrisk rullmotståndsspik & girmoment (`BLOWOUT_MODEL`, `computeBlowoutEffects` i `src/physics/tyres.ts`):**
  * Modellparametrar (uppskattade enligt UMTRI/NHTSA *heavy-truck tire blowout dynamics*, helt separerade från laglighetskontrollen):
    * **Enkelhjul fram (`FL` / `FR`):** krossad stomme/fälgkontakt ger `c_rr = 0,24` (`Δc_rr = 0,2335`), kvarvarande sidostyvhet `22 %` (`0,61×` för hela framaxeln), kvarvarande sidogrepp `28 %` (`0,64×`), vertikal hjulsänkning `130 mm` samt spindelbultsmoment (`r_scrub = 75 mm`) som ger både rattdrag och direkt styrspindelavböjning `δ_pull = ±ΔF_x · r_scrub / K_kp` (`K_kp = 15 000 Nm/rad`, begränsat till `±3,7°`) i 4-DOF-steget innan föraren styr emot.
    * **Dubbelmontage drivaxel (`RL` / `RR`):** grannhjulet i tvillingparet tar lasten → betydligt mildare `c_rr = 0,085` (`Δc_rr = 0,0785`), kvarvarande sidostyvhet `68 %` (`0,84×` för drivaxeln), kvarvarande sidogrepp `74 %` (`0,87×`), hjulsänkning `35 mm` och inget direkt spindelbultsryck i ratten.
  * Netto-bromskraften på det punkterade hjulet är `ΔF_x = Δc_rr · F_z · tanh(|v| / 0,5)` (mjuk ramp under `0,5 m/s` för att undvika stillastående oscillation) och genererar ett asymmetriskt sidodragande girmoment kring tyngdpunkten:
    `M_z = ±ΔF_x · (T / 2)` (`+` drar nosen åt vänster vid `FL`/`RL`, `−` drar nosen åt höger vid `FR`/`RR`).
  * Med `4 500 kg` på ett höger framhjul (`T_f = 2,05 m`) i `20 m/s` ger enkelhjulspunktering `ΔF_x ≈ 10,30 kN` och `M_z ≈ −10,56 kNm` (mer än dubbelt så hårt sidodrag som `5 500 kg` på ett drivhjulspar i dubbelmontage, `ΔF_x ≈ 4,23 kN` och `M_z ≈ −3,87 kNm`).
* **Dynamisk viktöverföring & panikbromsfälla i 4-DOF (`stepDrive` i `src/physics/drive.ts`):**
  * `computeBlowoutEffects` matas i varje 5 ms-steg med den **faktiska dynamiska hjullasten** (`wl.front` / `wl.drive` inkl. längsgående viktöverföring vid broms och lateral viktöverföring vid krängning).
  * **Panikbromsning förvärrar en framdäckspunktering:** hård inbromsning flyttar 1–2 ton extra last till framaxeln A1, vilket omedelbart förstärker både `ΔF_x` och girmomentet `|M_z|` samtidigt som framaxelns återstående sidogrepp (`0,64×`) och kurvstyvhet (`0,61×`) är kraftigt reducerade. Kontrollerad motstyrning utan panikbromsning håller kursen betydligt stabilare.
  * Det punkterade hjulet skapar dessutom ett ihållande chassilutningsmoment (`rollTorque_Nm`), höjer däcktemperaturen (`stepTyreTemperature`) och avger mörkgrå gummirök + pulserande 3D-vobbel och sänkt hjulradie i 3D-scenen.
* **Analytisk jämförelse (`analyzeBlowout`):** Jämför framaxel A1 mot drivaxel A2 i Dynamikfliken (`ΔF_x`, `|M_z|`, nödvändig motstyrningsvinkel `δ_mot` och hjulsänkning i `mm`). Returnerar `null` (*"kan inte fastställas"*) om spårvidder eller axellaster saknas.

## Släpsträckbroms, tröghetsknäckning & fysikgranskning (v0.39)

* **Interaktiv Volvo-modulerad släpsträckbroms (`stretchBrakeInput` i `src/physics/trailer.ts`):**
  * När föraren håller `H` (eller `Sträck [H]`) med tillkopplat släp pulseras/moduleras släpets manöverledning till `0,38 × stretchBrakeInput` (och aktiv RSP bromsar även släpet) i stället för full nödbroms. Det sträcker dragstången i långa nedförsbackar (`−8 %`) samtidigt som släpdäcken behåller `> 92 %` av sitt sidogrepp i friktionsellipsen (`√(1 − 0,38²) ≈ 0,925`).
  * Dragstångens längsgående tröghets- och lutningskraft `fDrawbarLong_N` (utöver broms- och rullmotstånd) ingår nu i den laterala krokkomponenten `hitchLatForce_N`, vilket reproducerar äkta bromsknäckningstendens när släpet skjuter på i kurva – samt hur släpsträckbromsen aktivt rätar ut och dämpar krokens sidokraft. För 2-leds `full_trailer` projiceras släpets sidokraft korrekt med `cos(ψ₂)`, och den dubbla `cos(grade)`-skalningen har tagits bort.
  * **Exakt 2×2-massmatris (Schur-komplement) för lateral dragkrokskoppling (`drive.ts` + `trailer.ts`):** Släpets skenbara laterala dragkrokströghet `hitchLatMass_kg` flyttas från högerledet till dragbilens 2×2 sid-/girmassmatris (`(m + m_h)·a_y − m_h·d·ṙ = F_tot`, `−m_h·d·a_y + (I_zz + m_h·d²)·ṙ = M_tot`) medan den icke-tröghetsbundna delen `hitchLatForceNonInertial_N` stannar på högerledet. Tillsammans med `dt ≥ 0`-skydd i `Scene3D.tsx`, `suspension.ts` och `trailer.ts` elimineras därmed helt den explicita 1-stegs co-simuleringsinstabilitet som annars kan uppstå när en olastad dragbil drar ett tyngre 18–38 t släp.
* **Förbättrad noggrannhet i helhetsgranskningen:**
  * **Motvindskorsprodukt (`src/physics/wind.ts`):** Den relativa vindvektorn inkluderar nu fullt korsbidrag från fordonets egen hastighet, och `analyzeCrosswind` använder konsekvent teckenkonvention (`+` = weathercock-stabil) och exakt `rollPenalty22_g`.
  * **ISO 8608 hastighets-PSD (`src/physics/suspension.ts`):** Rättad faktor `π` i den spektrala effektintegralen för dynamisk lastkoefficient `DLC`.
  * **Konkav boggi-bracketing (`src/capacity.ts`):** När en lastberoende tabellboggi (CMO123) gör lastkapaciteten konkav i `m` utvidgas sökintervallet nu exponentiellt uppåt före intervallhalvering, vilket eliminerar ~2 000 kg underskattning i mittzonen.
  * **Tabellkalibrering (`src/calibration/calibration.ts`):** Stöder nu kalibrering av övre punkt i tabellbaserad boggi (`groups.*.share.tableHigh.*`, t.ex. CMO123:s 19 t-andel) utöver `fixed`, med mängdlikhet på `lifted` och skydd mot nollosäkerhet.
  * **Övriga fysikjusteringar:** `dt ≤ 1e-6`-skydd, longitudinell viktöverföring (`mLong`) och ofjädrad markreaktion (`mUnsprung`) i `drive.ts`; borttagen dubbelrotation av `cogOffsetU/V` och klämkraft riktad mot tippning i `cargoDynamics.ts`; mättad skvalpvägg ger `0` överskottskraft i `slosh.ts`; summerade flerkolli-tippband i `lashing.ts`; och `extraLoads` (stödlast `S`) konsekvent inkluderad i kapacitet, åtgärder, lossning, optimering, stabilitet, väglag och vägning.

## Rullande cylindriskt gods, ekipagelastning & körbar motviktstruck (v1.0.0)

* **Klossning och stålvagga för rullande cylindriskt gods (`src/physics/rolling.ts`, `src/physics/securing.ts`, `src/physics/lashing.ts`):**
  * För liggande cylindriskt gods (`ROLL_LY`, `COIL`, `DRUM`) med radie $R$ hindrar inte glidfriktion (inte ens gummimatta $\mu = 0{,}6$) godset från att rulla; utan klossar finns endast rullmotståndet $c_{\text{rull},0} = 0{,}01$.
  * Med klosshöjd $h$ ges den horisontella rulltröskeln av momentjämvikt kring klossens kontaktyta:
    $$c_{\text{rull}} = \frac{\sqrt{2Rh - h^2}}{R - h}$$
    Exempel för $R = 0{,}60\text{ m}$ och krav $0{,}80\,g$ framåt (TSFS 2017:25 7–8 §§): minsta klosshöjd är $h_{\min} = 132\text{ mm}$ ($c_{\text{rull}} = 0{,}802 \ge 0{,}80$; vid $130\text{ mm}$ blir $c_{\text{rull}} = 0{,}794 < 0{,}80$). Med stålvagga i vinkel $\theta$ gäller $c_{\text{rull}} = \tan\theta$ ($39^\circ \Rightarrow 0{,}810\,g$). Saknas klosshöjd (`null`) redovisas *"kan inte fastställas"*.
  * I realtids-lastfysiken (`src/physics/cargoDynamics.ts`) rullar oklossade cylindrar i rullriktningen med en homogen solid cylinders tröghetsfaktor $a = \frac{2}{3}(a_{\text{net}} - 0{,}01\,g)$ och ackumulerad rullvinkel $\theta_{\text{rull}} = \Delta s / R$, medan klossade cylindrar står stilla upp till $c_{\text{rull}} \cdot g_n$.
* **Ekipagelastning Bil + Släp & Flakmeter (`src/trailerUnit.ts`, `src/cargo/ldm.ts`):**
  * Varje lastbart typsläp (`box12`, `box18`, `full32`, `full38`, uttryckligen `estimated` – *antagna typsläp*) löses med samma statiska balkmotor och osäkerhetsanalys som dragbilen. På centralaxelsläp införs dragöglan `K` (`coupling: true`) som stödpunkt; reaktionen är den vertikala stödlasten `S` som matas direkt in i dragbilens analys. `loadedTrailerSpec` härleder släpets verkliga massa, tyngdpunkt $(x_G, z_G)$ och tröghetsmoment ($I_{xx}, I_{zz}$ via Steiners sats) till 3D-provkörningen.
  * Flakmeter (`LDM`) = $\sum A_{\text{golv}} / 2{,}40\text{ m}$ ($1\text{ EUR} = 0{,}40\text{ LDM}$); staplat gods ($w > 0$) lägger till $0$ golv-LDM.
* **Körbar 3D-motviktstruck & el-pallyft (`src/physics/forklift.ts`):**
  * Bakhjulsstyrd Ackermann-kinematik ($\dot{\psi} = v \tan(\delta)/L$), lyftmast ($0{,}05\text{–}2{,}55\text{ m}$ på 3,0 t motviktstruck; $0{,}05\text{–}0{,}22\text{ m}$ på 2,2 t el-pallyft) samt framåt-tippmomentbalans kring framaxeln:
    $$\text{tipRatio} = \frac{m_{\text{last}} (g d_{\text{last}} + a_{\text{broms}} z_{\text{last}})}{m_{\text{truck}} (g x_{\text{mot}} - a_{\text{broms}} z_{\text{truck}})}$$
    Vid $\text{tipRatio} \ge 0{,}92$ lättar bakhjulen och vid $\ge 1{,}15$ (med lyft last) tippar motviktstrucken framåt.

## Körfysikgranskning och realistisk 4-DOF-vältning, RSP & styrning (R1 & R2)

En fullständig genomgång av körfysiken dokumenteras i [KORFYSIK_GRANSKNING.md](KORFYSIK_GRANSKNING.md). De centrala fysikuppdateringarna i provkörningen (`src/physics/` + `src/ui/App.tsx`, strikt separerade från laglighetskontrollen och `stability.ts`) är:

* **Frikopplad 4-DOF-vältning från okänt externt tipptak:** `buildTestDriveData` (`src/ui/App.tsx`) skickar inte längre det okända lastfallets externa uppskattning (`0,46 g / 0,41 g` i `CMO123.dynamics.rolloverEstimate`) som tvingande dödsgräns in i 4-DOF-fysiken. Värdet behålls oförändrat i profilen samt i den försiktiga statiska analysen (`curveLimit` och Dynamikfliken).
* **Separerat hjullyft från fullbordad vältning & post-lyft-pendel (`drive.ts`, `trailer.ts`):**
  * `computeWheelLoads` bevarar exakt axellast $N_{\text{vänster}} + N_{\text{höger}} = N_{\text{axel}}$ vid hjullyft (`wheelLift`), och `dynRollRatio` exkluderar den momentana stötdämparkraften $c_\phi \dot\phi$ ur vältningskriteriet.
  * Efter fullt innerhjulslyft mättas markens återställande reaktion kring ytterhjulslinjen ($\operatorname{sgn}(M_{\text{ground}})\max(0, m_{\text{restore}}\cos\phi) - m g z_r \sin\phi - M_{\text{unsprung}}\cos\phi$, med $z_r \sin\phi$ rent frikopplad från $\operatorname{sgn}(M_{\text{ground}})$ även vid extrem motstyrning), så att fordonet först rullar över sin balansvinkel ($\sim 12^\circ\text{–}19^\circ$ på bil, $\sim 12^\circ\text{–}17^\circ$ på släp) innan `tipped = true` utlöses. Analytiska grundmodellen (*Gren B* utan `chassis`) är oförändrad.
* **Däckstyvhet, krängdämpning & släpchassi (`inertia.ts`, `trailer.ts`):**
  * 22,5"-lastbilsdäckens kurvstyvhet i `CHASSIS_MODEL.tyre` är sänkt till realistiska typvärden (`c0 = 8,8` enkel / `10,2` tvilling → $C_\alpha/F_z \approx 6{,}7\text{–}8{,}0\text{ rad}^{-1}$), och krängdämpningen höjd till `152 kNms/rad` totalt ($\zeta_\phi \approx 0{,}28\text{–}0{,}35$). Typsläpen (`box12`, `box18`, `full32`, `full38`) har höjd rollstyvhet/dämpning ($5{,}1\text{–}7{,}8^\circ/\text{g}$, $\zeta_\phi \approx 0{,}26\text{–}0{,}28$) samt `axleLoad_kg` i `mUnsprung`.
* **RSP/ESC med sann $a_y$, farthysteres, överstyrningsfokus & Trailer-RSP (`drive.ts`, `Scene3D.tsx`):** `DriveState` lagrar föregående stegs verkliga sidoacceleration (inkl. $\dot v_y$) så RSP inte slår av mitt under rattåtergång, använder dubbel hysteres i kränghot (`till ≥ 0,68`, `från < 0,48`) och fart (`till > 4,0 m/s`, hålls aktiv ned till `> 1,2 m/s` med mjuk avrampning `1,2–2,2 m/s` så topptunga fordon inte tappar RSP vid `14 km/h` med `40°` rattutslag), ökad broms-/girkapacitet samt släp-RSP-återkoppling via `externalRollThreat`. `ESC`-girmomentet stabiliserar överstyrning ($|r| > |r_{\text{ref}}|$), sladd/motstyrning ($r \cdot r_{\text{ref}} < 0$) och RSP-kurvöppning utan att förstärka insvängningen under naturlig däckrelaxation/understyrning ($|r| \le |r_{\text{ref}}|$).
* **2-kropps `full_trailer`-koppling, låst dolly med hysteres, knäckstopp & krypstoppsbroms (`trailer.ts`):** Exakt 2-kropps Newtonsk kraftöverföring (`mDollySelf = 6 %`, `mBoxFull = 94 %`, exakt ramrotation $\psi_2 \to \psi_1$) och analytisk Jacobian `hitchLatMass_kg` i alla ledvinklar $\psi_1, \psi_2$ eliminerar lateral/longitudinell co-simuleringsoscillation i snäva kurvor och rondell. För att undvika olinjära `−g''(x)·x`-fantomspikar (`−71,2 kN` / `−113,2 kN/steg`) över `softClampLat`-mättnad (`0,54–0,60·m·g`) och `hitchLatLim` (`0,65·m·g`) utvärderas `hitchLongForce_N`:s sidkraftsprojektion direkt vid `trk.ax = 0` (`∂hitchLongForce_N/∂ax ≈ 0`) och `hitchLatForceNonInertial_N` direkt vid `aHl = 0` (`∂hitchLatForceNonInertial_N/∂ay ≈ 0`), medan `hitchLatMass_kg` kombinerar `softClampLat.deriv`-skalad derivata vid `|aHl| → 0` med exakt kraftbevarande sekantmassa `(satNoHl − satActual) / aHl` för `|aHl| ≥ 0,12 m/s²`. Med aktiv pneumatisk dollyspärr (`dollyLocked`, hysteres `< 3,95 / 4,55 m/s`, `≤ 15° / 18°` och `0,25 s` S-kurveblandning `dollyLockBlend`) beräknas den låsta 1-ledsgrenen (`_L`: `I_H,locked`, `fyD + fyR`) och den olåsta 2-ledsgrenen (`_U`) helt åtskilt ända fram till sammanvägningen av färdiga krafter och `hitchLatMass_kg` (bevarar strikt positiv `hitchLatMass_kg` genom hela övergången utan `±136 kN`-oscillation), och `brakeInput` rampar mjukt (`τ = 0,075 s`) även utan `usePneumatics`. Vid `±70°` mekaniskt knäckstopp (`ψ₁`/`ψ₂`) separeras inåtgående hastighetsdämpning (`closeRate > 0,035 rad/s`) från mjuk `smoothstep(-0,12, 0, closeRate)`-viktad tröghetskoppling (`pen1`/`pen2`/`penC`), och lågfartsblandningen `[1,0; 2,4) m/s` för `fyDolly`/`fyT` appliceras exakt en gång efter knäckstoppsklampningen utan `18 kN` längdhopp, medan ansatt släpbroms under `0,15 m/s` övergår mjukt till statisk hållkraft mot retardationströghet i stället för att klippa vid `0,05 m/s`.
* **Hastighetsadaptiv styrning (`driverControls.ts`, `drive.ts`):** Full `40°` hjulvinkel i krypfart (`≤ ~24 km/h`), begränsad landsvägsauktoritet ned mot `~8°` i `85–90 km/h` (gäller nu även USB-ratt och musratt), `DRIVE_TEST.steerRate = 0,72 rad/s` och digital `baseRate = 1,05`.

## Vändskiva, 3-leds HCT-ekipage (2×2 ABA), ruttmotor & IDM AI-trafik (v2.0.0–v2.0.1)

* **Skjutbar vändskiva (`src/vehicles/chassisLab.ts`):** På dragbilar med `coupling.kind === 'fifth_wheel'` (`TYP6X4`, antaget typfordon) kan vändskivans längsläge justeras via `fifthWheelPos_mm` inom det fysiska slaglängdsintervallet (`fifthWheelBoundsMm`). Förskjutning framåt ökar framaxeltrycket `A1` och avlastar tandemboggin `A2+A3`, medan förskjutning rakt över boggicentrum överför ~100 % av kingpin-lasten `U` till tandemboggin (totalmassa bevaras exakt).
* **Exakt kingpin-kaskad & 2×2 ABA realtidsstegare (`src/physics/multiArticulation.ts`, `src/trailerUnit.ts`, `src/physics/drive.ts`):**
  * `solveKingpinCascade` löser 1–3 sammankopplade enheter (`semi136`, `nordic27`, `bdouble32`, `adouble34`) bakifrån → framåt med kraft- och momentjämvikt, exakt momentfördelning mellan fram- och bakaxel på 2-axlig konverterdolly med ledad dragstång (`U = 0`) samt en oberoende momentjämviktskontroll per enhet (`unitMomentResiduals_Nm`, `maxMomentResidual_Nm < 1e-6 Nm`). Negativ kopplingslast (`U < 0`) flaggas explicit (`hasNegativeCouplingLoad`).
    $$U_{\text{fram}} = \frac{m_{\text{egen}}(x_B - x_G) + U_{\text{bak}}(x_B - x_R)}{x_B}, \qquad R_{\text{axel}} = m_{\text{egen}} + U_{\text{bak}} - U_{\text{fram}}$$
  * `multiJointSweptPath` prövar **TrF 4 kap. 17 § 10** (`12,50 / 5,30 m`) enbart för det motordrivna fordonet (`motorVehiclePassesTrf17_10`) och beräknar dessutom informativ kaskadkopplad inskärning/svepbredd för hela fordonståget enligt Western Highway Institute / Gillespie (`R_{i+1}^2 = R_i^2 + d_{\text{koppling},i}^2 - L_{i+1}^2`).
  * `stepMultiArticulation` (v2.0.1) är en fördröjningsfri **2×2 Articulated-Body Algorithm (ABA)** för 1–3 enheter med delsteg `≤ 1/120 s`: absolut kursintegration (`heading += yawRate·h`), exakt framåtpropagering av kopplingshastighet och acceleration inkl. off-axle geometri, per-axel sidogrepp och däckrelaxation i boggi/trippel (`axleCorneringStiffness`), exakt centripetalterm `aLong_CG = aLong_H + xG·r²`, lutningskraft per enhet (`-effLongMass·g·sin θ` utan dubbelräkning av `U`), analytisk lateral kopplingsmassa (`hitchLatMass_kg`), sidokraft/girmoment till dragbilens `stepDrive`, oklampad fysikalisk `rwaRatio`, progressivt `±70°` knäckstopp och pneumatisk dollyspärr (`dollyLocked`, `≤ 4,2 m/s`).
  * **Vältfysik efter hjullyft & Steiners sats (F15 & S2):** Varje HCT-enhet använder sin sammanvägda verkliga tyngdpunktshöjd (`unitCogHeights_m` ur tara + lastade kollin), axelantalsskalad krängstyvhet (`hctUnitRollStiffness_NmPerRad = 520 kNm/rad · n_ax`) och LTR-/post-lyft-tippfysik kring ytterhjulslinjen med Steiners tröghetsmoment $I_{\text{ytter}} = I_{\text{roll}} + m(T_{\text{eff}}^2 + h_{\text{CG}}^2 - h_{\text{arm}}^2)$ (infört både i `multiArticulation.ts` och vid `isFullLift` i `drive.ts`). Vältande HCT-släp får verklig konsekvens i spelet.
* **Ruttmotor & deterministisk IDM AI-trafik (`src/game/route.ts`, `src/physics/traffic.ts`):**
  * `SWEDISH_ROUTE` samplar en kontinuerlig C¹ Catmull-Rom-korridor (~3,4 km, trafikplatskurva med minsta krökningsradie `R ≈ 154 m`) med höjdprofil `y(s)` (platå `12,48 m`, exakt `+7,0 %` stigning över `280 m` och `−8,0 %` utförsbacke över `245 m` som samplas per enhet in i `stepDrive` och `stepMultiArticulation`), **Älvbron** (faktisk BK2 via `evaluateBridgeCrossing` + separat lokal 24 m-föreskrift som spelpremiss) med parallell `BK4/HCT`-omfart, live delavlastning vid Stopp 1 (`evaluateStop1Live`), live hel-tågs flygande kontroll (`evaluateRouteInspection`) samt verklig BSFC-/LNG-förbrukning och nyttolast i `buildRouteReport`.
  * AI-trafiken följer Treibers **Intelligent Driver Model (IDM)** i båda körfälten (`0 / 8 / 14` fordon), med automatiska bromsljus, säker avståndshållning, säker återcirkulation utanför spelarens fordonståg (±45 m) och övriga AI-fordon (≥ 35 m), 2D-SAT-kollisionskontroll samt (v2.1.0) sann 3D-backlutning `pitchRad = atan(gradePct / 100) · direction`.

## Realismlyft: Pacejka-däck, full HCT-broms-/vindfysik, broskarvar & drivmomentsvridning (v2.1.0)

Samtliga nya kör- och terrängmodeller i v2.1.0 använder tydligt uppskattade tunglastbilsparametrar och påverkar aldrig laglighetskontrollen eller registrerade fordonsdata (`CMO123.ts`, `EAO533.ts`, `se-data.ts`):

* **Kombinerad Pacejka Magic Formula (`pacejkaLateralForce` i `src/physics/tyres.ts`, `drive.ts`, `multiArticulation.ts`):**
  * Ersätter den tidigare `tanh`-approximationen med Pacejkas sinus-arctangenskurva $F_y = F_{y,\max}\sin(C\arctan(B\alpha))$ med underlagsberoende formfaktor $C = 1{,}42 - 0{,}14\,t(\mu)$ ($1{,}42$ på is $\to 1{,}28$ på torr asfalt) och $E = 0$, samt normalisering av styvhetsfaktorn mot däckets obromsade friktionskapacitet $B = C_\alpha / (C\cdot\max(F_{y,\max}, F_{\text{pure}}))$ (Pacejka 2002 § 4.3.2). Det bevarar exakt begynnelse­lutning $C_\alpha$ kring $\alpha = 0$ och ger en autentisk grepptopp med kontrollerat tapp efter greppgränsen utan att förrycka RSP:s kombinerade ytterhjulsbromsning.
* **Full HCT-bromsfysik, sidvind, vattenplaning & styrbar sista axel (`src/physics/multiArticulation.ts`, `src/trailerUnit.ts`):**
  * Per-enhet 2-lednings DUOMATIC-pneumatik (`ebs`: $\tau = 0{,}08 + 0{,}025\,i\text{ s}$ vs `delayed`: $\tau = 0{,}28 + 0{,}12\,i\text{ s}$), automatisk katastrof-/fjäderbroms vid matartryck $< 4{,}5\text{ bar}$, släpsträckbroms (`stretchBrake`), termisk skivmodell ($c_{\text{th}} = \max(18\text{ kJ/K}, n_{\text{ax}}\cdot 22\text{ kJ/K})$) med fading över $320\,^\circ\text{C}$ ned mot $0{,}35\times$, vattenplaning per axelgrupp vid $\ge 1{,}5\text{ mm}$ vatten samt aerodynamisk sidvind per skåpenhet (`computeWindForces` inkl. direkt krängningsmoment och $-F_{y,\text{vind}}\,z_{\text{roll}}$ i `mUnsprung`).
  * Medspårande/aktivt styrbar sista axel (`steeredLastAxleUpTo30kmh` på `S1`/`L1` enligt TSFS 2025:17 13 § / 33 §) svänger proportionellt mot ledvinkeln upp till $24\text{ km/h}$ och låses mjukt till $0$ vid $30\text{ km/h}$.
  * `analyzeHctCombination` beräknar och matar nu även varje enhets verkliga längsgående tyngdpunktsläge bakom främre kopplingen (`unitCogFromHitch_m`).
* **Drivmomentsvridning i låga växlar (`src/physics/drive.ts`):**
  * Växellådans/kardanaxelns reaktionsmoment kring X-axeln `((drive · R) / i_bak) · ((i_gb − 1) / i_gb) · 0,38` (klampat till `±12 kNm`, exakt `0` på 1:1 direktväxel och starkast på kryp-/ettans växel) tillförs `mRoll` så chassit vrider sig synligt vid tung start.
* **Ruttens broskarvar & dynamiska ISO 8608-vägklasser (`src/game/route.ts`, `Scene3D.tsx`):**
  * `routeRoadSurfaceImpulse_m(s)` genererar två mjuka `1,3 m` cosinus-broexpansionsfogar (`+16 mm`) vid `s = 1 470 m` och `1 630 m` (Älvbrons landfästen) som matas hjulaxel för hjulaxel in i `stepSuspension`, medan `routeIsoClassAt(s)` växlar vägojämnheten mellan klass `A` (utfart), `B` (landsväg) och `C` (kundgård vid Stopp 1).





