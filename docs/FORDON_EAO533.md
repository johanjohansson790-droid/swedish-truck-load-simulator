# EAO533 – fordonsuppgifter

**Scania R520 V8 6×2*4**, tillverkad mars 2014, chassinummer YS2R6X20002097541. NTM-skåp med öppningsbar sida,
aluminiumgolv, skenor och stöttor för dubbla lastplan, Zepro bakgavellyft. Stödaxeln är styrd och lyftbar och
sitter bakom drivaxeln.

## Verifierade uppgifter (Transportstyrelsen, kontrollerade av användaren 2026-11-27)

| Uppgift | Värde |
|---|---|
| Tjänstevikt | 13 085 kg |
| Totalvikt / maxlast | 27 000 / 13 915 kg |
| **Teknisk gräns framaxel (A1)** | **8 000 kg** |
| Teknisk gräns bakboggi (A2 + A3) | 19 000 kg |
| Axelavstånd A1–A2 / A2–A3 | 4 700 / 1 355 mm |
| Längd × ytterbredd × höjd | 9 900 × 2 600 × 4 490 mm |
| Lastutrymmets längd / bakre överhäng | 7 400 / 2 390 mm |
| Max släpvagnsvikt / max tågvikt | 44 000 / 70 000 kg |

Tidigare bekräftade car.info "Scania R-Series, lastbil, automatlåda, tvåhjulsdrift".

## Modellvärden och övriga uppgifter (inte registeruppgifter för just EAO533)

| Uppgift | Värde | Status |
|---|---|---|
| Teknisk gräns drivaxel A2 | 11 500 kg | Scanias chassiblad, modellvärde |
| Teknisk gräns stödaxel A3 | 7 500 kg | Scanias chassiblad, modellvärde |
| Motor | 16,35 l V8 Euro VI, 382 kW, 2 700 Nm, motorbroms 320 kW | användarens uppslag |
| Växellåda / bakaxel | GRSO925R / R780 3,27:1 | chassinummeruppslag, preliminär |
| Tankar | diesel 600 l, AdBlue 126 l | användarens uppslag |
| Invändig bredd | ≈ 2 500 mm | uppskattad: ytterbredd 2 600 − väggar ≈ 2 × 50 mm |
| Främre överhäng | 1 455 mm | beräknat: 9 900 − 6 055 − 2 390 |

## Inte uppmätt – påverkar framaxeln direkt

| Uppgift | Använt värde | Varför det spelar roll |
|---|---|---|
| Tomvikt per axel | 5 800 / 4 371 / 2 914 kg (preliminära, ±300 kg) | A1:s tomvikt minus 8 000 kg ger framaxelns utrymme för last |
| Framaxel → invändig framstam | 1 045 mm (±100 mm) | 10 cm fel flyttar 11,7 t last → ±223 kg på A1 |
| Boggiandel A2/A3 | 60/40 av lasttillskottet (±8 procentenheter) | avgör A2 och A3 var för sig |
| Dubbelmontage + luftfjädring på drivaxeln | okänt | avgör juridiskt boggitryck 18/19 t och bruttovikt 25/28 t |

**Framstammen:** 1 045 mm = 4 700 + 1 355 + 2 390 − 7 400. Det gäller bara om lastutrymmets invändiga bakkant
ligger exakt vid fordonets bakkant. Bakportal, bakgavellyft och väggtjocklek gör sannolikt det verkliga avståndet
50–150 mm *kortare*. Lasten står då längre fram och framaxeln blir tyngre. I osäkerhetsanalysen flyttar denna
osäkerhet hela lasten på en gång (systematiskt), inte varje pall för sig.

**Bränsle:** tjänstevikten avser körklart fordon. 600 l diesel väger cirka 500 kg, så verklig vikt beror på
tanknivån. Notera tanknivån vid vägning.

## Konsekvens för de 13 EUR-pallarna à 900 kg

Bruttovikt 13 085 + 11 700 = 24 785 kg, alltså 2 215 kg under totalvikten. Juridiskt (BK1) gäller 25 t för ett
treaxligt motorfordon så länge dubbelmontage och luftfjädring är okända, eller 28 t om de finns.

| Placering | A1 | A2 | A3 | Boggi | Bedömning |
|---|---|---|---|---|---|
| Mot framstammen, 4 fulla rader först | 9 296 | 9 294 | 6 196 | 15 489 | **Teknisk överlast A1 (+1 296 kg)** |
| Hela lasten 59 cm bakåt (minsta) | 7 979 | 10 084 | 6 722 | 16 806 | inom alla gränser |
| Hela lasten 75 cm bakåt (rekommenderat) | 7 622 | 10 298 | 6 865 | 17 163 | störst minsta marginal (4,6 %) |
| Hela lasten 112 cm bakåt (största) | 6 796 | 10 793 | 7 196 | 17 989 | boggi vid 18 t juridiskt |
| Mot framstammen, ensam pall först | 7 648 | 10 282 | 6 855 | 17 137 | inom alla gränser – ingen lucka att blockera |

(Värden i kg, handberäknade med preliminära tomvikter och 60/40 boggiandel, verifierade i `tests/remedy.test.ts`
och `tests/optimizer-calibration.test.ts`.)

* Med pallarna längsgående 3 i bredd och de fyra fulla raderna först måste hela lasten minst **59 cm bakåt**.
  Om framstammen sitter 10 cm längre fram än antaget krävs 69 cm.
* Att ställa den **ensamma pallen längst fram** och de fulla raderna bakom ger samma effekt utan lucka mot
  framstammen. Den planen hittar optimeraren.
* Med dubbelmontage och luftfjädring på drivaxeln (19 t boggi) kan lasten stå upp till 140 cm bakåt, alltså hela
  lediga utrymmet.
* Vid vägning med bruttovikten 24 785 kg måste framaxeln bära minst 5 785 kg för att bakboggin ska klara
  19 000 kg (24 785 − 19 000), och högst 8 000 kg.

## Att mäta, i prioritetsordning

1. **Tomvikt per axel på axelvåg** med stödaxeln nere. Notera tanknivån. Registrera i fliken Kalibrering.
2. **Framaxelns centrum → invändig framstam** med måttband.
3. **Drivaxelns hjulmontage och fjädring** (tvillingmontage? luftfjädring?). Ange under Fordon.
4. Minst två lastade vägningar med kända pallvikter och positioner. De kalibrerar boggiandelen A2/A3.
5. Invändig bredd och golvhöjd, samt lastgräns och höjd för dubbla lastplanet.

Skåpet har öppningsbar sida, så lossningsordningen behöver inte följa bakifrån och fram.
