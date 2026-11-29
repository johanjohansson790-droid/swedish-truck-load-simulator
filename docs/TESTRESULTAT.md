# Testresultat

Körning 2026-11-29, v0.24.0 (`npm test`, Vitest 2.1.9, Node 22): **801 tester, 801 godkända, 0 underkända.**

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
| `tests/longitudinal.test.ts` | 10 | Längsdynamik: effektbegränsad (0,9·345 kW/5 m/s − rullmotstånd) och friktionsbegränsad (0,8·N_driv·g) acceleration mot handräkning, tyngre bil accelererar långsammare, profilen stannar exakt vid målet inom 0–5 m/s, triangelprofil mot analytisk topphastighet och tid; bromsstart och farttak inom ett grovt tidssteg (0,001/1,37/45 m: sträcka, fart och läge följer accelerationen), står kvar utan drivgrepp |
| `tests/stability.test.ts` | 4 | Tippgräns stel kropp: tom CMO123 g·T/(2h) = 0,915 g med A2 (1,83 m) först, A1 g·2,05/2; ensidig last gör högerkurvan kritisk; inre hjulsidan ≈ 0 vid gränsen; lastöverföring vid inbromsning ΔA1·L = m·a·h |
| `tests/securing.test.ts` | 26 | Lastsäkring enligt TSFS 2017:25: formsluten last utan surrning ur riktlinjerna avsnitt 6.3 (CMO123 kod L → 8 498 kg / 472 kg per pall, kod XL med μ 0,30 → full nyttolast, okänd → null), tippande högt gods i provbromsning/provsväng; krav 0,8/0,5/0,5 och 0,6 vid tipprisk, μ 0,2 utan intyg; förstängning med sammanlagt fritt utrymme ≤ 15 cm (10 cm ok, 16 cm inte, 14/16 cm mot framstammen), kortaste kedjan väljs, stöd kräver överlapp, staplat gods ej förstängt; friktion 0,6 räcker i sidled men inte framåt, 0,2 räcker ingenstans; tippning b > c·d (0,6·0,7 > 0,40; förskjuten tyngdpunkt); väggar EN 12642: hela riktlinjernas tabell 1 (7,8–25,4 t), 0,4 P, sidoväggar L med μ 0,2 = full nyttolast, bakvägg 3 100 daN, okänd klass → kan inte fastställas, vägglast summerad över kedjan, för tung last mot L-framstam; provbromsning och provsväng |
| `tests/lashing.test.ts` | 14 | Exempel 1: ekv. 10 → 13,7/1,7 t, ekv. 35 → 7,5 t; grimmans geometri handräknad; grimma ersätter överfallssurrning framåt (1 grimma för 2 100 kg).  Surrning EN 12195-1 mot riktlinjernas exempel: ekv. 10 → 16,0 t sida, 2,0 t fram, 16,0 t bak; ekv. 35 → 8,2 t; ekv. 16 → 8,9 och 8,1 t; avrundning av antal band; rader; handräknat 7 band framåt (205 kg/band); förstängd rad med friktionsmatta → 0 band; deformerbart gods; tippning med c_y 0,6; μ = 0 ej genomförbart |
| `tests/road.test.ts` | 20 | Riktningsberoende godsgäns och framåttippning (0,4 g < 0,6 g), hjälpbromsgrepp i nedförsbacke (is ger för lågt drivgrepp när A2 avlastas framåt), jämviktsfart i uppförsbacke med luftmotstånd, fartspärr och grepp; stoppsträcka i 8 % nedförsbacke g(μcosθ − sinθ), is i 12 % stannar inte, friktionscirkeln vid 70 km/h R 100 m, sladd när a_y > μg, kombinerat fall bevarar axellaster och total (inte linjärt).  Väglag: stoppsträcka 80 km/h torrt = 53,7 m, is 8 × torr; start i backe (residual ≈ 0 vid gränsen, jämförelse med formel utan lastöverföring, halare väg → mindre backe, stödaxel uppe → större backe, fullt lastad med A3 uppe: framaxeln avlastas först och A2 överlastad); kurvgräns √(a·R) (sladd, tippning, gods, okänd tippgräns); godsets sidogräns (glider vid μ·g, tippar vid g·b/d) |
| `tests/securing-source.test.ts` | 6 | Lastsäkringens siffror jämförs med sparade källtexter: TSFS 7 §, 8 §, 16 §, varje rad i bilaga 1, väggarnas provkrav L/XL med tak, säkerhetsfaktorer, typiska STF/LC och kraftbalansen i avsnitt 6.3 |
| `tests/vehicle-dynamics.test.ts` | 9 | CMO123 VEB+: 327/357 kW ger 66/72 km/h (8 %, 25 t), inget märkt verifierat; extern tippgräns 0,46 (0,34–0,57) / 0,41 (0,34–0,54) validerar, felaktigt spann nekas; Motorbroms 26 t/300 kW/8 % mot formeln, okänd effekt → null; tippgräns med krängning 0,60 → 0,577 g (h 1,5, h_r 0,8, 5 °/g), 0 °/g = stel; bromsfördelning: vid gränsen s·m·a = μ·g·N(a) på låsande axel, ideal fördelning ger μ·g; validering av summa 100 % |
| `tests/drive.test.ts` | 17 | Provkörning: asymmetrisk tippgräns (vänster-/högerkurva) och sidoförstängning i friktionsellipsen; kombinerad godsbelastning (friktionsellips vid 10 m/s, tan δ = 0,075 och mild broms 0,2 mot 2,0 m/s²: glider endast kombinerat); friktionscirkel på drivaxeln (10 m/s, tan δ = 0,2: 2,365 m/s² rakt fram, 1,331 m/s² i kurvan, hjulspinn); dynamisk drivaxellast (start 2,383 m/s² statiskt och 2,642 m/s² med k = 400 kg/(m/s²); hjälpbroms på is ger lägre retardation när drivaxeln avlastas); friktionscirkeln vid inbromsning i kurva (≈ 2,92 m/s²), VEB+ 327 kW: 0,958 m/s² torrt / 0,577 m/s² på is (drivgreppet);  start (μ·N_driv·g − C_rr·m·g)/m, is, broms μ·g + motstånd utan att backa, riktning −X, backväxel 2,5 m/s, R = L/tan δ och a_y = v²/R, sladd vid μ·g (tippning först), varningsordning gods 0,2 g → hjullyft 0,4 g → tippning 0,45 g, gods framåt vid inbromsning, rattens hastighet |
| `tests/gpu.test.ts` | 1 | Grafikkort: RTX 3070 Laptop = eget, Ryzens Radeon(TM) Graphics = inbyggt, Radeon RX = eget, SwiftShader = programvara |
| `tests/models.test.ts` | 5 | 3D-modellens mått: däckdiameter 385/55 R22,5 = 995 mm, 315/70 R22,5 = 1 012,5 mm; CMO123 bakkant 8 676 mm, främre överhäng 1 225 mm; EAO533 främre överhäng 1 455 mm |
| `tests/missions.test.ts` | 30 | Uppdrag: alla 9 lösbara (för *Vinterbacken* även med stödaxeln lyft); *Vinterbacken*: stödaxel nere ≈ 13 % < 14, uppe + last fram 15,9 % utan överlast, uppe + last bak överlast;  (lösning bland optimerarens kandidater; för *Säkrad last* även tät uppställning från framstammen), tunga pallar bak ger överlast i "Fullt flak", stödaxel uppe + last bak ger överlast, fel lossningsordning nekas, för lite last på BK2 nekas, "kan inte fastställas" ger aldrig godkänt; *Säkrad last*: 3 + 3 band (≈ 618 kg/band bakåt), tvärställt 2 + 2 + 2, två filer mitt i = 9 band, för långt bak = 7 band/rad framåt, okänd karossklass ger inte godkänt; instruktören; spärrbalk (2 × 800 daN räcker för 10,6 kN, 1 × 800 inte, okänd kapacitet); poäng handräknade (980 p/3★, 650 p/1★, tak för drag, aldrig negativ), rekord |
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
* v0.13 (Chromium med SwiftShader, 1600×900):
  * Säkringsfliken med grundscenariot: alla 18 pallar förstängda i alla riktningar. Vägglasten framåt är
    7 649 daN, och "kan inte fastställas" visas eftersom karossklassen är okänd.
  * Sju pallar längst fram gav bandplanen 8 + 8 + 4 band (bakåt styr, μ 0,2, STF 250 daN). Med *monterade* ritas
    80 banddelar i 3D och pallarna märks "surrad".
  * Provsväng (K): en osäkrad pall gled åt höger.
  * Väglaget byttes med V: regn vid vått, snöfall vid snö, inget nederbörd vid is.
  * Körningen till vågen på is bromsade med 1,0 m/s² (μ·g).
  * Uppdrag 1 klarades med 961 p och tre stjärnor.
* v0.14: *Säkrad last* lastades med Tab+F. Alla fyra mål blev uppfyllda, instruktören sade "Tryck Enter" och
  resultatet blev 1 000 p med tre stjärnor. I fritt läge gav två spärrbalkar à 800 daN "✓ 1 276 av 1 600 daN"
  bakåt, och balkarna syntes i 3D.
* v0.17: *Vinterbacken* spelades med snöfall. Med lasten fram och A3 nere klarade bilen 10,1 %, och instruktören
  pekade mot drivaxeln. När A3 lyftes blev alla mål uppfyllda, och vågen visade A2 10 790 kg.
* v0.19: Provkörning med P. Gas, sväng och broms gav mätarvärden, och Esc ställde tillbaka bilen vid kajen. Dag,
  kväll och natt testades: på natten lyste gatlyktor och strålkastare. Testmiljön ritar 3D i mjukvara och ger få
  bilder per sekund. Ultra kunde därför inte prestandatestas här, utan på målmaskinen (RTX 3070).
* v0.20: Ultra med våt asfalt på natten. Pölarna, speglingen av bilen och glansen från lamporna syntes. B gav
  hjälpbroms i provkörningen.
* Inga JavaScript-fel i konsolen.

## Saknas

Jämförelse med verkliga vågmätningar. Inga mätningar fanns tillgängliga.
