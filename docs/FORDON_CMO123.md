# CMO123 – fordonsuppgifter (standardfordon från v0.5)

**Volvo FM 62TR 6×2**, fordonsår 2021, tillverkad 2021-02-26, i trafik 2021-04-21, chassinummer
YV2XZ80C9MA876844. LNG-motor 12 777 cm³, 345 kW (cirka 469 hk), automat, Euro VI. Isolerat skåp med värmare och
öppningsbar vänstersida (karosskod BA/04). Tredje axeln är medstyrande och lyftbar.

## Verifierade uppgifter (Transportstyrelsen, kontrollerade av användaren 2026-11-28)

| Uppgift | Värde |
|---|---|
| Tjänstevikt / maxlast / totalvikt | 13 203 / 14 797 / 28 000 kg |
| **Teknisk gräns fram / bakboggi** | **9 000 / 19 000 kg** |
| Axelavstånd A1–A2 / A2–A3 / A1–sista | 4 800 / 1 370 / 6 170 mm |
| Bakre överhäng | 2 506 mm |
| Längd × bredd × höjd | 9 901 × 2 590 × 4 311 mm |
| Lastutrymmets längd | 7 350 mm |
| Däck A1 och A3 | 385/55 R22,5 (fälg 11,75") |
| Däck A2 (drivaxel) | 315/70 R22,5 **dubbelmontage** (fälg 9,00") |
| Fjädring | **vägvänlig fjädring** |
| Tågvikt / släpvagnsvikt / släpkärra | 65 000 / 60 000 / 24 000 kg |
| D / Dc / S / V | 190/190 kN · 145/130 kN · 1 000 kg · 75 kN, pneumatiskt bromsuttag |

Dubbelmontage och vägvänlig fjädring på drivaxeln uppfyller villkoret i TrF 4 kap. 12 § 2 d och bilaga 1 d. På BK1
gäller därför **19 t boggitryck och 28 t bruttovikt**. Tabellen för 6,170 m ger 31 t, och totalvikten 28 t är
tekniskt tak.

**Inte bekräftat:** separata tekniska gränser för A2 och A3, exakt växellåda, bakaxelutväxling, och
referenspunkten för kopplingsavståndet 9 716 mm.

## Vägningar 2026-11-26 (fordonsvåg, fram och bak var för sig)

| Stödaxel | A1 avläst | Bak avläst | Summa (med 200 kg gods) | Utan gods |
|---|---|---|---|---|
| Uppe | 4 740 | 8 940 (bara A2) | 13 680 | 13 480 |
| Nere | 5 280 | 8 260 (A2 + A3) | 13 540 | 13 340 |

Serierna skiljer 140 kg i summa trots samma gods. Vågens osäkerhet sätts därför till ±100 kg per avläsning.

### Härledning av tomvikt per axel (modellens värden)

1. Med stödaxeln uppe är statiken bestämd. Tyngdpunkten (inklusive godset) ligger
   4,800 · (1 − 4 740/13 680) = **3,137 m** bakom A1.
2. Med stödaxeln nere bär boggin 8 260/13 540 = 61,0 %. Boggins effektiva centrum blir då 3,137/0,610 = 5,142 m,
   vilket motsvarar en **andel på 75 % för drivaxeln** ((6,170 − 5,142)/1,370). Andelen är känslig för vågfel:
   ±70 kg på en avläsning ger 72–78 %.
3. Godset (200 kg, antas ligga med tyngdpunkten 0,4 m från framstammen) dras av. Resultatet är **A1 5 147,
   A2 6 148, A3 2 045 kg** (summa 13 340 kg). Det är serien med stödaxeln nere, som är normalt körläge.

Modellen återskapar vägningarna: med stödaxeln nere A1 5 282 / boggi 8 258 kg (avläst 5 280 / 8 260), uppe
A1 4 691 / A2 8 849 kg (avläst 4 740 / 8 940). Båda ligger inom ±100 kg och syns i fliken Kalibrering.

### Boggins fördelning under last – ANTAGANDE

Med 75 % på drivaxeln även lastad skulle A2 få över 15 t. Luftfjädringen reglerar därför fördelningen efter last.
Modellen använder en **lastberoende andel på hela boggilasten**:

| Boggilast | Andel A2 | Grund |
|---|---|---|
| 8,2 t | 75 % | härledd ur vägningarna |
| 19 t | 60,5 % | **antagande**: drivaxeln når 11,5 t när boggin når 19 t |

Osäkerheten ±6 procentenheter redovisas som band. **Väg lastad bil axel för axel med stödaxeln nere** för att
ersätta antagandet med mätvärden.

## Lastfallet 18 EUR-pallar, totalt 13 000 kg

Pallarna står längsgående, 3 i bredd och 6 rader, mot framstammen.

| | A1 | A2 | A3 | Boggi | Brutto |
|---|---|---|---|---|---|
| Modell (nominellt) | 6 464 | 12 028 | 7 848 | **19 876** | 26 340 |
| Gräns | 9 000 (tekn.) | 11 500 | 10 000 | 19 000 | 28 000 |

* Boggin ligger **cirka 880 kg över 19 t**, både tekniskt och juridiskt. Det stämmer med användarens räkneexempel:
  6 500 kg fram ger 19 910 kg bak.
* För att boggin ska klara 19 t vid 26 340 kg måste framaxeln bära minst 7 340 kg.
* Lasten står redan mot framstammen (15 cm ledigt bak), så den kan inte flyttas framåt. Åtgärdsförslaget blir att
  **lämna kvar minst 591 kg av bakersta raden**, eller placera tyngre gods längre fram.
* A2 över 11,5 t beror på antagandet om boggins fördelning och ska bekräftas med vägning.

## Lastutrymmets öppningar och 3D-modellens mått

* **Öppningsbar vänstersida:** verifierad. Registret anger "isolerat skåp med värmare, öppningsbar vänstersida
  (karosskod BA/04)". Spelet använder den vid lossning med truck hos kund utan kaj (uppdraget "Kund utan kaj").
* **Bakdörrar:** antagna, eftersom registret inte nämner dem. Ett skåp har normalt bakdörrar eller bakport.
* **Höger sida:** räknas som stängd, eftersom registret bara anger vänstersidan som öppningsbar.
* **3D-modellen** tar sina mått ur registret: längd 9 901, bredd 2 590 och höjd 4 311 mm, axelavstånd och bakre
  överhäng 2 506 mm. Främre överhäng är beräknat: 9 901 − 6 170 − 2 506 = 1 225 mm.
* **Hjulens diameter** är beräknad ur däckdimensionerna:
  * 385/55 R22,5 ger 571,5 + 2 × 385 × 0,55 = 995 mm.
  * 315/70 R22,5 ger 571,5 + 2 × 315 × 0,70 = 1 012,5 mm.
* **Påverkar inga beräkningar:** hyttens form, färger och golvhöjden (1,2 m, antagen) är generiska.

## Osäkra mått

| Uppgift | Värde | Kommentar |
|---|---|---|
| Framaxel → invändig framstam | 1 326 mm (±100) | = 6 170 + 2 506 − 7 350. Övre gräns: bakportal och isolerade väggar gör det troligen 50–150 mm kortare |
| Invändig bredd | 2 450 mm (±40) | 2 590 minus isolerade väggar. Tre EUR-pallar i bredd kräver 2 400 mm. Mät |

Ett kortare avstånd till framstammen flyttar lasten framåt, vilket ökar A1 och minskar boggin. Mät det: det
avgör om boggin klarar 19 t.

## Dynamikdata – uppskattat, inte verifierat (profilrevision 3, 2026-11-29)

Användaren har tagit fram uppgifterna nedan genom en extern beräkning som är granskad två gånger. De är **inte
verifierade för just denna bil**. Motorvariant, hjälpbroms och växellåda avgörs av registreringsbevis del 1 eller
Volvos utrustningslista för chassinumret. Att bilen är registrerad för 65 t tågvikt tyder på växellådan ATO2612 och
en annan bakaxel. Volvo har också en motorvariant G13 VGT med helt annan motorbroms. Släpets vikt saknas.

| Uppgift | Värde i appen | Ursprung |
| --- | --- | --- |
| Hjälpbroms | VEB+ | Uppgift från användaren (preliminär) |
| Motorbromsens effekt | 327 kW vid 2 100 varv (grundvärde), 357 kW vid 2 300 varv | Härledd ur användarens beräkning, se nedan (uppskattad) |
| Tippgräns, stödaxel nere | 0,46 g (spann 0,34–0,57) | Extern beräkning (uppskattad) |
| Tippgräns, stödaxel lyft | 0,41 g (spann 0,34–0,54); första hjulet lyfter vid ≈ 0,40 g; krängning 10,7° i grundfallet | Extern beräkning (uppskattad) |

**Hur effekten härleds.** Enligt beräkningen håller VEB+ 66 km/h vid 2 100 varv och 72 km/h vid 2 300 varv i 8 %
nedförsbacke med 25 t. Appens modell är P = m·g·(sin θ − C_rr·cos θ)·v, med C_rr = 0,007 och utan luftmotstånd. Den
ger 327 respektive 357 kW, och med de effekterna räknar appen fram exakt 66 och 72 km/h för samma fall. Om den
externa beräkningen tog med luftmotstånd är den verkliga bromseffekten något lägre. Grundvärdet är 2 100 varv,
eftersom det är det försiktiga valet. Varvtalet väljs i Dynamikfliken.

**Tippgränsen.** Den externa beräkningen tar med fjädring och däck, men lastfallet är inte känt i appen. Värdet
används därför som ett försiktigt tak: kurvgränserna räknar med det lägsta av det valda värdet och appens stela
gräns. Det valda värdet ställs in med ett reglage inom spannet, och grundvärdet gäller som standard. Tyngdpunktens
höjd är den största osäkerheten. Extrema kombinationer av antaganden ger ned till 0,12 g.

**Övriga resultat från beräkningen**, som inte används i appen:

* Avgasbroms (EPGC), 6 %, 25 t: full broms håller 34 km/h, och doserad broms klarar upp till 44 km/h.
* Lång nedförsbacke med 44 t: VEB+ klarar kravet ensam. EPGC klarar det bara tillsammans med retarder, 244 kW mot
  229 kW som krävs.
