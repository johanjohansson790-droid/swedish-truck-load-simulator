# Testresultat

Körning 2026-11-28, v0.12.0 (`npm test`, Vitest 2.1.9, Node 22): **700 tester, 700 godkända, 0 underkända.**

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
| `tests/access.test.ts` | 12 | Åtkomst: öppningar ur fordonsprofilen (CMO123 bak + vänster, EAO533 bak), korridor bakifrån/från sidan, pall framför en annan i samma fil blockeras, filen bredvid fri (kant mot kant), delvis överlapp blockerar, staplad pall blockerar inte, uttag från sidan, lossning stopp för stopp (ok, blockerat med angivna hinder, sidoöppning löser, gods utan stopp blockerar) |
| `tests/weighing.test.ts` | 17 | Överlastavgift handräknad enligt lag (1972:435): taxans trappsteg, axel 3 050 kg → 10 000 kr, boggi 3 250 kg → 6 800 kr (2 000 kg avdrag), inom avdraget → 0 kr, bruttovikt 3 000 kg/3 axlar → 8 000 kr, högsta beloppet (5 §), flera enheter; ur regelutvärdering för CMO123 (A1 mot registrets 9 000 kg; boggi med A2 inom avdraget → 3 200 kr). Vägning: reproducerbar, utan osäkerhet = beräknat, riskskattning stämmer med andelen överlastade vägningar (±0,12), samlad dom med känd teknisk gräns nära |
| `tests/longitudinal.test.ts` | 6 | Längsdynamik: effektbegränsad (0,9·345 kW/5 m/s − rullmotstånd) och friktionsbegränsad (0,8·N_driv·g) acceleration mot handräkning, tyngre bil accelererar långsammare, profilen stannar exakt vid målet inom 0–5 m/s, triangelprofil mot analytisk topphastighet och tid |
| `tests/stability.test.ts` | 4 | Tippgräns stel kropp: tom CMO123 g·T/(2h) = 0,915 g med A2 (1,83 m) först, A1 g·2,05/2; ensidig last gör högerkurvan kritisk; inre hjulsidan ≈ 0 vid gränsen; lastöverföring vid inbromsning ΔA1·L = m·a·h |
| `tests/securing.test.ts` | 9 | Lastsäkring: krav 0,8/0,5/0,5, blockeringskedja mot framstam, glipa 2 cm räknas som kontakt (10 cm inte), stöd kräver överlapp, tre pallar i bredd blockerade i sidled, friktion 0,6 räcker åt sidorna men inte framåt, tippning (0,8·0,6 < 0,6; hög last tippar), provbromsning glider till närmaste stöd |
| `tests/models.test.ts` | 5 | 3D-modellens mått: däckdiameter 385/55 R22,5 = 995 mm, 315/70 R22,5 = 1 012,5 mm; CMO123 bakkant 8 676 mm, främre överhäng 1 225 mm; EAO533 främre överhäng 1 455 mm |
| `tests/missions.test.ts` | 17 | Uppdrag: alla 6 lösbara (lösning bland optimerarens kandidater), tunga pallar bak ger överlast i "Fullt flak", stödaxel uppe + last bak ger överlast, fel lossningsordning nekas, för lite last på BK2 nekas, "kan inte fastställas" ger aldrig godkänt; poäng handräknade (980 p/3★, 650 p/1★, tak för drag, aldrig negativ), rekord |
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
* v0.9 (endast 3D, 1600×900 och 1366×768, Chromium med SwiftShader):
  * Uppdrag 1: en pall drogs med musen från kajen till flaket. Golvet visade gröna zoner under dragningen.
    Resten lastades med Tab+F. Kör iväg gav avfärd och resultat (1 000 p, tre stjärnor).
  * Uppdrag 4 lastades i fel ordning. Kör iväg nekades med "Stopp 1 lastat bakom stopp 2 (gods blockeras vid
    lossning)".
  * Fritt läge visade grundscenariot med åtgärdsförslag.
* Windows-appen (Electron 33) startade under Xvfb och visade startmenyn med 7 kort. Den portabla .exe-filen byggdes
  med electron-builder. Ikonen bäddades inte in, eftersom det kräver Wine på Linux.
* v0.10 (Chromium med SwiftShader, 1600×900):
  * Uppdrag 1: en pall drogs ovanifrån till skåpets bakre del, och pallyften körde in den. Ett försök att lägga en
    pall framför den i samma fil nekades med "Pallyften kommer inte fram – Pall 1 står i vägen. Lasta framifrån och
    bakåt."
  * Resten lastades med Tab+F. Kör iväg gav dörrstängning, körning till axelvågen och avläsning axel för axel
    (A1 7 290 kg på tavlan). Resultatet blev 987 p, med vägt mot beräknat per axel.
  * Uppdraget "Kund utan kaj" klarades.
  * Fritt läge: "Till vågen" med grundscenariot gav överlast på A2 och boggin och 0 kr i överlastavgift (inom avdraget).
  * Fordonsbyte till EAO533 ritade dess mått.
* v0.11: körningen till vågen i "Fullt flak" visade inbromsning 1,8 m/s² med A1 dynamiskt 9 560 kg (statiskt 8 420 kg;
  handkontroll m·a·h/L ≈ 25 340·1,8·1,3/5,3/9,81 ≈ 1 140 kg). Hög grafiknivå (GTAO, glöd, MSAA, 4096-skuggor)
  renderade utan fel. Renderingsloopen står still när inget händer.
* Inga JavaScript-fel i konsolen.

## Saknas

Jämförelse med verkliga vågmätningar. Inga mätningar fanns tillgängliga.
