# Testresultat

Körning 2026-11-28, v0.8.0 (`npm test`, Vitest 2.1.9, Node 22): **630 tester, 630 godkända, 0 underkända.**

| Fil | Tester | Innehåll |
|---|---|---|
| `tests/physics.test.ts` | 525 | Handberäknade fall (tvåaxlig balk, EAO533-geometri, 13 pallar, lyft stödaxel, boggi 50/50, 60/40, 70/30, elastisk modell med aktiv mängd, lateral fördelning, bromsning, lutning), felaktiga indata och 500 slumpade egenskapstester (kraftjämvikt, momentjämvikt, massbalans, lateral momentbalans, lyft axel = 0) |
| `tests/regulations.test.ts` | 34 | Gränsfall för axel-, boggi- och bruttoviktsgränser i BK1–BK4, villkoret för 19/28 t (tre-värd logik), "kan inte fastställas", juridiskt vs tekniskt, osäkerhetsband |
| `tests/cargo.test.ts` | 11 | Kollision (kontakt vs 1 cm överlapp), rotation, gränser, stapling, första lastscenariot, profilkonsistens |
| `tests/optimizer-calibration.test.ts` | 11 | Planer är kollisionsfria och utan överlast, marginal minst lika god som utgångsläget, lossningsordning, för långt gods. Kalibrering återskapar ett syntetiskt "verkligt" fordon (tomvikter och boggiandel 0,55), avvikelser och tillförlitlighetsgrad |
| `tests/store.test.ts` | 3 | Ångra/gör om |
| `tests/cmo123.test.ts` | 6 | CMO123: registervärden, 19/28 t-villkor, tomvikt återskapas exakt, vägningarna inom ±100 kg, 18 pallar (A1 6 464 / boggi 19 876 kg, fixpunkt via bisektion), lämna kvar 591 kg |
| `tests/placement.test.ts` | 4 | Bästa plats: tom EAO533 + 900 kg → roterad längst bak, marginal 33,52 % (handberäknat); oberoende kontroll mot rutnät av andra lägen; ingen tillåten plats flaggas; får inte plats → null |
| `tests/registry.test.ts` | 2 | Migrering av sparade profiler: verifierade registeruppgifter vinner, egna inmatningar och mätningar behålls |
| `tests/capacity-unloading.test.ts` | 18 | Lastkapacitet (handberäknade zoner: 879 kg vid framstam, 2 215 kg mitt, 2 179 kg vid bakkant; oberoende kontroll mot huvudanalysen ±3 kg), lossningsförlopp (A1 9 296 → 9 502 → 9 504 kg; överlast mitt i rundan), snabbfyllning (högsta antal per palltyp/orientering), bruttoviktens 95 %-band (±592,6 kg) |
| `tests/remedy.test.ts` | 7 | Åtgärdsförslag mot verifierade gränser: minst 59 cm, högst 112 cm, rekommenderat 75 cm (marginal 4,649 %), 69 cm om framstammen sitter 10 cm längre fram, 59–140 cm med 19 t boggi, avlastning 1 085 kg vid för hög bruttovikt; 58 cm ger A1 8 001 kg, 59 cm 7 979 kg; systematisk osäkerhet breddar A1-bandet |
| `tests/regulations-source.test.ts` | 9 | Varje rad i bilaga 1–4 (och släpvagnstabellen) jämförs automatiskt med den sparade författningstexten |

## Oberoende verifiering

De förväntade värdena i fysiktesterna är beräknade separat, för hand och med ett fristående Python-/numpy-skript.
De är inte motorns egna utdata. Exempel för första lastscenariot:

```
x_last = 1,045 + (3·(0,6+1,8+3,0+4,2) + 5,4)/13 = 3,675769 m
x_eff  = 0,6·4,700 + 0,4·6,055 = 5,242 m
R_boggi,last = 11 700 · 3,675769 / 5,242 = 8 204,216 kg
A1 = 5 800 + 11 700 − 8 204,216 = 9 295,78 kg
A2 = 4 371 + 0,6 · 8 204,216   = 9 293,53 kg
A3 = 2 914 + 0,4 · 8 204,216   = 6 195,69 kg
```

## Gränssnittstest (manuellt med Playwright/Chromium)

Följande gick igenom:

* Dra-och-släpp med mus på desktop. Axeltrycken uppdaterades (A1 9 296 → 9 055 kg).
* Ångra återställde värdena.
* Pekdragning på emulerad Pixel 7.
* Ingen horisontell scroll på emulerad iPad.
* Lyft stödaxel gav "ÖVERLAST".
* Optimeraren utvärderade 272 kandidater och visade 4 planer.
* 3D-läget (v0.8, Chromium med SwiftShader): pekdragning från kajen till flaket gav 0 → 1 pall på flaket,
  och HUD:en uppdaterades. Dragning tillbaka gav 1 → 0. Kameravyerna renderades.
* Inga JavaScript-fel i konsolen.

## Saknas

Jämförelse med verkliga vågmätningar. Inga mätningar fanns tillgängliga.
