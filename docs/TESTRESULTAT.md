# Testresultat

Körning 2026-12-01, v1.4.1 (`npm test`, Vitest 2.1.9, Node 22): **1 150 tester, 1 150 godkända, 0 underkända (49 testfiler).**

| Fil | Tester | Innehåll |
|---|---|---|
| `tests/physics.test.ts` | 525 | Handberäknade fall (tvåaxlig balk, EAO533-geometri, 13 pallar, lyft stödaxel, boggi 50/50, 60/40, 70/30, elastisk modell med aktiv mängd, lateral fördelning, bromsning, lutning), felaktiga indata och 500 slumpade egenskapstester (kraftjämvikt, momentjämvikt, massbalans, lateral momentbalans, lyft axel = 0) |
| `tests/regulations.test.ts` | 34 | Gränsfall för axel-, boggi- och bruttoviktsgränser i BK1–BK4, villkoret för 19/28 t (tre-värd logik), "kan inte fastställas", juridiskt vs tekniskt, osäkerhetsband |
| `tests/combination.test.ts` | 7 | Fordonståg och koppling: UNECE R55 D/Dc och V-värde (`V = a·max(1, X²/L²)·C` med tre-värd fjädringslogik 1,8/2,4 m/s²) samt stödlastens hävstångsverkan på CMO123 (`analyzeWithCouplingLoad`), TrF 4 kap. 13 § 1–2 st inkl. bilaga 1 släpvagnstabell, saknat D-värde på EAO533 → "kan inte fastställas" |
| `tests/cargo.test.ts` | 11 | Kollision (kontakt vs 1 cm överlapp), rotation, gränser, stapling, första lastscenariot, profilkonsistens |
| `tests/optimizer-calibration.test.ts` | 12 | Planer är kollisionsfria och utan överlast vid både avgång och delavlastning (framaxelfällan på CMO123), marginal minst lika god som utgångsläget, lossningsordning, för långt gods. Kalibrering återskapar ett syntetiskt "verkligt" fordon (tomvikter och boggiandel 0,55), avvikelser och tillförlitlighetsgrad |
| `tests/store.test.ts` | 3 | Ångra/gör om |
| `tests/cmo123.test.ts` | 6 | CMO123: registervärden, 19/28 t-villkor, tomvikt återskapas exakt, vägningarna inom ±100 kg, 18 pallar (A1 6 464 / boggi 19 876 kg, fixpunkt via bisektion), lämna kvar 591 kg |
| `tests/placement.test.ts` | 4 | Bästa plats: tom EAO533 + 900 kg → roterad längst bak, marginal 33,52 % (handberäknat); oberoende kontroll mot rutnät av andra lägen; ingen tillåten plats flaggas; får inte plats → null |
| `tests/registry.test.ts` | 2 | Migrering av sparade profiler: verifierade registeruppgifter vinner, egna inmatningar och mätningar behålls |
| `tests/capacity-unloading.test.ts` | 18 | Lastkapacitet (handberäknade zoner: 879 kg vid framstam, 2 215 kg mitt, 2 179 kg vid bakkant; oberoende kontroll mot huvudanalysen ±3 kg), lossningsförlopp (A1 9 296 → 9 502 → 9 504 kg; överlast mitt i rundan), snabbfyllning (högsta antal per palltyp/orientering), bruttoviktens 95 %-band (±592,6 kg) |
| `tests/remedy.test.ts` | 7 | Åtgärdsförslag mot verifierade gränser: minst 59 cm, högst 112 cm, rekommenderat 75 cm (marginal 4,649 %), 69 cm om framstammen sitter 10 cm längre fram, 59–140 cm med 19 t boggi, avlastning 1 085 kg vid för hög bruttovikt; 58 cm ger A1 8 001 kg, 59 cm 7 979 kg; systematisk osäkerhet breddar A1-bandet |
| `tests/access.test.ts` | 12 | Åtkomst: öppningar ur fordonsprofilen (CMO123 bak + vänster, EAO533 bak), korridor bakifrån/från sidan, pall framför en annan i samma fil blockeras, filen bredvid fri (kant mot kant), delvis överlapp blockerar, staplad pall blockerar inte, uttag från sidan, lossning stopp för stopp (ok, blockerat med angivna hinder, sidoöppning löser, gods utan stopp blockerar) |
| `tests/weighing.test.ts` | 17 | Överlastavgift handräknad enligt lag (1972:435): taxans trappsteg, axel 3 050 kg → 10 000 kr, boggi 3 250 kg → 6 800 kr (2 000 kg avdrag), inom avdraget → 0 kr, bruttovikt 3 000 kg/3 axlar → 8 000 kr, högsta beloppet (5 §), flera enheter; ur regelutvärdering för CMO123 (A1 mot registrets 9 000 kg; boggi med A2 inom avdraget → 3 200 kr). Vägning: reproducerbar, utan osäkerhet = beräknat, riskskattning stämmer med andelen överlastade vägningar (±0,12), samlad dom med känd teknisk gräns nära |
| `tests/longitudinal.test.ts` | 10 | Längsdynamik: effektbegränsad (0,9·345 kW/5 m/s − rullmotstånd) och friktionsbegränsad (0,8·N_driv·g) acceleration mot handräkning, tyngre bil accelererar långsammare, profilen stannar exakt vid målet inom 0–5 m/s, triangelprofil mot analytisk topphastighet och tid; bromsstart och farttak inom ett grovt tidssteg (0,001/1,37/45 m: sträcka, fart och läge följer accelerationen), står kvar utan drivgrepp |
| `tests/stability.test.ts` | 5 | Tippgräns stel kropp vs. 2-sektions torsionsmodell (`torsionalRolloverThreshold` med ramvridning `|φ_bak − φ_fram|`, P-delta och null vid okänd spårvidd): tom CMO123 g·T/(2h) = 0,915 g med A2 först; ensidig last; inre hjulsidan ≈ 0 vid gränsen; lastöverföring vid inbromsning |
| `tests/securing.test.ts` | 27 | Lastsäkring enligt TSFS 2017:25: formsluten last utan surrning 1 och 2 lager ur riktlinjerna avsnitt 6.3 (`formFitCapacity` 8 498 kg / 472 kg per pall, `stackedFormFitCapacity` övre lager vs. hel stapel), tippande högt gods i provbromsning/provsväng; krav 0,8/0,5/0,5 och 0,6 vid tipprisk, μ 0,2 utan intyg; förstängning ≤ 15 cm; friktion; tippning b > c·d; väggar EN 12642 (tabell 1, L/XL, okänd → null); provbromsning och provsväng |
| `tests/lashing.test.ts` | 19 | Surrning EN 12195-1 och 15 § surrningspunkter: direktsurrning (`directDiagonalSliding` 3 122,3 kg vid μ = 0 samt `direct` i `lashingPlan`: 4 band/kryss, genomförbart vid μ = 0 och golvögletakning `directCappedByAnchor`), fästpunktskapacitet `min(LC_band, LC_fästpunkt)` och överbelastad/okänd fästpunkt (`anchorCheck`); avsnitt 6.2.4 samverkan överfall + grimma (`2,0 + 8,2 = 10,2 t`) och 6.2.6 dubbel tippkontroll (`topOverTippingDual`: 8,9 / 8,1 t); ekv. 10, 16 och 35; rader; deformerbart gods |
| `tests/road.test.ts` | 22 | Transportenergi vid 80 km/h (`cruiseEnergyBudget`) och fjärdepotensslitage (`roadWearEsal`: 16 t enkelaxel = 8 × 8+8 t boggi); termisk bromsbelastning i nedförsbacke (`downhillBrakePower`); riktningsberoende godsgäns och framåttippning, hjälpbromsgrepp i nedförsbacke, jämviktsfart i uppförsbacke; stoppsträcka i backe, friktionscirkel, start i backe och kurvgräns |
| `tests/securing-source.test.ts` | 7 | Lastsäkringens siffror jämförs med sparade källtexter: TSFS 7 §, 8 §, 16 §, samtliga rader i bilaga 1 (inkl. betong 0,7/0,55), EN 12642-provkrav, säkerhetsfaktorer samt avsnitt 6.2.4, 6.2.6 och 6.3 |
| `tests/vehicle-dynamics.test.ts` | 9 | CMO123 VEB+: 327/357 kW ger 66/72 km/h (8 %, 25 t), inget märkt verifierat; extern tippgräns 0,46 (0,34–0,57) / 0,41 (0,34–0,54) validerar, felaktigt spann nekas; Motorbroms 26 t/300 kW/8 % mot formeln, okänd effekt → null; tippgräns med krängning 0,60 → 0,577 g (h 1,5, h_r 0,8, 5 °/g), 0 °/g = stel; bromsfördelning: vid gränsen s·m·a = μ·g·N(a) på låsande axel, ideal fördelning ger μ·g; validering av summa 100 % |
| `tests/drive.test.ts` | 34 | Provkörning (grundmodell + 4-DOF): manuell I-Shift-växling (`manualGear`, övervarvningsskydd), extern släpmassa/dragkrokskraft (`externalMass_kg`, `externalLongForce_N`), ESC/RSP (ytterframhjulsbromsning förhindrar vältning)/ASR/ABS, körbar backlutning (`−8 %` bromsvärme vs. VEB+, `+12 %` uppför), externt skvalpmoment (`rollTorque_Nm`), 12-stegs växellåda + VEB+-nedväxling, termisk bromsfading över 320 °C, krängningspendel med dynamisk översläng i älgtest, tvåvägskoppling (`cogShiftY_m`, `rollImpulse_Nms`), 2-DOF däckdynamik med fungerande motstyrning; tvågruppers sidogrepp, VEB+ på is, under-/överstyrning, asymmetrisk tippgräns, friktionsellips på gods, start, broms och back |
| `tests/trailer.test.ts` | 5 | Centralaxel-skåpkärra (`trailer.ts`): handräknad geometrisk inskärning `R − √(R² + d_oh² − L_t²)` (0,565 m vid R 16 m), släpets krängningsfrekvens och RWA 60/80, stadig vänsterkurva med inåtgenande ledvinkel, backningsinstabilitet till 45°-varning och 70°-knäckstopp, samt tvåvägskopplat älgtest (18 t skåpkärra ger äkta RWA > 1,15 och tynger 42 t-accelerationen) |
| `tests/full-trailer-drivetrain.test.ts` | 8 | 2-leds 24 m 4-axligt fullsläp (`full32`) & varvtalsberoende motorvridmomentskurva (`engineTorqueAtRpm`): handräknad 2-leds inskärning `fullTrailerOffTracking` (`1,806 m` vid `R = 16 m`), `analyzeTrailerCombination` (`0 kg` stödlast, `56 t` tågvikt, högre RWA än 1-leds kärra), realtids-`stepTrailer` (dollyled `ψ₁` + vändkransled `ψ₂`, 2-leds RWA `> 1,25` i 72 km/h, 2-leds backning med `70°`-stopp, DUOMATIC EBS vs fördröjd släpbroms), handräknat maxvridmoment `T_max = 345 kW / ω(1 400 rpm) ≈ 2 353,2 Nm` i gröna bandet, laddtrycksfall, konstant effekt & regulatoravtrappning, samt 56 t backtagning i `+8 %` (växel 6 i grönt fält vs lugging på växel 10) |
| `tests/bk4-trailer-loads.test.ts` | 5 | 5-axligt 25,25 m BK4-fullsläp (`full38`) & släpets lastfördelning (`applyTrailerLoadPreset`, `computeTrailerAxleLoads`): handräknad 2-leds inskärning `2,316 m` vid `R = 16 m` (`+0,51 m` mer än `full32`), exakt balkjämvikt på 38 t BK4 (`balanced` dolly `15,96 t ≤ 18 t` / trippel `22,04 t ≤ 24 t`; `front` dolly `23,76 t > 18 t` + Steiners sats + högre led-1-RWA; `rear` trippel `29,84 t > 24 t`; `high` `+0,48 m` TP & lägre `f_φ`), centralaxelkärra `box12` (`front` `S = 2 954 kg > 1 500 kg`; `rear` negativ lyftande stödlast `S = −954 kg` & högre RWA), realtids-`stepTrailer` med bevarat `3,15 m` dollyavstånd och kraftigt ökad krängning för `high`, samt DUOMATIC fördröjd släpbroms på 38 t BK4 |
| `tests/slosh.test.ts` | 5 | Housners vätskeskvalpmodell och fri-yta-effekt (`slosh.ts`): handräknad egenfrekvens (`0,884 Hz`), konvektiv massa (`238 kg`) och virtuell TP-höjning (`0,128 m`) för 60 % fylld 1 000 l IBC, 100 % full / ≤ 5 % / fast pall = 0 skvalp, sammanställning av 4 IBC (`+1,54 cm`), dynamisk skvalpförskjutning och eftersvängning med krängningsmoment |
| `tests/pneumatics-wind.test.ts` | 6 | Pneumatiskt 2-kretssystem (`pneumatics.ts`: handräknad svälltid `1 − e^(−1)`, bromspumpning → lågtrycksvarning `< 6 bar` & fjäderbroms `< 4,5 bar`, varvtalsstyrd kompressorladdning, längre stoppsträcka i 4-DOF) samt aerodynamisk sidvind & stormbyar (`wind.ts`: handräknad `F_y = 10 418,8 N`, krängmoment, weathercocking med släp vs. medvindsgir på baktung solo-bil) |
| `tests/tyres-splitmu.test.ts` | 5 | Däckens radialfjädring, kontaktyta, pneumatiskt eftersprång & Split-μ (`tyres.ts` + `drive.ts`): handräknad `δ_z = 45,03 mm` & kordalängd `L_c = 413,7 mm` vid 4 500 kg enkelhjul, avtagande rattmoment vid framvagnsglidning, handräknat Split-μ bromsgirmoment `68,65 kNm` (`null` vid okänd spårvidd), 4-DOF Split-μ nödbroms (EBS GMA/ESC vs rå girning) samt Split-μ backstart med mekanisk diffspärr (och urkoppling `> 30 km/h`) |
| `tests/blowout.test.ts` | 10 | Däckpunktering i enkelmontage fram vs. dubbelmontage bak (`tyres.ts` + `drive.ts`): handräknade `ΔF_x = 10 304,3 N` och `M_z = −10 561,9 Nm` + spindelbultsavböjning `δ_pull` och `C_α`/`μ`-tapp för `FR`/`FL` (4 500 kg) mot `RR` dubbelmontage (5 500 kg: `ΔF_x = 4 234,0 N`, `M_z = −3 874,1 Nm`, `δ_pull = 0`), stillastående lutning, `analyzeBlowout` (`null` vid okänd spårvidd) samt 4-DOF realtidskörning (högerdrag utan styrning, rakstabilisering + högerlutning med vänster motstyrning, förstärkt `|M_z|` vid panikbromsning, samt mildare `RR`-avvikelse än `FR`) |
| `tests/suspension-hydroplaning.test.ts` | 7 | Vattenplaning (NASA TN D-2056: handräknad `v_p = 6,34·√p_kPa`, 2 mm vs 12 mm mönsterdjup, grepp-/eftersprångskollaps i 4-DOF och `null` vid lyft axel), 1-nods däcktermik (torr sladd vs 6 mm vattenkylning), 2-DOF vertikal fjädring & ISO 8608 vägprofiler (`f_s`, `f_u`, DLC, handräknad Eisenmann `1 + 6·DLC² + 3·DLC⁴`, vägbula → hjulstuds & greppfall), DUOMATIC 2-lednings släpbroms (EBS vs fördröjd ventil, katastrofbroms `< 4,5 bar`), UNECE R13 bilaga 10 kompatibilitet, samt släpets bromsfading och vattenplaning med ökad påskjutskraft i dragstången |
| `tests/driving-tests.test.ts` | 13 | Körprovsmotor & banrekord (`drivingTests.ts`): 13 snabbstarts-presets (kaj + 12 automatiska körprov inkl. **Släpbackning Kajport B**), ISO Älgtest, 0–80 m bromsprov, Kurvcirkel R 16 m, 5-portars slalom, Backficka B2, Isbroms Split-μ, Vattenplaning 6 mm, 24 m Rondell & Svepprov, Backprov +8 %, Punkteringsprov 70 km/h och Hallandsåsen −8 %, samt sparade personbästa |
| `tests/inertia.test.ts` | 6 | 3D-tröghetstensor och hanteringsmodell (`inertia.ts`): däckens sidostyvhet & lastkänslighet, Steiners sats för tom bil + hantellast vs. mittlast (`I_zz`, `κ_z`), P-delta-avstyvning och krängningspendel (`f_φ`, `ζ_φ`, översläng), statisk snedlutning `φ_0`, samt effekt av upplyft stödaxel A3 på `K_us` och rullstyvhet |
| `tests/cargo-dynamics.test.ts` | 7 | Tvåvägskopplad realtids-lastfysik (`cargoDynamics.ts`): glidning mot handräknad `a_y − μ·g`, väggkollision med krängningsimpuls `J_φ`, surrat gods, sidotippning, **framåttippning** under hård inbromsning (fritt vs. mot framstam), **ändlig klämkraft** (`clampForces_N`: 1 band glider, 4 band håller) och **fallande travat pall** (`w = 1,2 → 0 m`) |
| `tests/turning.test.ts` | 5 | Styrgeometri och svepbredd: Ackermann-identiteten `cot δ_y − cot δ_i = T/L`, medstyrande stöd-/pusheraxel, boggiskrubb (CMO123 = 0, stel 6×4 = handräknat moment och μ-oberoende styraxelkvot, okänd styrbarhet → null) samt EU:s vändcirkelprov 12,50 / 5,30 m på CMO123 (inre radie 8,362 m, korridor 4,138 m, bakutsväng 66,6 cm) |
| `tests/gpu.test.ts` | 2 | Grafikkort: RTX 3070 Laptop och Apple M5 = eget/högprestanda, Apple GPU på iPadOS ej integrerad PC-grafik, Ryzens Radeon(TM) Graphics = inbyggt, Radeon RX = eget, SwiftShader = programvara |
| `tests/models.test.ts` | 5 | 3D-modellens mått: däckdiameter 385/55 R22,5 = 995 mm, 315/70 R22,5 = 1 012,5 mm; CMO123 bakkant 8 676 mm, främre överhäng 1 225 mm; EAO533 främre överhäng 1 455 mm |
| `tests/rendering.test.ts` | 9 | Isolerat PBR- och post-processinglager (`src/rendering/`): garanti mot dubbel ACES tone mapping, kvalitetsprofiler (`low`/`medium`/`high`/`ultra`), nordisk `Sky` + väderkopplad atmosfär (`LightingRig.setWeather`: regn/snö/is/klart) + skuggbias + sub-texel skuggsnapping, PBR-klarlack/stål/gummi/aluminium/Fresnel-glas/blankis/vattenbassäng (`transmission = 0`) + aktiva HDR-lyktor & oberoende bromsskiveglöd för dragbil och släp (`toneMapped: false`), anisotropisk `AsphaltMaterial` (`SRGB` vs `NoColorSpace`, anti-tiling `0,68–0,92`), `PostProcessingPipeline` (`RenderPass → N8AOPostPass → EffectPass(bloom, ACES)`), strikt `dispose()` samt arkitekturisolering (`src/physics/` fri från `three`, `SimulationCanvas` utan `useState`) |
| `tests/missions.test.ts` | 55 | Uppdrag: alla 24 lösbara (inkl. **Uppdrag 22 Stålcoilen från SSAB** med 8 §-klossning, **Uppdrag 23 Fjärrtåget Göteborg–Luleå** med tvådelat BK4-ekipage och **Uppdrag 24 Kundlossning med motviktstruck** med stående pappersrullar från vänstersidan, samt Uppdrag 1–21); tunga pallar bak/fram ger överlast, "kan inte fastställas" ger aldrig godkänt; *Säkrad last*; instruktören; spärrbalk; poäng handräknade, rekord |
| `tests/v039-audit-downhill.test.ts` | 19 | Handräknad verifiering av v0.39.0: Hallandsåsen −8 %, uppdrag 21, Volvo-modulerad släpsträckbroms, 2×2 Schur-komplement lateral dragkrokskoppling + `dt ≤ 0`-skydd, lag (1972:435) 4 § fordonstågsavgift, CMO123 `maxCenterAxleTrailer_kg = 24 000 kg`, enkelaxel-/obestämdhetsskydd, konkav boggibracketing, tabellkalibrering, `wind.ts`, IBC-synk, diagonalsurrning + spärrbalk i `report.ts`, `unloading.ts`, samt kollisionstest mot samtliga 4 `YARD_BUILDINGS` |
| `tests/v100-pro-edition.test.ts` | 16 | Handräknad verifiering av **v1.0.0 ("Proffsutgåvan")**: rullande cylindriskt gods & klossning (`c_rull = √(2Rh−h²)/(R−h)`, `minWedgeHeight_mm(0,6, 0,8) = 132 mm`, stålvagga `tan 39°`, okänd klosshöjd → `null`/ej godkänt, glidfriktion hindrar ej rullning, 140 mm kloss → `wedged` & 0 band), 3D solid-cylinder rullfysik (`a = ⅔(a − 0,01g)` & `rollAngleRad`), flakmeter `LDM` & EUR-platser (`18 EUR = 7,20 LDM`, staplat = `0` extra golv-LDM), ekipagelastning Bil + Släp (`CMO123 + box18` live stödlast `S` & negativ `S`, `CMO123 + full38` BK4 dolly/trippel, explicit `estimated`-proveniens på alla 4 typsläp, `store.ts` undo/redo), körbar motviktstruck (`forklift.ts`: handräknad framåt-tippkvot `0,57` lågt vs `1,77` högt under `4 m/s²` broms, bakhjulsstyrd Ackermann & tippning), Körprov #12 *Släpbackning Kajport B* (`TRAILER_DOCK_ZONE` kollisionsfrihet mot alla byggnader, godkänd backning, fällknivsstopp `> 65°`, solo underkänns), Uppdrag 22–24 samt LDM/8 §/ekipage i `report.ts` |
| `tests/v110-driving-realism.test.ts` | 10 | Handräknad verifiering av **v1.1.0 ("Körkänsla, Släpfysik & Smarta Förarkontroller")**: hastighetsadaptiv Volvo VDS-styrning (`40°` i låg fart vs `~16,7°` i `70 km/h` och `16,0°` i `85 km/h`), back-ratthållning i krypback vs snabb självcentrering framåt, kopplingskryp (`Idle Creep` + `Auto-Hold`), `2,5 s` Backstartshjälp (`Hill-Hold`) i `+8 %` motlut, Farthållare + Utförsfarthållare (`I-Cruise` i `−8 %` med automatisk VEB+ utan bromsvärme + urkoppling på fotbroms), Web Gamepad / Logitech G29-ratt-tolk, I-Shift `Skip-Shift` (`D3 → D5` lätt vs `D1` tungt i `+8 %`) + dubbla backväxlar `R1`/`R2`, pneumatisk dollyspärr (`ψ₂ → 0°` under `15 km/h` & automatisk urkoppling i fart), centralaxelsläps dynamiska vertikala dragkrokslast (`hitchVertForce_N`) & kopplingsklonk samt prediktiv 3D-spårprognos |
| `tests/v111-qa-bugfixes.test.ts` | 10 | Regressionstester för **v1.1.1 ("QA- och Kvalitetspatch")**: 3D-cylindrars radie/axel/klossplacering (`rollAxis: 'v'` vs `'u'`), motviktstruckens `forkLoadOffset_m` mot `carriedAnchor`, Körprov #12 `ψ₂`-fällknivskontroll på fullsläp, pekskärmsratt i back + gamepad-drift + VEB+ över farthållare + stegfri bromsblandning + förarmerad Hill-Hold, låst dolly vid `13,5°` i 3D-spårprognos, säkringsmål för EUR-pallar utan falskt rullningslarm, avvisning av tomma kalibreringsmätningar, `Dolly`/`Trippel`-etiketter i `LiveStrip`, synlig `A1` + rödmarkering av för låg kloss i `PrintLoadSheet` samt resursisolering på `companion`/släp |
| `tests/chassis-lab.test.ts` | 13 | Chassi- och axellabb (v1.2.0): tom override ger identisk profil, originalprofilen muteras aldrig och flyttade axlar märks preliminära/beräknade; tomvikten bevaras exakt vid axelflytt, minsta däckfrigång 1 020 mm; laggränser vid ändrat axelavstånd (boggi 1,15 m → 16 t, 1,37 m → 19 t, 1,85 m → 20 t, ≥ 2,0 m → två enkelaxlar; 4 kap. 13 § 3 m vs 4 m); vändradie och boggiskrubb; flyttbara axelgrupper på typsläp (stödlast S, full38 trippelspridning 24 → 21 t); ångra/gör om med dragsammanslagning; 3D-axelsynk och `AxleLabPanel` |
| `tests/chassis-lab-sweep.test.ts` | 85 | Sveptest över många axel- och gruppflyttar på CMO123, EAO533 och alla fyra typsläp: massa, moment, geometri och giltig analys bevaras; överlastavgift och HUD för två enkelaxlar (≥ 2,0 m) |
| `tests/coupling-traction-drive.test.ts` | 7 | VBG-koppling på gården (`couplingDock.ts`: fångsttrattens gränser), boggipress/släpaxellyft/backlås (`tractionAssist.ts`: bevarad boggivikt, +30 % över 11,5 t, avtrappning 26–30 km/h), krypväxel C1/RC1 ≤ 3,6 km/h, I-Roll, boggipress i `stepDrive` och lägre rullmotstånd med lyft släpaxel |
| `tests/double-deck-thermo.test.ts` | 6 | Bomplan (1,25 m-sektioner, 34 kg/sektion, frihöjd, stöd och sektionsöverlast, bomvikter i `analyze()`), 2-zons mellanvägg (65 kg punktlast, kollision, fel temperaturzon, förstängning när den är låst), ECAS-kajnivellering och store-reducer med ångra-sammanslagning |
| `tests/powertrain.test.ts` | 9 | Drivlina (v1.4.0): EAO533 V8 2 700 Nm med GRSO925R × 3,27:1 och CMO123 LNG med uppskattat vridmoment, däckrullradie ur 315/70 R22,5, rotationsmasstillägg γ_m(g), växlingstider (split/huvud/range), kopplingsvärme, motortermik och BSFC, dragkraftsdiagram, Drivlinelabb i store och `stepDrive` med drivlina |
| `tests/v141-review-fixes.test.ts` | 15 | Regressionstester för **v1.4.1 (granskning av v1.2.0–v1.4.0)**: gods mot låst mellanvägg prövas mot väggens egen kapacitet 800 daN (8 t ger 47 088 N > 8 000 N → klarar inte, tidigare godkänt mot framstammens 50 000 N; 1 t → kan inte fastställas eftersom kapaciteten är uppskattad; bakåt mot väggen; spärrbalk före väggen), gods på Plan 2 mot väggens övre del (H − h)/H enligt riktlinjerna avsnitt 6.3 (5,4 t: 31 784 N > 24 038 N; okänd höjd → kan inte fastställas; spärrbalk + Plan 2 mot bakdörrarna), lastsäkringspanelens texter samt att fordonskortet visar "Okänd" i stället för "Verifierad" när källa saknas |
| `tests/report.test.ts` | 2 | Svenskt beräkningsbesked (`formatLoadReport`): förbehåll, axeltryck, uttryckligt "kan inte fastställas" för okända gränser/karossklass/surrningspunkter, varning vid delavlastning och intygskrav för friktion |
| `tests/regulations-source.test.ts` | 14 | Varje rad i bilaga 1–4, släpvagnstabellen och alla 4 rader i TrF 4 kap. 13 § 1 st jämförs automatiskt med den sparade författningstexten. Definitionerna av boggi (< 2 m) och trippelaxel (< 5 m) i lag (2001:559) 2 § jämförs ordagrant med `AXLE_GROUP_DEFINITION`, hänvisningen i lag (1972:435) 1 a § kontrolleras, och gränsfallen 1,999/2,000 m (boggi) och 4,999/5,000 m (trippelaxel) prövas i regelutvärderingen |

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
* v0.39 (Chromium live E2E mot Vite dev-server): startmeny med `v0.39.0` och samtliga 21 uppdrag; Uppdrag 21
  (*Hallandsåsen med 41 t ekipage*) öppnar provkörning med enkelrads-`.topbar-drive` (`54,7 px`), noll överlappning i
  `.track-stack` och nedre-vänster live-backspegel; `Släp 18 t`, `Utför −8 %`, `Sträck [H]` (`STRÄCK`-lampa + `11 kN`
  sträckning), `Punka HB` och `Däck OK` verifierade; `Rondell` och `Backe +8 %` med `BK4 38 t` utan byggnadskollisioner;
  Fritt läge (`Gods` 2-kolumnsformulär utan överlapp, `Säkring` med `.table-scroll`, `Regler` 2-axlig 25 t släpkärra med
  `Max släpkärrevikt 24 000 kg` och `Överlastavgift fordonståg (4 §): 30 000 kr`, CMO123 boggikurva i `VehiclePanel`,
  uppdaterad `Hjälp` med `T`/`H` och 4 §, samt kontrollvägning utan HUD-överlapp och dold `.skip-tip` när rapporten
  öppnas).
* Inga JavaScript-fel i konsolen.

## Saknas

Jämförelse med verkliga vågmätningar. Inga mätningar fanns tillgängliga.
