# Versionshistorik

## 2.18.0 – 2026-12-06

**"Nästa generations 120 Hz-fysik i `@stls/core` (Sidvind, tvåvägs IBC-skvalp, Split-μ, klimat-°C, luftfjädrad förarstol & live-punktering)"** — kopplar samman projektets samtliga verifierade fysikmodeller till 100 % i den motoroberoende 120 Hz-kärnan (`src/engine/headlessSession.ts`, `src/engine/protocol.ts`, `src/ui/ue5Bridge.ts`) för både grundspelet och UE 5.8 PC-versionen.

* **Tvåvägs IBC-vätskeskvalp & godskollisionsimpulser (`src/engine/headlessSession.ts`):**
  * Korrigerade parametern `totalVehicleMass_kg` i `initSloshSystem(...)` (tidigare mottog den `floorHeight_m`) och kopplade tillbaka `slosh.rollTorque_Nm`, `slosh.pitchTorque_Nm`, `slosh.cogShiftX_m/Y_m` samt `cargoStep.rollImpulse_Nms/pitchImpulse_Nms` direkt in i 4-DOF `stepDrive`.
* **Aerodynamisk sidvind & stormbyar på dragbilen (`computeWindForces` + `gustAtTime`):**
  * Öppna broar och blåsiga fjällpass påverkar nu även dragbilens skåp/hytt med verklig sidokraft, girmoment, krängningsmoment och luftmotstånd.
* **Sann vänster/höger hjulspårssampling, broskarvar, Split-μ & svenskt klimat:**
  * ISO 8608-vägprofilen samplas separat för vänster och höger hjulspår (`±halfTrack`), broskarvar (`bridgeJoints_s`) ger distinkta fjädrings- och kamerastötar (`bridgeJointBump`), utglidning mot snö-/grusvägren ger asymmetrisk `muLeft` ≠ `muRight` (`splitMuActive`) som aktiverar EBS GMA-girmomentkompensation, och svensk klimattemperatur (`-12 °C` Vinterfjället, `+2 °C` Norrland, `+11–14 °C` E4/Kaj) styr däck- och bromstermik.
* **Luftfjädrad förarstol, axelrullning & live däckpunktering (`triggerBlowout`):**
  * 2:a ordningens luftfjädrad förarstol (`cabSeatHeave_m`, ~1,6 Hz, `ζ = 0,34`), fysisk sidolutning per axel (`axleRoll_rad`) samt valfri live-däckpunktering (`triggerBlowout('FL'|'FR'|'RL'|'RR'|'none')` & `window.__stlsUe5TriggerBlowout`).
  * Utökat `StlsDriveFrameSnapshot` & `StlsAxleVisualState` med `axleRoll_rad`, `tyreTemp_C`, `cabSeatHeave_m`, `windSpeed_ms`, `windDir_rad`, `muLeft`, `muRight`, `splitMuActive`, `skidMode`, `sloshIntensity`, `waterDepth_mm`, `blowoutWheel`, `bridgeJointBump` och `fuelRate_lPer100km`.
* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 367 tester i 72 testfiler** (3 nya djupgående fysiktester i `tests/engine-protocol.test.ts`), `npm run build`, `npm run build:single`, `npm run export:ue5` samt `python3 scripts/verify-ue5-webui.py` (`RGBA=(0,0,0,0)`, 0 fel).

## 2.17.0 – 2026-12-06

**"Full UE 5.8 grundspelsparitet i `@stls/core` & CEF-bryggan"** — ger `StlsHeadlessEngine` och `src/ui/ue5Bridge.ts` 1:1-paritet med hela grundspelets rutt-, provbane-, truck- och karriärloop (samt synkar `VERSION` i `package.json`, `desktop/package.json` och `src/ui/App.tsx` till `2.17.0`).

* **Komplett svensk ruttloop i `StlsHeadlessEngine` (`src/engine/protocol.ts`, `src/engine/headlessSession.ts`):**
  * **Stopp 1 live-delavlastning (`evaluateStop1Live`)**, **Polisens flygande kontrollplats (`evaluateRouteInspection`)**, **BK2-brokontroll (`evaluateBridgeCrossing`)**, ATK-fartkameror, fortkörning, kollisioner, väghändelse-badges och **Stopp 2 Transportrapport 3.0 + Eco-Coach (`buildRouteReport`, `analyzeRouteTelemetry`)**.
  * Startposition på rutt anpassad efter tåglängd (`startS ≥ 16 m` så 34,5 m HCT alltid startar helt på vägen).
  * **Kopplade släp & HCT-enheter direkt på lastkajen** (`articulatedUnits` i `StlsDockSceneSnapshot`), **provbanehopp (`jumpToTrack`)**, **trafiktäthet (`cycleTrafficDensity`)**, **boggilyft (`toggleTagAxleLift`)** och **gaffeltruck-plockning/avlastning (`toggleForkliftCarry`)** med exakt samma åtkomst- och kollisionsregler som `forkliftController.ts`.
* **Tvåvägs karriär-, kontrakts- och dygnssynk (`src/ui/ue5Bridge.ts`, `src/ui/App.tsx`):**
  * Slutförda rutter i UE 5.8 anropar `handleRouteCompleted` i `App.tsx` så **Karriärsaldot (SEK), Frakttavla-kontrakt, Flotta & Verkstad-slitage, Körjournal och Medaljer** uppdateras live.
  * Egna släp-/semiprofiler, däckmönsterdjup, `routeSecuring`, aktivt kontrakt, dygnsläge (`day`/`dusk`/`night`) och truckläge synkas åt båda håll.
* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 364 tester i 72 testfiler** (2 nya helhets- och ruttlooptester i `tests/engine-protocol.test.ts`), `npm run build`, `npm run build:single`, `npm run export:ue5` samt `python3 scripts/verify-ue5-webui.py` (`RGBA=(0,0,0,0)`, 0 fel).

## 2.16.6 – 2026-12-06

**"Gaffeltruck marknivå-fix (`y = 0`) i `StlsHeadlessEngine`"** — korrigerar ett saknat `y = 0`-argument i `initForkliftState(...)` i `src/engine/headlessSession.ts` (upptäckt av vår autonoma UE 5.8 RTX 3070-skärmdumpsgranskning!) så att gaffeltrucken alltid startar i marknivå (`y = 0`, `z = 4,2 m` till vänster om det öppna skåpet, vänd in mot lasten).

* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 362 tester i 72 testfiler** (utökat med `forklift.y === 0`-kontroll i `tests/engine-protocol.test.ts`), `npm run build`, `npm run build:single`, `npm run export:ue5` samt `python3 scripts/verify-ue5-webui.py`.

## 2.16.5 – 2026-12-06

**"UE 5.8 CEF WebUI startmeny-bypass & automatiserad Playwright Pre-Flight"** — startar UE 5.8 CEF WebUI (`?ue5=1`) direkt i planerings-HUD:en utan den heltäckande startmenydialogen (`src/ui/App.tsx`) så att mitten av viewporten alltid är 100 % genomskinlig (RGBA `0,0,0,0`) bakom `Tab`-panelen, samt lägger till headless Chromium/Playwright-förkontrollen `scripts/verify-ue5-webui.py` (verifierar transparens pixel-för-pixel, 0 konsolfel samt live 120 Hz `__stlsUe5StartDrive`/`__stlsUe5StepFrame`/`__stlsUe5StepForklift`).

* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 362 tester i 72 testfiler**, `npm run build`, `npm run build:single`, `npm run export:ue5` samt `python3 scripts/verify-ue5-webui.py` (`RGBA=(0,0,0,0)`, 0 fel).

## 2.16.4 – 2026-12-06

**"UE 5.8 CEF WebUI full genomskinlighet (`#root`) & `__stlsUe5SetVisible`"** — fixar att `#root` tidigare behöll bakgrundsfärgen `#0b0f14` i UE 5.8:s CEF-overlay (`src/ui/styles/app.css`) samt lägger till `window.__stlsUe5SetVisible(bool)` + `?ue5=1&hidden=1` i `src/ui/ue5Bridge.ts` så att 3D-vyn alltid är 100 % fri och genomskinlig vid start och bakom planeringspanelen.

* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 362 tester i 72 testfiler**, `npm run build`, `npm run build:single` och `npm run export:ue5`.

## 2.16.3 – 2026-12-06

**"UE 5.8 Steg 3: Gaffeltruck V8-brygga (`__stlsUe5StepForklift`)"** — utökar `src/ui/ue5Bridge.ts` med `window.__stlsUe5StepForklift` så att den körbara Ackermann-gaffeltrucken (med verklig bakhjulsstyrning och framåt-tippgräns ur `src/physics/forklift.ts`) även kan köras i realtid i UE 5.8:s 3D-lastkaj via inbyggd Chromium V8.

* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 362 tester i 72 testfiler** (utökat med gaffeltruck-V8-test i `tests/engine-protocol.test.ts`), `npm run build`, `npm run build:single` och `npm run export:ue5`.

## 2.16.2 – 2026-12-06

**"Inbyggd Chromium V8 120 Hz-körloop för UE 5.8 utan tredjepartsplugins"** — utökar `src/ui/ue5Bridge.ts` med en delad, live-synkad `StlsHeadlessEngine` och globala ingångar (`__stlsUe5StartDrive`, `__stlsUe5StepFrame`, `__stlsUe5RefreshDock`) som kör 120 Hz 4-DOF-substeg direkt i UE 5.8:s inbyggda Chromium V8 (`SWebBrowser::ExecuteJavascript` → `pushdriveframejson`) utan att Puerts behöver installeras på UE 5.8.

* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 362 tester i 72 testfiler** (utökat V8-körtest i `tests/engine-protocol.test.ts`), `npm run build`, `npm run build:single` och `npm run export:ue5`.

## 2.16.1 – 2026-12-06

**"UE 5.5 CEF WebUI-overlay (`?ue5=1`)"** — kopplar React-planeringsgränssnittet (lastkaj, fordons-/släpguider, SVG-lastdiagram och A4-lastblad) direkt till Unreal Engine 5.5:s `SWebBrowser`/`UStlsWebUiBridge` (`window.ue.stlsbridge`) utan att ladda Three.js/WebGL i UE5-läget.

* **Transparent CEF WebUI-läge (`src/ui/ue5Bridge.ts`, `src/ui/App.tsx`, `src/ui/styles/app.css`, `scripts/export-ue5-fixtures.mjs`):**
  * När appen öppnas med `?ue5=1` eller med `window.ue.stlsbridge` hoppas `<Scene3D>` över helt (0 WebGL-kontexter), bakgrunden görs genomskinlig så UE 5.5-scenen syns bakom sidopanelen, varje last-/fordons-/axeländring synkas live via `pushDockStateToUe5` och *Provkörning* / *Kör svensk rutt* startar körningen direkt i UE 5.5 via `requestUe5StartDrive`.
  * `scripts/export-ue5-fixtures.mjs` paketerar nu även fristående `dist-core/stls-webui/index.html` för lokal offline-laddning i UE 5.5.
* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 362 tester i 72 testfiler** (inkl. nytt `ue5Bridge`-test i `tests/engine-protocol.test.ts`), `npm run build`, `npm run build:single` och `npm run export:ue5`.

## 2.16.0 – 2026-12-06

**"Unreal Engine 5.5 Fas 0: Headless Domänkärna (`@stls/core`), Motorprotokoll & Golden-Vector-export"** — förbereder projektet som enda sanningskälla (Single Source of Truth) för den nya separata Windows-exklusiva **Unreal Engine 5.5**-versionen i det privata systerrepot `swedish-truck-load-simulator-ue5` utan att påverka befintlig webb-/iPad-PWA eller Electron-app. Samtliga skyddade referensfiler (`CMO123.ts`, `EAO533.ts`, `TYP_DRAGBIL_6X4.ts`, `se-data.ts`, `TRAILER_PRESETS` och `HCT_PRESETS`) är helt oförändrade.

* **Motoroberoende headless-skikt (`src/engine/protocol.ts`, `src/engine/headlessSession.ts`, `src/engine/index.ts`):**
  * Strikt typat SI-motorprotokoll (`STLS_ENGINE_PROTOCOL_VERSION = 1`) helt fritt från React, Three.js och DOM (`StlsDockSceneSnapshot`, `StlsDriveTickInput`, `StlsDriveFrameSnapshot`, `StlsDriveAudioFrame` 1:1 för MetaSounds, `StlsGoldenVectorSuite`). All `provenance` och `null`-fält (`steered: boolean | null`, saknad skåphöjd) bevaras oförändrade.
  * `StlsHeadlessEngine`: orkestrerar `analyze`, `securingAnalysis`, `lashingPlan`, `analyzeEkipage`, `analyzeHctCombination`, `buildTestDriveSpec`, 4-DOF `stepDrive` (inkl. `steeringFeelTorque_Nm` för USB-ratt Force Feedback), 2-DOF `stepSuspension`, `stepTrailer`, 1–3-ledat `stepMultiArticulation`, `stepCargoDyn`, `stepSloshSystem`, 4-punkts hyttfjädring, `stepForklift` samt alla 4 svenska rutter med `stepRouteEvents` och IDM `stepTraffic` (både direkt objekt-API och JSON-metoder för Puerts Dynamic Delegates).
  * `generateGoldenVectorSuite()`: exporterar deterministiska orakel för statisk jämvikt (`CMO123` tom/lastad/lyft `A3`, `EAO533`), TSFS 2017:25 lastsäkring, 34,5 m A-dubbel HCT samt 600 steg @ 120 Hz 4-DOF-körsekvens.
* **Kärnbunt & UE5-fixture-export (`vite.core.config.ts`, `scripts/export-ue5-fixtures.mjs`, `package.json`, `.gitignore`):**
  * `npm run build:core`: bygger självförsörjande DOM-fri `dist-core/stls-core.js` (`615,8 kB`) och CommonJS `dist-core/stls-core.cjs` (`616,8 kB`, för Puerts `require('stls-core.cjs')`) på `316 ms`.
  * `npm run export:ue5`: kör automatiskt V8-röktest i ren Node utan DOM och genererar `dist-core/ue5-fixtures/{vehicles,routes,golden-vectors}.json` (`3` fordon + släp/HCT/truckar, alla `4` svenska 3D-rutter och Golden Vectors).
* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 361 tester i 72 testfiler** (100 % gröna, inkl. 4 nya tester i `tests/engine-protocol.test.ts`), `npm run build` (`1,61 s`), `npm run build:single` (`1,42 s`, `2 537 kB`), `npm run export:ue5` (`v2.16.0`, 0 varningar) samt bit-för-bit exakt E2E-verifiering av `ue5-bootstrap.js` + `stls-core.cjs` mot `golden-vectors.json` (`dx = 0, dz = 0, dh = 0`).

## 2.15.0 – 2026-12-06

**"Kopplat Hel-ekipage Lossningsförlopp, Lastsäkrings-jämförare & Full A4-Lastdiagram-paritet"** — knyter ihop *Lossning*- och *Lastsäkring*-flikarna till full hel-ekipageparitet över dragbil, dragstångssläp och 16,5–34,5 m HCT-fordonståg, lägger till lastsäkrings-jämförare med 1-klicks åtgärd, ger full A4-lastdiagram-paritet i utskriftsbladet (`Ctrl+P`) för släp och HCT-enheter, samt bryter ut `SecuringPanel.tsx` ur `PhysicsPanels.tsx` (~575 rader bantat). Samtliga skyddade referensfiler (`CMO123.ts`, `EAO533.ts`, `TYP_DRAGBIL_6X4.ts`, `se-data.ts`, `TRAILER_PRESETS` och `HCT_PRESETS`) är helt oförändrade.

* **Kopplat Hel-ekipage Lossningsförlopp & Gemensam 3D-förhandsgranskning (`src/trainUnloading.ts`, `src/ui/components/UnloadingPanel.tsx`, `src/ui/components/MissionCard.tsx`, `src/report.ts`, `src/ui/components/PrintLoadSheet.tsx`, `src/ui/components/AppModals.tsx`, `src/ui/App.tsx`):**
  * Ny ren TS-modul `src/trainUnloading.ts` (`trainUnloadingPlan`, `autoNumberTrainStopsFromRear`): utvärderar hela fordonståget vid Avgång och efter varje unikt stoppnummer genom exakta `analyzeEkipage` resp. `analyzeHctCombination` så att stödlast `S`, kingpin-kaskad `U` (`S2 → L1 → dragbil`), drivaxelandel `%` och kombinationskontroller uppdateras exakt per stopp — inklusive svenska lossningsordningstips (`orderHints`) vid negativ `S`/`U` eller för låg drivaxelandel.
  * `UnloadingPanel.tsx` visar en klickbar **hel-ekipage lossningstabell** (`Dragbil`, `Stödlast S` / `Kingpin U`, `Drivandel`, `Tågvikt`, `Status`) samt 1-klicksknappen **`Numrera hela ekipaget bakifrån`** (bakre enheten `Släp`/`S2` först, sedan `Bil`/`S1`, i ett atomärt `Ctrl+Z`-steg via `applyTrainSplit`).
  * 3D-förhandsgranskningen av lossningsstopp (`previewUnloadStop`) gäller nu samtidigt över hela ekipaget (dragbil, släp vid Kajport B / `companion` samt alla HCT-enheter), så att 3D-vyn, `LiveStrip`, `AxleGauges` och `S`/`U` speglar det verkliga delavlastade tåget.
  * `MissionCard`, `.txt`-beräkningsbeskedet (`report.ts`, sektion 2) och grafiska A4-lastbladet (`PrintLoadSheet.tsx`, avsnitt 4) redovisar nu hela ekipagets lossningsförlopp (även på skåplös dragbil + HCT).
* **Lastsäkrings-jämförare & Utbruten `SecuringPanel.tsx` (`src/physics/securingAdvisor.ts`, `src/ui/components/SecuringPanel.tsx`, `src/ui/components/PhysicsPanels.tsx`):**
  * Ny ren TS-modul `src/physics/securingAdvisor.ts` (`compareSecuringOptions`): kör exakta `securingAnalysis` + `lashingPlan` för friktionsmatta (`μ = 0,60`, märkt *kräver intyg*), spärrbalk (2 st), grimma framåt (`LC 2 000 daN`), diagonalsurrning (`LC 2 000 daN`) och `STF 500 daN` och sorterar efter störst bandbesparing.
  * `SecuringPanel` och `SecuringSettings` utbrutna ur `PhysicsPanels.tsx` till egen komponent `src/ui/components/SecuringPanel.tsx` (med bakåtkompatibel re-export), utökad med **hel-ekipage bandöversikt** (*"Hela fordonståget: X band totalt"*, inkl. vägg-/8 §-varning) samt tabellen **"Så kan du minska antalet band"** med 1-klicks **`Använd`**-knapp i fritt läge (dold när uppdragets premiss låser inställningarna).
* **Full A4-Lastdiagram-paritet (`src/ui/components/PrintLoadSheet.tsx`):**
  * Avsnitt 5 i grafiska A4-lastbladet (`Ctrl+P`) ritar nu även kompakta `<LoadCapacityChart compact />` (`.ps-cap-chart`) för tillkopplat släp (inkl. `trailerDoubleDeck`, `trailerThermoWall` & `couplingBounds`) och för varje lastbar HCT-enhet (`S1`/`L1`/`S2`, inkl. bakre kingpinlast `extraLoads` på B-dubbel `L1` & kingpin-gränser).
* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 357 tester i 71 testfiler** (100 % gröna, inkl. 9 nya tester i `tests/v215-train-unloading-securing-advisor.test.ts`), `npm run build` (`2,39 s`), `npm run build:single` (`2,18 s`, `2 537 kB`), `npm run desktop:prepare` (`v2.15.0`, `2,78 s`) samt live headless Chrome CDP-verifiering (`verify_v215_live.mjs`, **0 konsol- och 0 sidfel**).

## 2.14.0 – 2026-12-05

**"Interaktivt Lastdiagram (Lastkapacitetskurva), Hel-ekipage Dynamik (64–74 t fordonståg) & Snabbjämförelse (Före / Efter)"** — knyter ihop axel- och ekipageanalysen med ett interaktivt lastdiagram för alla lastbara enheter (och kompakt i A4-lastbladet), hel-ekipagedynamik på fordonstågets verkliga bruttovikt (inkl. 2-axlig dolly och 64–74 t HCT), snabbjämförelse axel-för-axel (Före / Efter) samt GitHub Actions-uppgradering till Node 24. Samtliga skyddade referensfiler (`CMO123.ts`, `EAO533.ts`, `TYP_DRAGBIL_6X4.ts`, `se-data.ts`, `TRAILER_PRESETS` och `HCT_PRESETS`) är helt oförändrade.

* **Interaktivt Lastdiagram & 3D-kapacitetszonparitet (`src/capacity.ts`, `src/ui/components/LoadCapacityChart.tsx`, `src/ui/components/PrintLoadSheet.tsx`, `src/ui/three/sceneTypes.ts`, `src/ui/three/dockPointerController.ts`, `src/ui/styles/app.css`, `src/ui/App.tsx`):**
  * `capacityProfile()` i `src/capacity.ts` utökad med `doubleDeck`, `thermoWall`, `couplingBounds` (stödlast `S` på släpkärra och kingpinlast `U` på semitrailer) samt tomhetsvakt för skåplösa dragbilar (`category === 'tractor'`).
  * Ny komponent `LoadCapacityChart.tsx`: interaktiv SVG-lastkapacitetskurva i *Axlar*-fliken för dragbil, släp och HCT-enheter (`S1`/`L1`/`S2`, dold på skåplös dragbil) med färgkodade styrande gränser (Framaxel, Axeltryck, Boggi/Trippel, Bruttovikt/Totalvikt, Stödlast `S`/Kingpin `U`, Axel lyfter), streckad valbar referenskurva för tomt fordon, TP-markör, termoväggslinje, axelmarkörer samt live hovrings-/pekavläsning.
  * Kompakt utskriftsläge (`compact`, `.ps-cap-chart`) inkluderat direkt under avsnitt 2 i grafiska A4-lastbladet (`PrintLoadSheet.tsx`, `Ctrl+P`).
  * 3D-kapacitetszonerna vid golvdragning (`dockPointerController.ts`) matas nu med `doubleDeck`, `thermoWall`, `activeHctExtraLoads` (bakre kingpinlast på B-dubbel `L1`) och `couplingBounds` så 3D-zonerna speglar exakt samma gränser som lastdiagrammet.
* **Hel-ekipage Dynamik (64–74 t fordonståg) & utbruten ren modul (`src/physics/road.ts`, `src/physics/dynamicsSummary.ts`, `src/ui/components/PhysicsPanels.tsx`, `src/ui/App.tsx`):**
  * `startability`, `tractionComparison`, `downhillAuxBrakeHold` och `uphillBalanceSpeed` i `src/physics/road.ts` utökade bakåtkompatibelt med valfri `trainMass_kg?: number` så backtagning, motorbroms (VEB+) och uppförsbacke räknas på hela fordonstågets verkliga bruttovikt när släp eller HCT är kopplat.
  * ~160 rader inline-dynamiklogik utbruten ur `App.tsx` till den nya rena TS-modulen `src/physics/dynamicsSummary.ts` (`computeDynamicsSummary` & `computeTrainCargoLimits`): räknar backtagning, VEB+, 6 km bromsvärme, uppförsbacke och 80 km/h transportenergi på `trainGross_kg`, summerar **totalt vägslitage (`trainWear` ESAL)** över samtliga axlar i hela fordonståget (inkl. 2-axlig dolly `D1` via `cascade.units[].perAxleLoads_kg`, t.ex. 11 axlar på 34,5 m A-dubbel), aggregerar IBC-skvalp över hela tåget, listar aktivt kopplat släp (inkl. egen släpprofil) överst med `★` i RWA-/bromssynktabellerna och fångar osäkrat gods i `S1`/`L1`/`S2` (med enhetsmärkning) även på skåplös dragbil + HCT.
  * `DynamicsPanel` i `PhysicsPanels.tsx` visar tydlig fordonstågsbanderoll (`Hela HCT-fordonståget` / `Hela ekipaget`, tågbruttovikt, totalt axelantal, `S`/`U` och drivaxelandel av tåget) samt ny ESAL-rad för hela tåget.
* **Snabbjämförelse (Före / Efter), `TrainOptimizerView`-polish & GitHub Actions Node 24 (`src/comparison.ts`, `src/ui/components/LoadComparisonCard.tsx`, `src/ui/components/TrainOptimizerView.tsx`, `.github/workflows/{ci,pages,windows}.yml`):**
  * Ny ren TS-modul `src/comparison.ts` (`captureLoadSnapshot`, `diffLoadSnapshots`) och komponent `LoadComparisonCard.tsx` i *Axlar*-fliken: frys nuvarande lastläge med **`📌 Spara referensläge`** och följ live `Δ`-skillnader axel-för-axel, bruttovikt, tågbruttovikt, kopplingslast `S`/`U`, drivaxelandel och minsta marginal (med grön/röd marginalfärgning, `Uppdatera` och `Rensa`).
  * `TrainOptimizerView.tsx` vidarebefordrar nu aktiv termovägg (`truckThermoWall` / `trailerThermoWall`) till `MiniTop` även i hel-ekipagevyn (`ekipage`).
  * Samtliga 3 GitHub Actions-flöden (`ci.yml`, `pages.yml`, `windows.yml`) uppgraderade till Node 24-kompatibla major-versioner (`actions/checkout@v6`, `actions/setup-node@v6`, `actions/upload-artifact@v6`, `actions/download-artifact@v7`).
* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 348 tester i 70 testfiler** (100 % gröna, inkl. 13 nya tester och handräknade 74 t-fysikorakel i `tests/v214-capacity-dynamics-comparison.test.ts`), `npm run build` (`2,63 s`), `npm run build:single` (`1,93 s`, `2 516 kB`), `npm run desktop:prepare` (`v2.14.0`, `2,75 s`) samt live headless Chrome CDP-verifiering (`verify_v214_live.mjs`, `FORCE_LOW=1`, `1280 × 800`: `CMO123` `LoadCapacityChart` SVG + streckad tom-referenskurva → `LoadComparisonCard` spara/laständring/live `Δ`/rensa → `Ctrl+P` `PrintLoadSheet` med kompakt `.ps-cap-chart` → `TYP6X4` HCT `Dynamik` med `Hela HCT-fordonståget` / `11 axlar` / `Totalt vägslitage hela tåget` ESAL → dold kurva på dragbil & synlig på `S1`, **0 konsol- och 0 sidfel**).

## 2.13.0 – 2026-12-05

**"Kvalitetslyft för befintliga funktioner: HCT-/Släp-paritet, Hel-ekipage Lastsäkring i A4/Rapport & Termo-/Plan 2-Optimerare"** — lyfter befintliga funktioner till full paritet över dragbil, dragstångssläp och 16,5–34,5 m HCT-ekipage utan nya sidospår. Samtliga skyddade referensfiler (`CMO123.ts`, `EAO533.ts`, `TYP_DRAGBIL_6X4.ts`, `se-data.ts`, `TRAILER_PRESETS` och `HCT_PRESETS`) är helt oförändrade, och i uppdragsläge förblir fritt-läge-funktionerna låsta.

* **Full HCT-/Släp-paritet i kajvyn (`src/state/store.ts`, `src/remedy.ts`, `src/ui/components/LiveStrip.tsx`, `src/ui/App.tsx`):**
  * `LiveStrip` visar nu samlad tågbruttovikt, total flakmeter (`LDM`) och vertikal vändskivelast **`U`** (resp. stödlast **`S`** för nordisk kombination) även när ett HCT-ekipage är kopplat.
  * Ny atomär `moveItemAnyUnit`-åtgärd i `store.ts` (med full 1-stegs `Ctrl+Z`/`Ctrl+Y`) gör **`⇄ Till S2`** / **`Till S1`** / **`Till L1`** / **`Till dragbil`** tillgänglig i `SelectionBar` och `DockSelection` även för flerledade HCT-tåg (`adouble34`, `bdouble32`, `nordic27`).
  * `shiftRemedy` i `remedy.ts` utökad med `doubleDeck`, `thermoWall` och `couplingBounds` (kastar förslag med placeringsfel och håller `S`/`U` inom säkra gränser) — och `MissionCard` visar nu åtgärdsförslag och lossningsvarningar på **alla lastbara enheter** (dragbil, släp och HCT `S1`/`L1`/`S2`).
  * Fixat läckage där dragbilens/släpets `doubleDeck` och `thermoWall` kunde läcka till HCT-enheter eller skåplösa dragbilar: `BodyEquipPanel` döljs på skåplös dragbil (`category === 'tractor'`) och HCT-enheter, och `activeSecuring`/`activeUnload` isoleras strikt per enhet.
  * 3D-förhandsgranskning av lossningsstopp (`previewUnloadStop`), enhetliga sidopanelrubriker (`Nyckeltal`, `Axeltryck`, `Lastsäkring`, `Lossningsförlopp`, `Godslista`, `Alla kontroller och källor`) samt provbromsnings-/provsvängsmeddelanden speglar nu exakt aktiv enhet (`S1`, `L1`, `S2`, eget släp eller dragbil).
* **Hel-ekipage Lastsäkring i A4-lastblad & textrapport (`src/report.ts`, `src/ui/components/PrintLoadSheet.tsx`, `src/ui/components/AppModals.tsx`, `src/ui/App.tsx`):**
  * Ny `UnitSecuringSummary` för släp (Kaj B) och varje lastbar HCT-enhet (`S1`/`L1`/`S2`): sektion 5 i både `.txt`-beräkningsbesked och grafiskt A4-lastblad (`Ctrl+P`) redovisar nu TSFS 2017:25-lastsäkring, spännbandsantal, vägglaster och 8 § klossning för rullande gods per enhet.
  * För skåplös dragbil + HCT (t.ex. `TYP6X4` + `A-dubbel`) summerar sektion 3 nu spännbandsbehovet över HCT-enheterna i stället för att visa `0 spännband`.
* **Optimerare för Termovägg & Plan 2 (Dubbeldäck), CSV `Enhet`-rundresa & Redigera godsmall (`src/optimizer/optimize.ts`, `src/optimizer/trainOptimizer.ts`, `src/ui/components/OptimizerPanel.tsx`, `src/ui/components/OrderImportModal.tsx`, `src/ui/components/CargoPresetsBar.tsx`, `src/ui/components/CargoPanel.tsx`):**
  * `optimize()` och `optimizeTrainSplit()` (Bil + Släp) respekterar nu aktiv **2-zons termovägg** (inkl. 2-zons frys/kyl-partitionering utan väggkollisioner) och provar automatiskt **Plan 2 (dubbeldäck)** när golvytan inte räcker. `MiniTop` ritar ut termoväggens streckade cyanlinje och märker Plan 2-kollin med `P2`-badge.
  * `OrderImportModal` visar kolumnen **`Enhet`** när CSV-filen innehåller enhetsangivelser (t.ex. från egen export) och erbjuder knappen **`Importera enligt Enhet-kolumnen`** för direkt atomär import till `truck`/`trailer`/`S1`/`L1`/`S2`.
  * `CargoPresetsBar` har nu en **`✎` (Redigera)**-knapp på varje sparad godsmall kopplad till `updateCustomCargoPreset` & `updateCargoPreset`.
* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 335 tester i 69 testfiler** (100 % gröna, inkl. 11 nya tester i `tests/v213-parity-securing-optimizer.test.ts`), `npm run build` (`1,46 s`), `npm run build:single` (`1,55 s`, `2 495 kB`), `npm run desktop:prepare` (`v2.13.0`, 0 varningar) samt live headless Chrome CDP-verifiering (`verify_v213_live.mjs`: skapa & redigera godsmall `✎` → aktivera *2-zons Mellanvägg (Termo)* + optimerare med cyan linje i `MiniTop` → `TYP6X4` HCT `LiveStrip` med kingpin `U` och dold `BodyEquipPanel` → `S1`-rubrik + `⇄ Till S2` → CSV-import enligt `Enhet`-kolumnen till `S1`/`S2` → `Ctrl+P` `PrintLoadSheet` med S1/S2 lastsäkring, **0 konsol- och 0 sidfel**).

## 2.12.0 – 2026-12-05

**"Smart Hel-ekipagefördelare (Auto-split Bil + Släp / HCT), Fraktsedel-/CSV-import & Egna godsmallar"** — knyter ihop den dagliga last- och ekipageplaneringen i fritt läge med automatisk hel-ekipagefördelning bakifrån och framåt genom fysik- och regelmotorn, klistra-in/filimport av svenska fraktsedlar direkt från Excel eller CSV (samt CSV-export för rundresa), och återanvändbara egna godsmallar som visas direkt i kajväljaren och följer med bakåtkompatibelt i 1-klicks Åkeribackup (Windows ↔ iPad). Samtliga skyddade referensfiler (`CMO123.ts`, `EAO533.ts`, `TYP_DRAGBIL_6X4.ts`, `se-data.ts`, `TRAILER_PRESETS` och `HCT_PRESETS`) är helt oförändrade, och i uppdragsläge förblir funktionerna låsta så att tävlingsvillkoren inte rubbas.

* **Smart Hel-ekipagefördelare (`src/optimizer/trainOptimizer.ts`, `src/ui/components/TrainOptimizerView.tsx`, `src/ui/components/OptimizerPanel.tsx`, `src/state/store.ts`):**
  * Ny ren TS-modul `src/optimizer/trainOptimizer.ts` (noll Three.js/React) för både **Bil + Släp** (alla inbyggda typsläp `box12`/`box18`/`full32`/`full38` samt egna släpprofiler inkl. Axellabb) och **flerledade HCT-tåg** (`nordic27` Bil + S1, `bdouble32` L1 + S2, `adouble34` S1 + S2, inkl. egna påhängsvagnar).
  * **Exakt kopplingskaskad bakifrån → framåt:** optimerar alltid bakre enheten först så att stödlast `S` (centralaxelkärra) eller bakre kingpinlast `U` (`S2 → L1` i B-dubbel) matas exakt in i framförvarande enhets optimering, och verifierar sedan varje slutkandidat genom den exakta `analyzeEkipage`- respektive `analyzeHctCombination`-motorn (TrF 4 kap. 12–13 §§, bilaga 1, UNECE R55, TSFS 2025:17 och drivaxelandel).
  * Provar flera deterministiska strategier (*Balanserad hel-ekipage*, *Tyngre bak / skonar dragfordonet*, *Lägst säker stödlast S* / *Max drivgrepp fram*, *Stopp-grupperad* samt *Behåll befintlig enhetsfördelning*), lämnar alltid låsta kollin (`fixed: true`) orörda och redovisar eventuellt överfullt gods öppet som kvar på kajen (aldrig tyst borttappat).
  * Ny atomär `applyTrainSplit`-åtgärd i `src/state/store.ts` som uppdaterar bil + släp eller HCT-enheter i ett enda ångra-steg (`Ctrl+Z`).
  * Flikväxlare **`Aktiv enhet`** | **`★ Hela ekipaget (Auto-split)`** inuti `OptimizerPanel` med parallella `MiniTop`-skisser, per-enhets axeltryck/nyttolast/LDM, tågbruttovikt och kopplingslast `S`/`U`.
* **Fraktsedel-/CSV-/Excel-import & CSV-export (`src/cargo/orderImport.ts`, `src/ui/components/OrderImportModal.tsx`):**
  * Ny ren TS-modul `src/cargo/orderImport.ts`: automatisk detektion av tabb (`\t` direkt från Excel), semikolon (`;` svensk CSV) och komma (`,`), stöd för UTF-8 BOM, citattecken, svensk decimalkomma (`1,2`), tusentalsmellanslag (`1 200`), svenska/engelska rubriker, `Antal`-expansion (max 60/rad, 120/import), `Totalvikt`-uppdelning, egna mått (`mm`/`m`), `Stopp`, `Stapelbar`, `Tempzon` och `Enhet`, 3 färdiga svenska exempelordrar (`SAMPLE_ORDERS`) samt `exportCargoItemsToCsv` (semikolon-CSV med BOM för Excel-rundresa).
  * Ny modal `OrderImportModal.tsx` tillgänglig via **`Order / CSV`** i `DockBar`, **`Importera / Exportera CSV…`** i `CargoPanel` samt **Verktyg → Importera fraktsedel / CSV (Excel)** i `TopBar` med rad-för-rad-förhandsgranskning och val att ställa på kajen, lasta på aktiv enhet eller **`★ Fördela över hela ekipaget`** direkt.
* **Egna återanvändbara godsmallar & bakåtkompatibel Åkeribackup (`src/cargo/cargoPresets.ts`, `src/ui/components/CargoPresetsBar.tsx`, `DockBar.tsx`, `CargoPanel.tsx`, `fleetBackup.ts`, `useVehicleStore.ts`, `AppModals.tsx`):**
  * Ny ren TS-modul `src/cargo/cargoPresets.ts` (`CustomCargoPreset`, sparas lokalt i `stls.cargoPresets.v1`): spara valfritt markerat kolli (inkl. mått, vikt, TP-höjd, tempzon, IBC-fyllnad, stapelbarhet samt ärligt `null` för okänd klosshöjd på rullande gods) eller skapa manuellt i `CargoPresetsBar`.
  * Egna mallar dyker automatiskt upp i `<optgroup label="Egna godsmallar">` direkt i `DockBar`:s typväljare och ingår som bakåtkompatibelt valfritt fält `customCargoPresets?` i `FleetBackupFile` (`schemaVersion: 1`) med dubblettskydd och statusräknare under *Hjälp → Inställningar*.
* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 324 tester i 68 testfiler** (100 % gröna, inkl. 12 nya tester i `tests/v212-train-split-orders.test.ts`), `npm run build` (`1,65 s`), `npm run build:single` (`1,17 s`, `2 477 kB`), `npm run desktop:prepare` (`v2.12.0`, 0 varningar) samt live headless Chrome CDP-verifiering (`FORCE_LOW=1`, steg 1–18 `259 DC` kaj / `257 DC` Provkörning / `201 DC` & `74 290` trianglar Norrlands Skogsled + dedikerad live `v212Check`: `Order / CSV` på `CMO123 + full38` → `★ Fördela över hela ekipaget` → `Lastplaner & Hel-ekipagefördelare` Auto-split-flik med 2× `MiniTop` SVG → skapa & verifiera egen godsmall `"Arla Kylpall 750"` i både `DockBar` och Åkeribackup → radera rent på identisk `<canvas>`, **0 konsol- och 0 sidfel**).

## 2.11.0 – 2026-12-05

**"Egen Påhängsvagns- & Semitrailerbyggare för 16,5–34,5 m HCT"** — slutför sista pusselbiten i `HANDOFF.md` punkt 3: egna registrerade **påhängsvagnar / semitrailers och B-dubbel link-trailers** direkt ur registreringsbevis del 1 med live skalriktig 2D-sidoprofil, full TrF 4 kap. 17/17 f § & TSFS 2025:17-integration, 3D-fysik, ruttläge, kontrollvägning, optimering, ärlig hybrid-proveniens i A4-lastblad/`.txt`-besked och bakåtkompatibel 1-klicks Åkeribackup (Windows ↔ iPad). Samtliga skyddade referensfiler (`CMO123.ts`, `EAO533.ts`, `TYP_DRAGBIL_6X4.ts`, `se-data.ts`, `TRAILER_PRESETS` i `src/physics/trailer.ts` och inbyggda `HCT_PRESETS`-värden i `src/physics/multiArticulation.ts`) är helt oförändrade.

* **Ren domänbyggare & utökad flerledsfysik (`src/vehicles/semiBuilder.ts`, `src/physics/multiArticulation.ts`):**
  * Ny ren TS-modul `src/vehicles/semiBuilder.ts` (noll Three.js/React) med 3 svenska mallar (`semi_3ax_136` 3-axlig 13,6 m, `semi_2ax_city` 2-axlig ~10,5 m city-semi, `link_3ax` 3-axlig 7,8 m B-dubbel-link med bakre vändskiva), `defaultSemiDraftForTemplate`, `customSemiToDraft`, `createCustomSemiProfile`, `updateCustomSemiProfile` (bevarat `id`, regnr-dubblettskydd), `duplicateBuiltinSemiAsCustom` (noll antagna gränser/utrustning), `duplicateCustomSemi` (100 % nedgradering av `verified`/`measured` → `preliminary`), `customSemiToArticulatedSpec`, `customSemiToProfile`, `exportCustomSemiJson`, `parseCustomSemiJson`, `sanitizeStoredCustomSemis` samt `computeSemiLegalGeometryHints`.
  * **100 % strikt proveniens:** tomma valfria fält (`F.1`, maxlast, `N.1–N.3`, tekn. axelgrupp, max kingpintryck `K`, höjder, temperaturkontroll `2,60 m`, luftfjädring, tvillingmontage, lyftbar 1:a axel, medstyrande sista axel, öppningar, däckdimension) sparas strikt som `null` (`status: 'unknown'` → *"kan inte fastställas"*). `2,60 m` skåpbredd godkänns aldrig utan uttryckligt `isTemperatureControlled: true`.
  * `src/physics/multiArticulation.ts`: `liftableFirstAxle` och `steeredLastAxleUpTo30kmh` breddade till tre-värda `boolean | null`, samt valfri `customUnits?: readonly ArticulatedUnitSpec[]` i `initMultiArticulationState` och `stepMultiArticulation`.
* **Ekipageanalys, kontrollvägning, 3D-fysik, rutt, lagring, Åkeribackup & rapporter (`trailerUnit.ts`, `scenario.ts`, `store.ts`, `fleetBackup.ts`, `testDriveBuilder.ts`, `route.ts`, `trailerModels.ts`, `driveSession*`, `report.ts`, `PrintLoadSheet.tsx`, `PhysicsPanels.tsx`):**
  * `src/trailerUnit.ts`: ny `resolveHctUnits(presetId, customSemis?)` som byter ut lastbara platser (`S1`, `L1`, `S2`) medan dolly `D1` förblir intakt och saknat bakre kopplingsläge på egen `S1` i A-dubbel ärligt rapporterar `indeterminate` i TSFS 2025:17 15 §. Utökad `analyzeHctCombination` och `weighHctCombination` med `customSemis`, `hasCustomSemis`, `allUnitsCustom`, `resolvedUnits` och `customSemiRegs`.
  * `src/cargo/scenario.ts`, `src/state/store.ts` (`KEYS.customSemis = 'stls.customSemis.v1'`, `setHctSlotSemi`) och `src/state/fleetBackup.ts` (bakåtkompatibelt `customSemis?` i `schemaVersion: 1` så äldre v2.10.0-backuper importeras felfritt).
  * Full forwarding av `hctUnitSpecs` & `routeCustomSemis` genom `buildTestDriveSpec`, `buildHctUnits`, `driveSessionController`/`Sync`/`Route`, Polisens flygande kontroll (`evaluateRouteInspection`) och BK2-bropassage (`evaluateBridgeCrossing`).
  * Ärlig hybrid-proveniensmärkning i `report.ts`, `PrintLoadSheet.tsx` och `PhysicsPanels.tsx`: `ANTAGNA TYPSLÄP – EJ REGISTRERADE FORDON` (inga egna), `SMX34A (EGEN PÅHÄNGSVAGN – SPARAD LOKALT)` (alla egna, t.ex. `semi136`), resp. `EGEN PÅHÄNGSVAGN + ANTAGNA TYPENHETER` (blandat, t.ex. egen semi + antagen dolly `D1`) med separat märkning per enhetsrad.
* **2D-sidoprofil, registreringsbevis-guide, Släpprofiler-segment & TopBar (`SemiSideProfileSvg.tsx`, `SemiBuilderForm.tsx`, `TrailerProfilesPanel.tsx`, `AdvancedVehicleModal.tsx`, `TopBar.tsx`, `useVehicleStore.ts`, `useScenarioPersistence.ts`, `AppModals.tsx`, `App.tsx`):**
  * Ny skalriktig 2D-sidoprofil `src/ui/components/SemiSideProfileSvg.tsx` med gul kingpin `KP`, främre överhäng, stödben, `B1–B3`, ev. bakre vändskiva/koppling, `KP → bak (≤ 12 000 mm)`-måttkedja och ärliga `~X mm (ej angivet)`-höjder.
  * Ny `src/ui/components/SemiBuilderForm.tsx` (skapa & redigera) med live `<SemiSideProfileSvg>` och live TrF 4 kap. 17/17 f § / TSFS 2025:17 måttindikator (`KP → bak ≤ 12,0 m`, hörnradie `≤ 2,04 m`, `KP → B1`, `2,60 m` temperaturkontroll).
  * `TrailerProfilesPanel.tsx` uppdelad i tydliga underflikar: **`Dragstångssläp (X)`** | **`Påhängsvagnar / Semi (Y)`** med kontextuella kopplingsknappar (`Koppla som 16,9 m Semi`, `Koppla i Nordisk 26 m`, `Koppla i B-dubbel (L1)`, `Sätt som S1/S2`), `Redigera`, `2D-ritning`, `Duplicera`, `Exportera JSON`, inline-bekräftad `Ta bort` samt referenslista över de 3 inbyggda typpåhängsvagnarna.
  * `TopBar.tsx` utökad med `<optgroup label="Egna påhängsvagnar (Semi / HCT)">` + `+ Skapa / hantera påhängsvagn…` och verkligt registreringsnummer på enhetsknapparna (`S1 · SMX34A`).
* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 312 tester i 67 testfiler** (100 % gröna, inkl. 8 nya tester i `tests/v211-semi-builder.test.ts`), `npm run build` (`1,85 s`), `npm run build:single` (`1,43 s`, `2 420 kB`), `npm run desktop:prepare` (`v2.11.0`, 0 varningar) samt live headless Chrome CDP-verifiering (`FORCE_LOW=1`, skapa `SMX34A` Krone Profi Liner `2 600 mm` kyl på `TYP6X4` → live `SemiSideProfileSvg` → `S1 · SMX34A` i TopBar → `Ctrl+P` `PrintLoadSheet` med `EGEN PÅHÄNGSVAGN – SPARAD LOKALT` → `Redigera` `F.1 = 39 000 kg` → `Ta bort` med ren återgång på identisk `<canvas>`, bibehållna draw calls **`259 DC`** kaj / **`257 DC`** provkörning / **`201 DC`** Norrlands Skogsled, `idle` 0 % GPU, **0 konsol- och 0 sidfel**).

## 2.10.0 – 2026-12-05

**"Redigerbara Släpprofiler, 2D-Släpritning, Smart Släp-/HCT-Optimerare & Åkeribackup"** — sluter cirkeln för hela profil- och planeringssviten från v2.7.0–v2.9.0 med redigering av sparade egna släpprofiler, en skalriktig live **2D-sidoprofil i SVG** för släp, en **släp- och HCT-medveten lastplansoptimerare** (stödlast `S`, kingpinlast `U` och dolly-/trippelbalans i stället för `0 %` styraxel/drivaxel) samt **1-klicks Åkeribackup (JSON)** för enkel flytt av hela åkeriprofilen mellan Windows-dator och iPad Pro. Samtliga skyddade referensfiler (`CMO123.ts`, `EAO533.ts`, `TYP_DRAGBIL_6X4.ts`, `se-data.ts` samt `TRAILER_PRESETS` i `src/physics/trailer.ts`) är helt oförändrade.

* **Redigerbara egna släpprofiler & skalriktig 2D-sidoprofil (`trailerBuilder.ts`, `TrailerSideProfileSvg.tsx`, `TrailerBuilderForm.tsx`, `TrailerProfilesPanel.tsx`, `AdvancedVehicleModal.tsx`, `useVehicleStore.ts`, `App.tsx`):**
  * Nya rena TS-funktioner `customTrailerToDraft()` och `updateCustomTrailerProfile()` i `src/vehicles/trailerBuilder.ts` (delar intern validering och strikt proveniens med `createCustomTrailerProfile`): bevarar alltid `id` så att aktiv Kajport B-koppling (`scenario.customTrailerId`) och sparade scenarier inte bryts vid redigering, tillåter eget registreringsnummer men nekar krock mot andra släpprofiler, och synkar automatiskt `basePreset` vid mallbyte (t.ex. `center_axle_2 → full_trailer_5`).
  * Ny skalriktig 2D-sidoprofil `src/ui/components/TrailerSideProfileSvg.tsx`: ritar dragstång + gul kopplingsögla `K`, chassiram, skåp med golvlinje/innerhöjd, hjul och axelmarkeringar (`T1/T2`, `D1/D2` med dolly-vändkrans, `B1/B2` resp. `B1/B2/B3`) samt exakta mm-måttkedjor (`Totallängd`, dragstång, `K → boggi` / `L_d` + `L_w`, boggispridning och totalhöjd märkt `~X mm (ej angivet)` när `boxHeight_mm` saknas). Visas **live** inne i `TrailerBuilderForm` samt på varje eget släpkort i `TrailerProfilesPanel` (öppen direkt för aktivt släp + toggle-knapp `2D-ritning`).
  * Ny **`Redigera`**-knapp på varje eget släpkort i `TrailerProfilesPanel` kopplad till `updateCustomTrailer` / `handleUpdateCustomTrailer`.
* **Smart Släp- & HCT-Lastoptimerare (`src/optimizer/optimize.ts`, `src/ui/components/OptimizerPanel.tsx`, `src/ui/components/AppModals.tsx`):**
  * `optimize.ts` utökad med `CouplingBounds` (`minKg`/`maxKg`), `isTrailer`, `couplingLoadKg`, `couplingKind` (`drawbar` / `kingpin`) och `groupBalanceDiff`: för motordrivna fordon (`rigid_truck`/`tractor`) är logiken 100 % oförändrad, men för släp och HCT-enheter straffas inte längre `0 %` styr-/drivaxel i `balancedScore()`. I stället skyddas mot lyftande negativ stödlast `S < minKg` / låg kingpinlast `U < minKg` och överskriden `maxKg`, och släpanpassade mål genereras (*Lägst säker stödlast S*, *Stabilast stödlast S*, *Lägst säker kingpinlast U*, *Högre kingpinlast U* samt *Jämnast fördelning dolly vs bakboggi/trippel* för 4-/5-axliga fullsläp).
  * `OptimizerPanel.tsx` visar nyckeltal för **Stödlast `S`**, **Kingpinlast `U`** eller **Axelgruppsskillnad** + enhetsrubrik i stället för `Styraxel 0,0 % · drivaxel 0,0 %`.
  * `AppModals.tsx` sätter rätt modalrubrik, bekräftelsetoast, kopplingsgränser (`maxVertical_kg`) och bakre kingpinlast (på `link_trailer` / `L1`) för dragbil, typsläp, eget släp (`Lastplaner (SLX24A – Kaj B)`) och HCT-enheter (`S1`/`L1`/`S2`).
* **1-klicks Åkeribackup (Windows ↔ iPad) (`src/state/fleetBackup.ts`, `useVehicleStore.ts`, `useScenarioPersistence.ts`, `AppModals.tsx`, `App.tsx`):**
  * Ny ren TS-modul `src/state/fleetBackup.ts` (`exportFleetBackupJson`, `parseFleetBackupJson`, `mergeFleetBackup`, `schemaVersion: 1`): exporterar egna fordon (aldrig oförändrade inbyggda `CMO123`/`EAO533`/`TYP6X4`), egna släpprofiler, vågmätningar (inkl. `groupReadings`) och sparade scenarier i en enda JSON-fil.
  * Strikt validering vid import via befintliga schemavaliderare (`validateProfile`, `sanitizeStoredCustomTrailers`, `parseMeasurementsJson`, `sanitizeScenario` mot sammanslagna fordon/släp så länkar inom backupen bevaras), hårt skydd mot överskrivning av inbyggda profiler samt icke-destruktiv sammanslagning med dubblettskydd.
  * Ny panel **Säkerhetskopiering & Flytt (Windows ↔ iPad)** under **Hjälp → Inställningar** med lokal statusrad, `Exportera Åkeribackup (JSON)` och `Importera Åkeribackup (JSON)…`.
* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 304 tester i 66 testfiler** (100 % gröna, inkl. 8 nya tester i `tests/v210-edit-optimizer-backup.test.ts`), `npm run build` (`1,56 s`), `npm run build:single` (`1,29 s`, `2 366 kB`), `npm run desktop:prepare` (`v2.10.0`, 0 varningar) samt live headless Chrome CDP-verifiering (lasta 3 EUR-pallar på `SLX24A` → *Verktyg → Lastplaner* med rubrik `Lastplaner (SLX24A – Kaj B)` & `Stödlast S` utan `Styraxel 0,0 %` → *Släpprofiler* med 2D-ritning + `Redigera` med live `TrailerSideProfileSvg` & uppdaterat `F.1 = 18 000 kg` med bibehållen Kaj B-koppling → *Hjälp → Inställningar* Åkeribackup, plus kaj `259 DC`, Provkörning `257 DC`, Truckläge, 2× *Norrlands Timmer- & Gruvled* `201 DC` / `74 290` trianglar, v2.7–v2.9-kontroller, identisk `<canvas>` och **0 konsol- och 0 sidfel**).

## 2.9.0 – 2026-12-05

**"Egen Släpprofilbyggare & Registreringsbevis-guide för Släp"** — gör det möjligt för användaren att skapa, duplicera, exportera/importera (JSON), tillkoppla vid **Kajport B**, kontrollväga, provköra (inkl. svenska 3D-rutter, Polisens flygande kontroll och BK2-bro), justera i **Axellabbet**, skriva ut grafiska A4-lastblad (`Ctrl+P` / PDF) / `.txt`-beräkningsbesked och radera **egna registrerade svenska dragstångssläp** direkt i gränssnittet, med fullt stöd för **2-axlig centralaxelkärra**, **4-axligt 2+2 fullsläp** och **5-axligt 2+3 BK4-fullsläp** under 100 % strikt proveniens (*noll påhittade släpdata*). Samtliga skyddade referensfiler (`CMO123.ts`, `EAO533.ts`, `TYP_DRAGBIL_6X4.ts`, `se-data.ts`) och inbyggda typsläp (`TRAILER_PRESETS` i `src/physics/trailer.ts`) är helt oförändrade.

* **Ren domänbyggare, duplicering & JSON-export/-import (`src/vehicles/trailerBuilder.ts`, `src/vehicles/chassisLab.ts`):**
  * Ny ren TS-modul `src/vehicles/trailerBuilder.ts` (noll Three.js/React) med tre svenska släpmallar (`center_axle_2`, `full_trailer_4`, `full_trailer_5`), `defaultTrailerDraftForTemplate`, `createCustomTrailerProfile`, `customTrailerToSpec`, `customTrailerToProfile`, `duplicateBuiltinTrailerAsCustom`, `duplicateCustomTrailer`, `exportCustomTrailerJson`, `parseCustomTrailerJson` och defensiv `sanitizeStoredCustomTrailers`.
  * **Strikt proveniens & ärlig *"kan inte fastställas"*-hantering:** alla valfria fält som lämnas tomma (teknisk totalvikt `F.1`, axel-/grupptryck `N.1–N.5`, invändig höjd/lasthöjd/totalhöjd, luftfjädring, dubbelmontage, öppningar och UNECE R55 dragögla `D`/`Dc`/`V`/`S`) sparas som `null` med `status: 'unknown'`. Användarinmatade fält märks `status: 'preliminary'`, och duplicering av egna släpprofiler nedgraderar automatiskt eventuella `verified`/`measured`-poster till `preliminary` utan att mutera källan.
  * `src/vehicles/chassisLab.ts` utökad med valfri `baseSpec?: TrailerSpec | null` (`trailerChassisBounds`, `pruneTrailerOverride`, `hasTrailerChassisOverride`, `hasAnyChassisOverride`, `applyTrailerSpecOverride`) så att Axellabbet fungerar på egna släpprofiler samtidigt som inbyggda typsläp är oförändrade.
* **UNECE R55 dragöglekontroller, ekipage, kontrollvägning, rutt, lagring & rapporter (`combination.ts`, `trailerUnit.ts`, `scenario.ts`, `store.ts`, `useVehicleStore.ts`, `useScenarioPersistence.ts`, `testDriveBuilder.ts`, `route.ts`, `driveSessionController.ts`, `driveSessionRoute.ts`, `report.ts`, `PrintLoadSheet.tsx`, `PhysicsPanels.tsx`):**
  * `src/regulations/combination.ts`: valfria `couplingD_kN`, `couplingDc_kN`, `couplingV_kN` och `maxVertical_kg` på `TrailerSpec` ger skarpa UNECE R55-kontroller för släpets dragögla (`comb.tech.trailerCoupling`, `comb.tech.trailerV` med tre-värd fjädringslogik och `comb.tech.trailerVertical`) enbart när värdena finns angivna i den egna släpprofilen.
  * `src/trailerUnit.ts`, `src/game/testDriveBuilder.ts`, `src/game/route.ts` och `src/ui/three/driveSessionRoute.ts`: full forwarding av `customTrailer` genom `analyzeEkipage`, `weighEkipage`, provkörning, 3D-ruttläge, Polisens flygande kontroll och BK2-bropassage. `trailerSpecSig` i `driveSessionController.ts` inkluderar skåpmått och dragstångslängd så 3D-släpet alltid synkas vid byte mellan egna släpprofiler.
  * `src/cargo/scenario.ts`, `src/state/store.ts`, `src/ui/hooks/useVehicleStore.ts` och `src/ui/hooks/useScenarioPersistence.ts`: egna släpprofiler sparas i `stls.customTrailers.v1` med defensiv sanering vid uppstart. `Scenario.customTrailerId` valideras av `sanitizeScenario`; okänt id kopplas bort säkert (`trailerId: null, customTrailerId: null`) med tydlig varning i stället för tyst fallback till typsläp.
  * `src/report.ts`, `src/ui/components/PrintLoadSheet.tsx` och `src/ui/components/PhysicsPanels.tsx` (`CombinationPanel`): visar eget registreringsnummer och **`EGEN SLÄPPROFIL – SPARAD LOKALT`** när `ekipage.isCustomTrailer` är sant, medan inbyggda typsläp behåller **`ANTAGET TYPSLÄP – EJ REGISTRERAT FORDON`**.
* **Registreringsbevis-guide, Släpprofiler-flik & TopBar-integration (`TrailerBuilderForm.tsx`, `TrailerProfilesPanel.tsx`, `AdvancedVehicleModal.tsx`, `TopBar.tsx`, `AxleLabPanel.tsx`, `AppModals.tsx`, `App.tsx`, `app.css`):**
  * Ny **`Släpprofiler`**-flik (5:e fliken) i `AdvancedVehicleModal` med `TrailerProfilesPanel.tsx` (`+ Nytt släp`, `Importera släpprofil (JSON)…`, kort för varje eget släp med `Koppla vid Kajport B`, `Duplicera`, `Exportera JSON` och inline-bekräftad `Ta bort`, samt referenslista över de 4 inbyggda typsläpen med `Duplicera som eget släp`).
  * Ny `TrailerBuilderForm.tsx` uppbyggd efter **registreringsbevis del 1** (`G`, `F.1`, `N.1–N.5`, mått & axelgeometri, vikter/tekniska gränser, UNECE R55 dragögla och tre-värda utrustningsval) med live-förhandsgranskning och validering.
  * `TopBar.tsx` utökad med `<optgroup label="Egna släpprofiler">` + `+ Skapa / hantera eget släp…` och riktigt registreringsnummer på Kaj B-knappen (`SLX24A (Kaj B)`). `AxleLabPanel.tsx` visar det egna släpets registreringsnummer och verkliga axelgränser.
* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 296 tester i 65 testfiler** (100 % gröna, inkl. 7 nya tester i `tests/trailer-builder.test.ts`), `npm run build` (`1,36 s`), `npm run build:single` (`1,20 s`, `2 344 kB`), `npm run desktop:prepare` (`v2.9.0`, 0 varningar) samt live headless Chrome CDP-verifiering (skapa eget släp `SLX24A` Kilafors SK-18 → koppla vid Kajport B med `SLX24A (Kaj B)` → öppna `Ctrl+P` `PrintLoadSheet` med `SLX24A` & `EGEN SLÄPPROFIL – SPARAD LOKALT` → radera `SLX24A` med ren återgång till solo `CMO123` på identisk `<canvas>`, plus kaj `259 DC`, Provkörning `257 DC`, Truckläge, 2× *Norrlands Timmer- & Gruvled* `201 DC` / `74 290` trianglar, v2.7.0 Fordonsprofilbyggare och v2.8.0 Kalibrering/HCT-lastblad, **0 konsol- och 0 sidfel**).

## 2.8.0 – 2026-12-04

**"HCT-Lastblad, Vågprotokoll 2.0 & Fordonskort-precision"** — åtgärdar en konkret vändskivebugg i `heavyOpts` (Dynamikfliken och textrapporten räknar nu dragbilen med verklig vändskivelast `U`), inför komplett **HCT-stöd i både grafiskt A4-lastblad (`Ctrl+P` / PDF) och `.txt`-beräkningsbesked**, bygger ut vågkalibreringen med **hel boggivägning (`groupReadings`) + JSON-export/import av vågprotokoll + 4×2-anpassning**, samt ritar en skalriktig **vändskiva på dragbilar** och ärliga *(ej angivet)*-markeringar vid okända yttermått i 2D-fordonskortet. Samtliga skyddade referensfiler (`CMO123.ts`, `EAO533.ts`, `TYP_DRAGBIL_6X4.ts`, `se-data.ts`) är helt oförändrade.

* **Vändskivelast `U` i `heavyOpts` & Fullständigt HCT-beräkningsbesked (`src/ui/App.tsx`, `src/report.ts`):**
  * `heavyOpts.extraLoads` i `src/ui/App.tsx` inkluderar nu `hctAnalysis?.tractorCouplingLoads`, så att Dynamikfliken (bromssträcka, backtagning, tippgräns, kurvgräns, vändcirkel, vägslitage) och `.txt`-rapporten alltid räknar dragbilen med verklig vändskivelast `U` i stället för tom dragbil.
  * `formatLoadReport` i `src/report.ts` utökad med valfria `hctAnalysis` och `hctUnitItems`: på dragbil + HCT visas hel-tågs nyttolast, samlad tågvikt, vändskivelast `U`, totallängd, hel-tågs LDM och sektion `5. HCT- & VÄNDSKIVEEKIPAGE (ANTAGNA TYPSLÄP – EJ REGISTRERADE FORDON)` med kingpin-kaskad per enhet, samtliga TrF 4 kap. 13/17 §-, UNECE R55- och TSFS 2025:17-kontroller, vändcirkel/svepbredd, samlad överlastavgift (lag 1972:435 2–5 §§) samt placerade kollin per lastbar enhet (`S1`, `L1`, `S2`).
* **Grafiskt A4-lastblad / PDF 2.0 med HCT-stöd (`src/ui/components/PrintLoadSheet.tsx`, `src/ui/components/AppModals.tsx`):**
  * KPI-raden visar samlad tågnyttolast + vändskivelast `U`, samlad tågvikt, hela tågets flakmeter (LDM), totallängd/lastlängd och sammanvägd HCT-status.
  * På rena dragbilar med HCT ersätts den tidigare tomma `1,00 × 2,40 m`-ritningen av `1. Dragbil & Vändskivekoppling` följt av skalriktiga `DeckPlanSvg`-ritningar för varje lastbar HCT-enhet (`S1`, `L1`, `S2`), enhets- & kingpin-kaskadtabell samt komplett fordonstågs- och TSFS 2025:17-tabell (märkt *"ANTAGNA TYPSLÄP – EJ REGISTRERADE FORDON"*).
  * `AppModals.tsx` skickar nu även HCT-tågvikt (`trainGross_kg`) och `hasTrailer` vidare till Drivlinemenyn i `AdvancedVehicleModal`.
* **Vågkalibrering & Vågprotokoll 2.0 (`src/calibration/calibration.ts`, `src/ui/components/CalibrationPanel.tsx`, `src/ui/hooks/useVehicleStore.ts`):**
  * `calibrate()` accepterar nu mätningar med enbart `groupReadings` (t.ex. hel boggi vägd samlat på fordonsvåg), och `CalibrationPanel.tsx` har nu ett eget fält **"Hela boggin vägd samlat (kg)"** (med konfliktcheck mot enskilda boggiaxlars fält; döljs automatiskt på `4×2`-bilar där hjälptexten också anpassats), visar `Brutto uppmätt vs simulerat` + `RMS` på mätkorten och monteras med `key={baseVehicle.id}` så inmatade värden aldrig läcker mellan fordon.
  * Nya `exportMeasurementsJson()` och `parseMeasurementsJson()` i `src/calibration/calibration.ts` + `importMeasurements()` i `useVehicleStore.ts` för säkerhetskopiering och flytt av vågprotokoll (JSON) mellan Windows-dator och iPad, med strikt validering mot fordonets axlar/grupper och dubblettskydd på mät-id.
* **2D-sidoprofil för dragbilar & okända yttermått (`src/ui/components/AdvancedVehicleModal.tsx`):**
  * `VehicleSideProfileSvg` ritar nu en skalriktig **vändskiva (kingpin-sadel)** vid `coupling.position_mm` med avstånd bakom A1 för dragbilar (`TYP6X4` och egna v2.7.0 `6×4`-dragbilar) i stället för ett falskt skåp. När `dimensions.length_mm` eller `height_mm` saknas (`null`) markeras måttkedjan ärligt med `~X mm (ej angivet)`.
* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 289 tester i 64 testfiler** (100 % gröna, inkl. 6 nya tester i `tests/hct-report-and-calibration.test.ts`), `npm run build` (`1,51 s`), `npm run build:single` (`1,15 s`, `2 295 kB`), `npm run desktop:prepare` (`v2.8.0`, 0 varningar) samt live headless Chrome CDP-verifiering (hel boggivägning `5 250 + 8 250 = 13 500 kg` i Kalibrering, `TYP6X4` vändskive-SVG i Fordonsinfo, `Ctrl+P` HCT A4-lastblad med `S1`/`S2` SVG + TSFS 2025:17 på identisk `<canvas>`, plus kaj `259 DC`, Provkörning `257 DC`, Truckläge, 2× Norrlands Skogsled `201 DC` och Fordonsprofilbyggaren, **0 konsol- och 0 sidfel**).

## 2.7.0 – 2026-12-04

**"Fordonsprofilbyggare & Registreringsbevis-guide"** — gör det möjligt för användaren att skapa, duplicera och radera egna fordonsprofiler direkt i gränssnittet utan att skriva JSON för hand, med fullt stöd för **4×2 (2 axlar)**, **6×2 / 6×2*4**, **6×4 skåp-/flakbil** och **6×4 dragbil med vändskiva** under strikt proveniens (*noll påhittade fordonsdata*). Samtliga inbyggda verifierade profiler (`CMO123.ts`, `EAO533.ts`, `TYP_DRAGBIL_6X4.ts`) och författningstabeller (`se-data.ts`) är helt oförändrade och skyddade mot radering.

* **Ren domänbyggare & säker duplicering (`src/vehicles/builder.ts`, `src/vehicles/registry.ts`):**
  * Ny ren TS-modul `src/vehicles/builder.ts` (noll Three.js/React) med fyra chassimallar (`4x2_rigid`, `6x2_rigid`, `6x4_rigid`, `6x4_tractor`), registreringsnummernormalisering (`normalizeRegistration`), schemavalidering via `validateProfile` och skydd mot dubblettregistreringar eller orimliga mått/vikter.
  * **Strikt proveniens & ärlig *"kan inte fastställas"*-hantering:** alla valfria fält som lämnas tomma (teknisk totalvikt, tekniska axel-/boggitryck, luftfjädring, dubbelmontage, yttermått, drivlina, koppling) sparas som `null` med `status: 'unknown'`. Användarinmatade fält märks `status: 'preliminary'` (`MANUAL_SOURCE`). När enskilda axeltomvikter lämnas tomma fördelas `kerb_kg` rent så att `Σ tare_kg === kerb_kg` och märks uttryckligen `status: 'estimated'` (`± 350 kg`) med hänvisning till vågkalibrering.
  * **Säker duplicering (`duplicateVehicleProfile`):** klonar en befintlig profil under nytt registreringsnummer, rensar alltid `vin` och `manufactured`, sätter `revision: 1` och nedgraderar automatiskt **samtliga** `verified`- och `measured`-poster till `preliminary` med källhänvisning till ursprungsfordonet så att registeruppgifter aldrig falskt ärvs mellan fordon.
  * **Inbyggt raderingsskydd:** ny `isBuiltinVehicleId()` i `src/vehicles/registry.ts` som garanterar att `CMO123`, `EAO533` och `typ-tractor-6x4` aldrig kan raderas.
* **Registreringsbevis-guide, profilhantering & 4×2/dragbil-stöd i hela appen (`VehicleBuilderForm.tsx`, `VehiclePanel.tsx`, `AdvancedVehicleModal.tsx`, `AppModals.tsx`, `App.tsx`, `TopBar.tsx`, `useVehicleStore.ts`, `testDriveBuilder.ts`, `Scene3D.tsx`, `app.css`):**
  * Ny `VehicleBuilderForm.tsx` under **Fordonsinfo → Axlar, Boggi & Redigering → `+ Nytt fordon`** utformad efter fälten i **registreringsbevis del 1** (`L`, `G`, `F.1`, `F.3`, `N.1–N.3`, `O.1`, `P.2`), snabbval för förberedda men lediga registreringsnummer (`PLANNED_REGISTRATIONS`), tre-värda val (*Okänt / Ja / Nej*) för utrustning och öppningar samt live-förhandsgranskning och validering.
  * Verktygsrad i `VehiclePanel.tsx` med **`+ Nytt fordon`**, **`Duplicera profil`** (med förklaring av proveniensnedgraderingen) och **`Ta bort egen profil`** (inline-bekräftelse, döljs för inbyggda profiler); *"Antaget typfordon"*-varningen är nu avgränsad till `typ-tractor-6x4` så egna dragbilar redovisas som lokalt sparade egna profiler.
  * `useVehicleStore.ts` utökad med `deleteCustomVehicle(vehicleId)` (rensar även tillhörande vågmätningar), och `App.tsx` växlar direkt till nyskapat/duplicerat fordon i fritt läge på återanvänd WebGL-kontext (och återgår säkert till `CMO123` vid radering av aktiv egen profil; i låst uppdragsläge sparas profilen utan att bryta uppdragsfordonet).
  * Dynamisk dragbilstoast i `TopBar.tsx` (visar verkligt registreringsnummer/fabrikat/modell i stället för hårdkodad `TYP6X4`) samt korrekt 2-axlig enkelaxelgräns (`11 500 kg` fallback i stället för `19 000 kg` boggi) för `4×2`-bilar i `testDriveBuilder.ts` och `Scene3D.tsx`.
* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 283 tester i 63 testfiler** (100 % gröna, inkl. 7 nya tester i `tests/vehicle-builder.test.ts` som täcker alla 4 mallar genom validering, BK1/BK4-analys, provkörning, 3D-bygge + `dispose`, 34,5 m HCT, proveniensnedgradering vid duplicering, valideringsfel, skydd för inbyggda profiler och lagrings-roundtrip), `npm run build` (`1,67 s`), `npm run build:single` (`1,20 s`, `2 277 kB`), `npm run desktop:prepare` (`v2.7.0`, 0 varningar) samt live headless Chrome CDP-verifiering (skapa `4×2` `EJM75C` → 2 axlar utan Boggi i `LiveStrip` på identisk `<canvas>` → duplicera till `TUN52A` → ta bort båda med säker återgång till `CMO123`, plus kaj `259 DC`, provkörning `257 DC`, Truckläge och 2× *Norrlands Timmer- & Gruvled* `201 DC` / `74 290` trianglar, **0 konsol- och 0 sidfel**).

## 2.6.0 – 2026-12-04

**"Rutt-3D-Lyft, Cache-Härdning & Nordiskt Ruttljud"** — för v2.5.0:s 3D draw-call-optimering vidare ut på samtliga fyra svenska 3D-rutter (**−62 till −68 %** färre rutt-draw-calls), åtgärdar **fyra `Cache`-rotationsbuggar** som uppstod vid upprepade ruttstarter på återanvänd WebGL-kontext, gör `RouteWorld.dispose()` 100 % läckagefri samt inför **nordiskt ruttljud & underlagsfeedback** (axel-för-axel broskarvsdunk, tjälskottsgupp, grusvägsknaster och vattenstänkbrus). Samtliga verifierade fordonsprofiler (`CMO123.ts`, `EAO533.ts`) och författningstabeller (`se-data.ts`) är helt oförändrade.

* **Rutt-3D-optimering & `Cache`-härdning (`src/ui/three/roadMesh.ts`):**
  * **Åtgärdade 4 in-place `Cache`-mutationsbuggar:** `buildSlowTractorRig` (LGF-traktorns fram- och bakhjul), `buildStop1ForkliftRig` (kundtruckens hjul) och Norrlands Timmerupplag (18 timmerstockar) använde tidigare `.rotateX`/`.rotateZ` direkt på delade `cache.cyl(...)`-geometrier, vilket vred dem 90° fel vid omstart på återanvänd `Cache`. Alla fyra använder nu engångsroterade nycklade geometrier (`routeLgfRearWheel`, `routeLgfFrontWheel`, `routeStop1FlWheel`, `routeTimberLog`).
  * **Statisk batchning på samtliga 4 svenska 3D-rutter (`mergeStaticMeshes`):**
    * Separat batchad `routeSurfaces`-grupp för alla uppåtriktade `FrontSide`-väg-, slänt-, dikes-, grus-, tjälskotts-, omfarts- och linjeremsor (inkl. `uv`-attribut på streckad mittlinje → alla 3 vägmarkeringar i 1 DC), med bevarad `cross.y > 0`-windinggaranti.
    * Batchning av brofackverk, bropelare, fundament, 40 snedkablar (E4 Högbron & Indalsbron), vägräcken, skylt- och ATK-stolpar, 18 timmerstockar, 6 ISO-containrar, hallar samt statiska delar inuti kundtrucken (`15 → 5 DC`), älgarna (`10 → 6 DC` + full huvud-/halsskugga) och LGF-traktorerna (`15 → ~8 DC`).
    * Uppmätt minskning (med `eventsEnabled: true`): **`kaj_till_kund` `228 → 73 DC` (−68,0 %, skugg-DC `26 → 11`)**, **`vinterfjall` `198 → 63 DC` (−68,2 %, skugg-DC `22 → 9`)**, **`e4_hct` `181 → 69 DC` (−61,9 %)**, **`norrland_skog` `206 → 79 DC` (−61,7 %, skugg-DC `32 → 12`)**.
  * **Läckagefri `RouteWorld.dispose()`:** traverserar hela ruttgruppen och frigör samtliga icke-cachade sammanslagna och egenägda geometrier utan att röra delade `Cache`-geometrier.
* **Nordiskt ruttljud & underlagsfeedback (`src/game/route.ts`, `src/ui/sound.ts`, `src/ui/three/driveSessionController.ts`):**
  * Nya rena, enhetstestade hjälpfunktioner i `src/game/route.ts` (noll Three.js/Web Audio): `detectRouteSurfaceHits()` (detekterar axel-för-axel-passager över `bridgeJoints_s` och 9 m `frostHeaves`-vågtoppar med stödaxel- och teleportskydd `|Δs| > 12 m`) samt `computeSurfaceAudioLevels()` (kontinuerlig `gravelLevel` och `wetSprayLevel`).
  * Nya Web Audio-ljud i `src/ui/sound.ts`: `sfx.bridgeJoint(intensity, isFront)` (krispigt expansionsfogsdunk med skild tonhöjd framaxel vs tung bakboggi), `sfx.frostHeave(intensity)` (tung fjädringssmäll) samt två nya kontinuerliga bruskanaler i `createDriveAudio()` (**grusvägsknaster + grusmuller** på Norrlands Skogsleds 1,4 km grussträcka samt **vattenstänkbrus** på våt asfalt, i E4:s kustregnskur och i provbanans 6 mm vattenbassäng) som återanvänder befintlig brusbuffert utan extra allokeringar.
* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 276 tester i 62 testfiler** (100 % gröna, inkl. 5 nya tester i `tests/route-batching.test.ts` och uppdaterade `routeSurfaces`-windingorakel i `tests/route-and-traffic.test.ts`), `npm run build` (`1,34 s`), `npm run build:single` (`1,13 s`, `2 244 kB`), `npm run desktop:prepare` (`v2.6.0`, 0 varningar) samt live headless Chrome CDP-verifiering (kaj `259 DC`, provkörning `257 DC`, *Norrlands Timmer- & Gruvled* **exakt `201 DC` / `74 290` trianglar** i både körning 1 och körning 2 på identisk `<canvas>`, `idle` 0 % GPU, `0 px` HUD-överlapp i `1280×800`/`1920×1080`/`1366×1024`, **0 konsol- och 0 sidfel**).

## 2.5.0 – 2026-12-04

**"3D Draw-Call-Lyft, Spegelkontroll & Modulär 3D-Arkitektur"** — sänker WebGL draw calls med **65 % i live kajvy (`734 → 259 DC`)** och **81,4 % i den samlade 3D-scengrafen (`1 535 → 286 DC`, skugg-DC `525 → 123`, −76,6 %)** via `InstancedMesh` och statisk mesh-batchning, lägger till ett live av/på-reglage för planspegeln i våt asfalt & is på Ultra samt 1-klicks grafiknivåsänkning vid låg FPS, och delar upp `models.ts` och `driveSessionController.ts` i fokuserade delmoduler. Samtliga verifierade fordonsprofiler (`CMO123.ts`, `EAO533.ts`) och författningstabeller (`se-data.ts`) är helt oförändrade.

* **3D Draw-Call-optimering (`src/ui/three/modelUtils.ts`, `yardModel.ts`, `truckModel.ts`, `trailerModels.ts`, `cargoModels.ts`):**
  * **Statisk batchningsmotor (`mergeStaticMeshes`):** slår ihop statiska meshar per `(material, castShadow, receiveShadow, renderOrder, layers, noPick, attributeSignature)` med bevarade `skip`-noder för alla animerade, klickbara, genomskurna (`updateCutaway`) och axellabb-styrda delar, utan att lägga sammanslagna geometrier i delad `Cache` så `dispose*Model()` alltid frigör GPU-minnet läckagefritt.
  * **Terminal- & övningsgård (`yardModel.ts`):** **908 → 78 DC (−91,4 %)**, skugg-DC **167 → 18 (−89,2 %)** — 144 fällbara övningskoner via 3 `InstancedMesh` (noll GC-allokering per `YardCone.knock(heading)`/`reset()`), 58 stängselstolpar i 1 `InstancedMesh`, 52 granar/träd i 4 `InstancedMesh`, samt statisk batchning av byggnader, fönster, containrar, skyltar och lastkaj (`70 → 21 DC`, −70,0 %).
  * **Lastbilar, hjul, släp & HCT (`modelUtils.ts`, `truckModel.ts`, `trailerModels.ts`):** cachad sammanslagen fälg + 10 hjulbultar (1 DC i stället för 11 per hjul, noll `.clone()` per hjul), batchade hytt-, chassi-, axelhus-, dörr-, kardan-, bakgavellyft-, vikside- och förarplatsdelar (`CMO123`: **359 → 115 DC (−68,0 %)**, `EAO533`: `108 DC`, `TYP6X4`: `107 DC`, 5-axligt BK4-släp `full38`: `100 DC`, 34,5 m A-dubbel HCT: `134 DC`).
  * **Lastpallar, IBC & truckar (`cargoModels.ts`):** 18 standardpallar **198 → 72 DC (−63,6 %)** via ett samlat kartongmaterial + sammanslagen 3-sidig etikettgeometri (1 DC i stället för 3), cachad sammanslagen IBC-gallerbur (**~26 → 6 DC**) med bevarad 4-kilsgeometri för liggande cylindrar/stålcoils, samt batchad pallyft (`4 DC`) och körbar motviktstruck (`20 DC`).
* **Ultra planspegel-reglage & 1-klicks nedväxling (`perfMonitor.ts`, `GpuNotice.tsx`, `Scene3D.tsx`, `App.tsx`, `AppModals.tsx`):**
  * Nytt live-reglage **"Planspegel i våt asfalt & is (Ultra)"** under **Hjälp → Inställningar** (sparat i `stls.wetReflections.v1`, visas på grafiknivå Ultra): slår av/på `Reflector` på `0 ms` utan WebGL-omstart eller ombyggnad av nederbörd, så användaren direkt kan mäta eller spara FPS i våt asfalt/is.
  * Ny ren hjälpfunktion `recommendedStepDownQuality(q)` (`Ultra → Hög → Medel`) och `QUALITY_LABELS` i `perfMonitor.ts` kopplad till en kompakt **1-klicksknapp** (*"Sänk till Hög"* / *"Sänk till Medel"*) inne i `GpuNotice` när `lowFpsWarning` löser ut efter ihållande `< 30 FPS`.
* **Modulär 3D-arkitektur:**
  * `src/ui/three/models.ts` (`3 502 → 14 rader`, bakåtkompatibel barrel) uppdelad i `modelUtils.ts` (`386`), `truckModel.ts` (`1 297`), `trailerModels.ts` (`745`), `cargoModels.ts` (`534`) och `yardModel.ts` (`1 017`).
  * `src/ui/three/driveSessionController.ts` (`3 914 → 2 350 rader`, −40 %) uppdelad i `driveSessionInput.ts` (`329`), `driveSessionCamera.ts` (`494`), `driveSessionSync.ts` (`732`) och `driveSessionRoute.ts` (`741`).
* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 271 tester i 61 testfiler** (100 % gröna, inkl. 4 nya batchnings-/läckagetester i `tests/geometry-batching.test.ts` och utökad nedväxlingstest i `tests/perf-monitor.test.ts`), `npm run build` (`1,37 s`), `npm run build:single` (`1,18 s`, `2 239 kB`), `npm run desktop:prepare` (0 varningar) samt live headless Chrome CDP-verifiering (`259 DC` vid kajen ned från `734 DC` = −65 %, `257 DC` i Provkörning, identisk `<canvas>` över alla 5 byten + Provkörning + Truckläge, `idle` 0 % GPU, `0 px` HUD-överlapp i `1280×800`/`1920×1080`/`1366×1024`, **0 konsol- och 0 sidfel**).

## 2.4.0 – 2026-12-04

**"Prestanda, WebGL-återanvändning & Modulär Arkitektur"** — inför passiv FPS-/GPU-telemetri med garanterad 0 % vilo-GPU, icke-förstörande WebGL-kontextåterställning, omedelbara enhets- och fordonsbyten på samma WebGL-kontext samt en omfattande modulär uppdelning av `Scene3D.tsx` och `App.tsx` (åtgärdar sista öppna kodstrukturpunkten #21 i [docs/GRANSKNING.md](docs/GRANSKNING.md)). Samtliga verifierade fordonsprofiler (`CMO123.ts`, `EAO533.ts`) och författningstabeller (`se-data.ts`) är helt oförändrade.

* **Passiv FPS- & GPU-prestandamätare och kontextskydd (`src/ui/three/perfMonitor.ts`, `GpuNotice.tsx`, `Scene3D.tsx`, `App.tsx`, `app.css`):**
  * Ny ren telemetrimodul `FramePerfTracker` (60-bildrutors ringbuffert som filtrerar bort vilopauser `> 250 ms`, P95-ramtid, genomsnittlig CPU-render-tid, draw calls och trianglar) utan någon bakgrunds-RAF eller pollingtimer — garanterar **0 % GPU-last i viloläge** vid lastkajen (`Viloläge · 0 % GPU`).
  * Valbar, diskret prestandaremsa (`.perf-hud`, sparad i `stls.perfHud.v1`, av som standard) under **Hjälp → Inställningar**, portalerad överlappsfritt ovanför kameraknapparna (`.hud-cams`) på lastkajen och centrerat nederst i Provkörning/Truckläge, med flerpass-summering (`renderer.info.autoReset = false` under `render()`) så draw calls och trianglar räknas fullständigt även med `PostProcessingPipeline`.
  * `GpuNotice` visar aktivt grafikkort, hårdvaruspecifik nivåvägledning (`hardwarePresetHint` för RTX/separat GPU, Apple M-serien / iPad Pro 120 Hz, integrerad grafik och programvara), aktuell prestandasammanfattning samt mjuk sänkningsrekommendation först efter ihållande `< 30 FPS` under `≥ 3 s` på Hög/Ultra (med hysteres `≥ 33 FPS`).
  * **Icke-förstörande `webglcontextlost`-hantering:** tidigare fel där canvas avmonterades via `webglError` (vilket hindrade `webglcontextrestored`) är åtgärdat med ett överlägg (`.webgl-lost-banner`) och manuell *"Återstarta 3D-vy"*-knapp — särskilt viktigt när Safari/PWA på iPad Pro väcks ur bakgrunden.
* **WebGL-kontextåteranvändning & coalescad 3D-rendering (`src/ui/three/dockRig.ts`, `models.ts`, `Scene3D.tsx`, `App.tsx`):**
  * `WebGLRenderer`, `LightingRig` (PMREM-miljökarta), `PostProcessingPipeline` (`n8ao` + HDR-bloom + ACES), `AsphaltMaterial`, `Reflector`, `MaterialLibrary`, `Cache` och 300 × 300 m terminalgård (`YardModel`) bevaras nu vid alla enhets- och fordonsbyten (`Dragbil ↔ Släp / S1 / S2`, `CMO123 ↔ EAO533 ↔ TYP6X4` och axellabbsjusteringar). Endast fordons- och kajriggen byts ut via `mountVehicleRig` / `unmountVehicleRig` och `YardModel.updateDockGuide(geo)`.
  * `<Scene3D key={quality} />` (tidigare `key={`${quality}-${activeVehicle.id}`}`) ger noll shader-omkompilering och noll WebGL-flimmer vid enhetsbyte.
  * Deklarativa sync-effekter i `Scene3D.tsx` coalescas nu via `t.kick()` och `LightingRig.setTimeOfDay()` hoppar över redundant PMREM-generering när dygnsläget är oförändrat, vilket sänker antalet renderpass vid start och enhetsbyte från 9–10 till **1**. `onPerfSnapshot` kopplas enbart in när Inställningar-modalen är öppen (0 onödiga `App`-omrenderingar).
* **Modulär uppdelning av `Scene3D.tsx` (9 369 → 2 384 rader, −75 %) & `App.tsx` (3 227 → 2 285 rader, −29 %) (granskningspunkt 21):**
  * `src/ui/three/`: `sceneTypes.ts`, `sceneHelpers.ts`, `dockRig.ts`, `perfMonitor.ts`, `dockPointerController.ts`, `forkliftController.ts`, `DriveHudOverlay.tsx`, `useDriveControlsState.ts`, `driveSessionVisuals.ts`, `driveSessionController.ts`. Enkel-RAF-skyddet (`raf === 0 && !disposed`, `updateControlsSilent`, cachade viewportmått) ligger kvar oförändrat och testat i `Scene3D.tsx`.
  * `src/game/testDriveBuilder.ts` (ren, UI-oberoende 4-DOF-specifikationsbyggare med enhetstester), `src/ui/hooks/` (`useVehicleStore.ts`, `useScenarioPersistence.ts`, `useKeyboardShortcuts.ts`), `src/ui/components/TopBar.tsx` och `src/ui/components/AppModals.tsx`.
* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 266 tester i 60 testfiler** (100 % gröna, inkl. 10 nya tester i `tests/perf-monitor.test.ts`, `tests/dock-rig-reuse.test.ts` och `tests/test-drive-builder.test.ts`), `npm run build` & `npm run build:single` (0 varningar) samt live headless Chrome CDP-verifiering (identisk WebGL-canvas över 5 enhets-/fordonsbyten + provkörning, verifierad `idle` 0 % GPU-vila, överlappsfri `.perf-hud` vid `1280×800`, `1920×1080` och iPad Pro `1366×1024`, Provkörning & Truckläge, **0 konsol- och 0 sidfel**).

## 2.3.1 – 2026-12-04

**"Helhetsgranskning, skärpt regel- och vågprecision, ESLint & CI-härdning"** — åtgärdar samtliga höga och medelstora fynd samt tillämpliga låga fynd ur helhetsgranskningen i [docs/GRANSKNING.md](docs/GRANSKNING.md) utan att ändra verifierade fordonsdata i `CMO123.ts` eller `EAO533.ts`.

* **Uppdrag & obestämd laglighet (granskningspunkt 1 — `src/game/missions.ts`, `src/trailerUnit.ts`, `src/game/contracts.ts`):**
  * `missionState` kräver nu strikt `ok` eller `near` (aldrig `indeterminate`) för HCT-tåg, påhängsvagnar och bil + släp-kombinationer.
  * HCT-uppdragen (`m27`, `m28`, `m30`) och HCT-kontraktet anger nu uttryckliga utrustningspremisser (`hctPremises`: ESC 7 §, EBS 9 §, koppling TSFS 2019:127 m.m.) direkt i följesedeln, medan fritt läge fortsatt redovisar `"kan inte fastställas"` när uppgift saknas. Ägarbeslut 2026-12-04 bekräftar undantaget att okända tekniska gränser på typfordon inte blockerar uppdrag.
* **Polisens flygande kontroll i ruttläget (granskningspunkt 2 & 22 — `src/game/route.ts`, `Scene3D.tsx`, `RouteHud.tsx`, `App.tsx`):**
  * Kontrollen tar nu emot spelarens aktiva lastsäkringsval (`RouteSecuringConfig`: friktion, karossklass, surrning, spärrbalk, grimma, direktsurrning, golvöglekapacitet 15 §, 2-zons mellanvägg och Plan 2) med försiktig standard (`μ = 0,2` och okänd kaross — aldrig antaget sågat trä `0,45` eller `XL`).
  * `verdict: 'passed' | 'failed' | 'indeterminate'` säkerställer att `indeterminate` aldrig ger grönt `"GODKÄND"` eller `"laglig hela vägen"` i Transportrapporten. Död kod (`extraTrainOverKg`) borttagen.
* **HCT- och ekipagevägning samt överlastavgift (granskningspunkt 3, 6 & 7 — `src/trailerUnit.ts`, `src/game/weighing.ts`, `App.tsx`, `GameMenus.tsx`):**
  * Ny `weighHctCombination` väger dragbilen med kaskadberäknad kingpinlast `U`, dolly och samtliga påhängsvagnar bakifrån och framåt samt redovisar hela tågets bruttovikt och samlad överlastavgift enligt lag (1972:435) 2–5 §§.
  * `overloadFee` räknar enbart verkliga hjulaxlar (`!a.coupling && !lifted`) så att släpkärrans dragögla `K` inte längre ger fel 3 §-avdrag.
  * `mergeWeighings` och nya `weighEkipage` använder `fullTrainOverloadFee` så att grundavgiften (`2 000 kr`) bara tas ut en gång och hela tågvikten prövas enligt 4 §.
* **Svenska viktregler & källverifiering (granskningspunkt 5, 8, 9, 18 & 19 — `src/regulations/combination.ts`, `evaluate.ts`, `hct.ts`, `se-data.ts`, `types.ts`, `docs/REGLER.md`):**
  * **BK1 släpvagnstabell:** ny `trailerGrossTableLimit` tillämpar bilaga 1:s särskilda släpvagnstabell direkt (≥ 6,6 m → max `38 t` vid ≥ 7,8 m, aldrig `40 t`) för enskilda släpvagnar i `comb.legal.trailerGross`, medan delkombinationer enligt 4 kap. 13 § 2 st. behåller `combinationSubLimit`.
  * **Släpkärrans bruttovikt på väg (ägarbeslut 2026-12-04):** räknas nu exkl. stödlast `S` (enbart släpkärrans egna hjulaxlar enligt lag 2001:559 2 §) i både `evaluate.ts` och `combination.ts`, på samma sätt som påhängsvagnar.
  * **Alternativt bränsle & utsläppsfri drift (bilaga 1 a/c/e & bilaga 2 a):** `ALTERNATIVE_FUEL_GROSS_BONUS` (+1 t resp. +2 t upp till faktisk teknikvikt `powertrain.alternativeFuelExtra_kg`, utan att höja bilaga 1 d `28 t` eller hitta på värden för `CMO123`/`EAO533`), källverifierad i `tests/regulations-source.test.ts`.
  * **TSFS 2025:17 12 § (ägarbeslut 2026-12-04):** den konservativa tillämpningen (> 64 t för alla HCT > 25,25 m) behålls och tolkningsutrymmet (4 § vs rubrikplacering) dokumenteras i kod, `docs/REGLER.md` och `HANDOFF.md`.
  * `areLegalRulesVerified` prövar nu samtliga juridiska kontroller utan att hoppa över kontroller som saknar källa.
* **Stabilitet, React-hooks & fordonsregister (granskningspunkt 4, 10 & 11 — `App.tsx`, `LiveStrip.tsx`, `RouteHud.tsx`, `Scene3D.tsx`, `scenario.ts`, `registry.ts`, `ErrorBoundary.tsx`, `eslint.config.mjs`):**
  * `hctAnalysis` och `hctUnitItemsRaw` tillagda i `mState`-beroendena så att HCT-uppdragsmålen uppdateras direkt när S1/S2 lastas. ESLint 10 med `eslint-plugin-react-hooks` (`rules-of-hooks` + `exhaustive-deps` som `error`) infört och övriga hook-varningar åtgärdade.
  * `sanitizeScenario` validerar sparade och importerade scenarier (okänt `hctPresetId`, trasiga kollin, ogiltigt `vehicleId`), och ny svensk `ErrorBoundary` hindrar vit skärm med återställningsknapp.
  * `filterStorableVehicles` och `resolveStoredVehicles` slutar spara oförändrade inbyggda fordonsprofiler och rensar äldre oförändrade kopior så profilrättelser alltid når fram.
* **iPad/PWA, Electron & CI/CD (granskningspunkt 12–17 & 20 — `index.html`, `vite.config.ts`, `public/*.png`, `desktop/main.cjs`, `.github/workflows/*.yml`, `README.md`, `HANDOFF.md`, `docs/`):**
  * Riktiga PNG-ikoner (`apple-touch-icon.png` 180×180, `icon-192.png`, `icon-512.png`) skapade och `maximum-scale=1, user-scalable=no` borttagna ur viewport.
  * `desktop/main.cjs` låser `will-navigate` till appens egen `index.html` så en släppt lokal fil inte kan ersätta spelet.
  * `pages.yml` kör `typecheck`, `lint` och `npm test` före publicering; `ci.yml` har `permissions: contents: read`, `lint` och `build:single`; `windows.yml` begränsar `contents: write` till ett separat `release`-jobb enbart på taggar och låser `softprops/action-gh-release` till verifierad commit-SHA (`3bb12739c298aeb8a4eeaf626c5b8d85266b0e65`).
  * `npm audit`: de 4 måttliga sårbarheterna i byggverktygen (`glob`/`minimatch` via `vite-plugin-pwa@2.0.0` → `workbox-build@7.4.1`) gäller inte den byggda appen och inväntar uppströmsuppdatering av `workbox-build`.
  * Dokumentation synkad (`README.md`, `HANDOFF.md`, `docs/REGLER.md`, `docs/TESTRESULTAT.md`, `docs/GRANSKNING.md`, `docs/WINDOWS.md`).
* **Verifiering:** `npx tsc --noEmit` (0 fel), `npm run lint` (0 fel, 0 varningar), **1 256 tester i 57 testfiler** (100 % gröna på Node 22, inkl. 14 nya regressionstester i `tests/v231-audit-fixes.test.ts` och utökad källverifiering i `tests/regulations-source.test.ts`), `npm run build` (`1,25 s`, 0 varningar) & `npm run build:single` (`1,05 s`, `2 199 kB`, 0 varningar) samt headless Chrome-röktest (startmeny, PNG-ikon/viewport, korrupt `stls.current.v1`-återhämtning, live `m28`-lastning och hel-tågs HCT-kontrollvägning, 0 konsol-/sid-/HTTP-fel).

## 2.3.0 – 2026-12-02

**"Åkeri 2.0: Frakttavla, Flotta, Färdskrivare & Norrlands Skogsled"** — sluter hela kretsloppet mellan lastkaj, fyra svenska 3D-rutter, fysikkopplat fordonsslitage, digital färdskrivare och beständig åkeridrift (D1–D4). Samtliga verifierade fordonsprofiler (`CMO123.ts`, `EAO533.ts`) och författningstabeller (`se-data.ts`) är helt oförändrade; Fritt läge förblir 100 % upplåst och alla kommersiella tariffer/slitagekurvor är tydligt märkta som spelpremisser.

* **Frakttavla & Åkerikontrakt (D1 — `src/game/contracts.ts`, `CareerModal.tsx`, `RouteHud.tsx`, `App.tsx`):**
  * Ny ren kontraktsmotor (`generateContractBoard`, `contractSpecsToItems`, `canAcceptContract`, `evaluateContractCompletion`) som erbjuder **6 varierade svenska transportuppdrag** (2-stopps byggdistribution, skvalpande IBC över Vinterfjället, inlandsfrakt på Norrlands Skogsled, 2-zons kyl & frys med mellanvägg, stålcoils 8 §, 25,25 m BK4-fullsläp samt 34,5 m / 74 t E4 HCT).
  * Klick på **"Acceptera & lasta"** ställer fram kontraktets kollin, fordon/släp/HCT, vägklass, väglag och dygnstid direkt vid lastkajen och visar en kompakt kontraktsremsa med **Kör kontrakt**. Under körning på kontraktets rutt visas live **ETA-nedräkning** (`⏱ ETA`) och eventuell **G-vakt** för bräckligt gods i `.route-hud`. Punktlighet, bräcklighet och förnybart drivmedel styr avtalsbonus, viten och **åkerirykte (0–100 %)**.
* **Flotta, Verkstad, Fysikkopplat Slitage & Drivmedelsval (D2 — `src/game/fleet.ts`, `career.ts`, `CareerModal.tsx`, `Scene3D.tsx`):**
  * Per-fordon underhåll (`CMO123`, `EAO533`, `TYP6X4`): **däckmönsterdjup (`10,0 → 1,2 mm`)** och **bromsbelägg (`100 → 0 %`)** slits deterministiskt per körning utifrån körsträcka, bruttovikt, grusväg, hård G-kraft och hög bromstemperatur (`> 300 °C`, sparas genom VEB+-körning). Däckmönsterdjupet matas rakt in i `treadDepthRef` och den verkliga NASA TN D-2056 vattenplaningsmodellen!
  * Valbart drivmedel per bil: **Diesel EN 590 / HVO100** (`EAO533`, `TYP6X4`) samt **LNG / Bio-LNG** (`CMO123`) med koldioxidreduktion och miljöbonus på gröna kontrakt.
  * **Verkstad & Investeringar (`Flotta & Verkstad`-fliken):** köp sommardäck, nordiska vinterdäck (`11,0 mm`), bromsservice eller stor service, samt lås upp 5 utrustnings-/ekipagepaket för Frakttavlan. Totalt **8 förarcertifikat** (nya: *Norrlandsproffs* och *Grön Transportör*) med full bakåtkompatibel migrering från v2.2.0 i `sanitizeCareerState`.
* **Digital Färdskrivare, Eco-Coach & Transportrapport 3.0 (D3 — `src/game/telemetry.ts`, `RouteHud.tsx`, `Scene3D.tsx`):**
  * `RouteTelemetryRecorder` samplar färddata längs rutten (~1 punkt per 30 m) och `analyzeRouteTelemetry()` räknar ut ett handräkningsbart **Eco- & Säkerhetsbetyg (0–100)** över fyra delmått (*Hastighet*, *VEB+/Backe*, *Grönt fält 1 000–1 550 rpm*, *Lastskonsamhet*) med upp till 3 konkreta svenska körtips med exakt km-angivelse.
  * **Transportrapport 3.0** visar Eco-Coach, kontraktsutfall, slitage och en **interaktiv 3-kanals SVG-färdskrivare** (*Fart vs gräns* · *Bromstemp & VEB+* · *G-kraft & Backe*) med röda avvikelsenålar.
* **Norrlands Timmer- & Gruvled (Rutt #4), Väderfronter, LGF-traktor, Tjälskott & Interaktiv Stopp 1 / Kontrollplats (D4 — `src/game/route.ts`, `routeEvents.ts`, `roadMesh.ts`, `Scene3D.tsx`, `missions.ts`):**
  * **Ny 4:e svensk rutt (`norrland_skog`, 4,2 km, `gravel_forest`):** `7,4 m` bred BK4-korridor med **1,4 km packad grus-/skogsbilväg (`μ = 0,55`, ISO klass C, egen grusbeläggning i 3D och brun grusmarkering i höjdprofilen)**, exakta **`+8,5 / −8,5 %`** stigningar, timmertravar vid Stopp 1, Indalsbron BK4 och Massabruket.
  * **Dynamiska väderfronter (`weatherZones`):** snödrev på Vinterfjället, kustregnskur över E4 Högbron (driver `uWetness`, siktdimma och `2,2 mm` vattenfilm för verklig vattenplaning i realtid) och älvdalsdimma på Norrlands Skogsled.
  * **Nya 3D-väghändelser:** **LGF-traktor (`30 km/h`)** med röd-orange LGF-triangel och roterande gult HDR-varningsljus, samt **Tjälskott / vägskada** som matar fler-vågs vägimpulser rakt in i 2-DOF-fjädringen (`stepSuspension`) och varnar vid för hög fart.
  * **Animerad 3D-kundtruck & live axeltrycks-diff vid Stopp 1** (`beforeAxles → afterAxles`) samt **Polisens vågsedel-banner** (axel-för-axel, bruttovikt, däckmönsterdjup och lag 1972:435-avgift).
  * **Två nya uppdrag (totalt 32 uppdrag):** **#31 Norrlands skogsled: 64 t grusbacke** (`CMO123 + full38`, `norrland_skog`) och **#32 Bräcklig kyla på Vinterfjället** (`CMO123`, 2-stopp i snö, `vinterfjall`).
* **Verifiering:** `npx tsc --noEmit` (0 fel), **1 241 tester i 56 testfiler** (100 % gröna, inkl. 6 handräknade tester i nya `tests/contracts-fleet-telemetry.test.ts` och 4-rutts/D4-tester i `tests/route-and-traffic.test.ts`), `npm run build` & `npm run build:single` (0 varningar) samt autonom live-QA i isolerad Chrome (`1280 × 800`, 0 konsolfel, 0 sidfel, 0 WebGL-varningar och 0 px HUD-överlapp efter åtgärd och omverifiering av kontraktsbannerns position och kontrakts-ruttvakten).

## 2.2.0 – 2026-12-02

**"Sverigerutter, Väghändelser & Åkeriekonomi"** — bygger ut ruttläget till tre kompletta svenska vägmiljöer med levande väghändelser, 2D-minikarta med höjdprofil och ett beständigt åkerilager med ekonomi i SEK, körjournal, ruttbästa och sex förarcertifikat (R1–R3 + K1–K2). Samtliga verifierade fordonsprofiler (`CMO123.ts`, `EAO533.ts`) och författningstabeller (`se-data.ts`) är helt oförändrade, och lagstadgad överlastavgift enligt lag (1972:435) hålls strikt åtskild från åkeriets spelpremiss-ekonomi.

* **Tre data-drivna svenska rutter & 3D-vägmiljöer (R1 + R3 — `src/game/route.ts`, `src/ui/three/roadMesh.ts`, `Scene3D.tsx`):**
  * `RouteDefinition` är nu 100 % data-driven (`bridgeSpan`, `bk4Bypass`, `bridgeJoints_s`, `isoZones`, `stop1S`, `inspectionS`, `stop2OffsetFromEnd_m`, `guardrailSpans`, `signs`, `lampSites`, `speedCameras`, `roadworks`, `wildlifeZones`, `windZones`, `icePatches`, `scenery`, `defaultRoad`) med tre C¹-mjuka rutter ($R_{\min} \ge 145\text{ m}$):
    1. **Från kaj till kund** (`kaj_till_kund`, 3,4 km, `+7,0 / −8,0 %`, `summer_rural`, Älvbron BK2 + BK4-omfart, 1 ATK, 1 TMA-vägarbete, 1 viltzon).
    2. **Vinterfjället** (`vinterfjall`, 3,8 km, `+9,0 / −9,0 %`, `alpine_winter`, förvalt snöväglag `defaultRoad: 'snow'`, `16 m/s` fjällpass-sidvind, dalgångens svartiszon `μ = 0,15`, BK2-bro + BK4-omfart, 1 ATK, 1 TMA, 1 viltzon).
    3. **E4 Fjärrexpressen** (`e4_hct`, 4,5 km, `+5,5 / −5,5 %`, `highway_coast`, `10,4 m` bred BK4/HCT-korridor, `420 m` hög snedkabelbro **Högbron** i `18 m/s` kustsidvind utan BK2-gräns, 2 ATK, 1 TMA, 1 viltzon, Hamnterminalen med sjöcontainrar).
  * `buildRouteWorld` bygger automatiskt respektive vägmiljö med bevarad uppåtriktad triangel-winding (`cross.y > 0`), snötäckta slänter och frostiga granar på Vinterfjället, 26 m höga betongpyloner och snedkablar på Högbron, animerade 3D-älgar (`syncWildlife`), ATK-fartkameror med HDR-blixt (`triggerCameraFlash`), TMA-skyddsfordon med blinkande pilskärmar och koner samt växlande blåljus (`updateDynamic`) vid Polisens flygande kontrollplats. Full `.dispose()` vid ruttbyte och avmontering.
* **Dynamiska väghändelser & ruttlokala väder-/friktionszoner (R2 — `src/game/routeEvents.ts`, `src/ui/sound.ts`, `Scene3D.tsx`):**
  * **ATK-fartkameror (`computeSpeedCameraFine_kr`):** mäter fart med `+3 km/h` mätmarginal och utfärdar realistiska ordningsbotsnivåer (`2 000–4 000 kr`, utlöses max en gång per kamera) med ljusblixt i 3D och kameraslutarljud (`sfx.cameraFlash()`).
  * **TMA-vägarbete:** sänker aktiv hastighetsgräns lokalt (`effectiveSpeedLimit_kmh`) och kontrollerar filfrigång runt skyddsfordon/koner med 6 s cooldown.
  * **Viltvarning (älg över vägbanan):** animerad älg korsar vägbanan när lastbilen närmar sig (`≤ 125 m`), ger förvarningssignal (`sfx.wildlifeAlert()`), räknar säkra passager (`wildlifeSavedCount`) samt upptäcker viltkollision (`wildlife_collision`).
  * **Lokala sidvinds- och svartiszonsfält (`routeWindAt`, `routeLocalMuAt`):** höjer vindstyrkan på fjällpass och över Högbron samt sänker friktionen lokalt i svartiszonen, kopplat rakt in i både `stepDrive` och `stepMultiArticulation`.
* **Live 2D-minikarta & höjdprofil i HUD:en (R3 — `src/ui/components/RouteHud.tsx`, `src/ui/styles/app.css`):**
  * Hopfällbar `44 px` SVG-minikarta (`Karta ▾ / ▸`) direkt i `.route-hud` som visar ruttens 2D-sträckning, live spelarmarkör, kamera-/vägarbets-/vilt-/bro-/stoppikoner samt ruttens höjdprofil med aktiv position.
* **Åkeriekonomi, Körjournal, Ruttbästa & Förarcertifikat (K1 + K2 — `src/game/career.ts`, `src/ui/components/CareerModal.tsx`, `RouteHud.tsx`, `App.tsx`):**
  * **Transportekonomi i SEK (`computeRouteEconomics`):** fraktintäkt per tonkm + Stopp 1-tillägg (endast när uppdraget faktiskt har Stopp 1-gods), bränslekostnad (diesel/LNG), tidskostnad, lagstadgad överlastavgift enligt **lag (1972:435) 2–5 §§**, ATK-böter, skade-/händelseavdrag, vilt- och säkerhetsbonus. Alla kommersiella tariffer (`ECONOMY_RATES`) är tydligt märkta som spelpremisser.
  * **Beständigt åkeriläge (`stls.career.v1`):** startkassa `150 000 kr`, körjournal (upp till 40 körningar), personbästa per rutt (`routeBests`), ackumulerad statistik och **6 förarcertifikat (`CAREER_BADGES`)** med defensiv sanitering (`sanitizeCareerState`) och återställningsfunktion.
  * **Ny `Rutter & Åkeri`-dialog (`CareerModal.tsx`):** tre flikar (*Svenska rutter (3)* med SVG-höjdprofiler och väghändelse-växlare, *Åkeri & Certifikat*, *Körjournal*) åtkomlig direkt från toppraden och `Verktyg`-menyn. **Transportrapport 2.0** i `RouteHud.tsx` visar komplett resultaträkning i SEK, nytt ruttbästa och nyupplåsta certifikat.
* **Två nya uppdrag (totalt 30 uppdrag — `src/game/missions.ts`):**
  * **#29 Vinterfjället: Snöbacke ±9 %** (`CMO123`, `routeId: 'vinterfjall'`, packad snö, stark sidvind & svartis i dalgången).
  * **#30 E4 Högbron: 34,5 m / 74 t i sidvind** (`TYP6X4 + adouble34`, `routeId: 'e4_hct'`, tungt 74 t BK4-fjärrtåg över snedkabelbron).
* **Verifiering:** `npx tsc --noEmit` (0 fel), **1 234 tester i 55 testfiler** (100 % gröna, inkl. handräknade tester i nya `tests/route-events-and-career.test.ts` samt multi-rutt- och winding-verifiering i `tests/route-and-traffic.test.ts`), `npm run build` & `npm run build:single` (0 varningar) samt autonom live-QA i isolerad Chrome (`1280 × 800`, 0 konsolfel, 0 sidfel, 0 WebGL-varningar, 0 px HUD-överlapp över samtliga 3 rutter och `Rutter & Åkeri`-dialogen).

## 2.1.0 – 2026-12-02

**"Realismlyft: Grafik, Terräng & Tunglastbilsfysik"** — lyfter både 3D-landsvägen/fordonsdetaljerna och tunglastbils- samt HCT-fysiken i ett sammanhängande paket (P1–P3 + G1–G3). Samtliga verifierade fordonsprofiler (`CMO123.ts`, `EAO533.ts`) och författningstabeller (`se-data.ts`) är helt oförändrade.

* **Full HCT-bromsfysik, sidvind, vattenplaning & styrbar axel (P1 — `src/physics/multiArticulation.ts`, `src/trailerUnit.ts`, `src/ui/App.tsx`, `Scene3D.tsx`):**
  * 2-lednings DUOMATIC-pneumatik per HCT-enhet (`ebs` snabb vs `delayed` äldre reläventil), automatisk katastrof-/fjäderbroms vid matartryck `< 4,5 bar`, släpsträckbroms (`H`), termisk bromsskivemodell och fading `> 320 °C` per enhet (värms enbart av färd-/sträckbroms, inte av dragbilens VEB+), vattenplaning per axelgrupp vid `≥ 1,5 mm` vatten, aerodynamisk sidvind per skåpenhet (`computeWindForces` inkl. sidokraft, girmoment, längskraft och direkt krängningsmoment), medspårande/aktivt styrbar sista axel `≤ 30 km/h` (TSFS 2025:17 13 § / 33 § på `S1`/`L1`) samt verklig sammanvägd `unitCogFromHitch_m` ur lastade kollin i `analyzeHctCombination`.
* **Kombinerad Pacejka Magic Formula & ruttens broskarvar/ISO-klasser (P2 — `src/physics/tyres.ts`, `drive.ts`, `multiArticulation.ts`, `src/game/route.ts`):**
  * Ny `pacejkaLateralForce()` (kombinerad glidning med $E = 0$, underlagsberoende formfaktor $C \in [1{,}28;\; 1{,}42]$ och ren $C_\alpha$-lutning kring $\alpha = 0$ med autentisk topp och fall efter greppgräns) ersätter `tanh` i både `drive.ts` och `multiArticulation.ts`.
  * Exporterade `routeRoadSurfaceImpulse_m(s)` (broexpansionsfogar vid `s = 1 470` och `1 630 m`, `+16 mm`) och `routeIsoClassAt(s)` (`A` på utfart, `C` på kundgård `1 960–2 050 m`, `B` på landsväg) kopplade rakt in i 2-DOF-fjädringen `stepSuspension` i ruttläget.
* **Drivmomentsvridning i låga växlar & utvändig 3D-hyttfjädring (P3 — `src/physics/drive.ts`, `src/ui/three/models.ts`, `Scene3D.tsx`):**
  * Växelutväxlingsberoende drivmomentsreaktion `((drive · R) / i_bak) · ((i_gb − 1) / i_gb) · 0,38` i `mRoll` (starkast på C1/1:an, exakt 0 på direktväxel 1:1).
  * Utvändig 4-punkts luftfjädrad hyttgrupp (`cabMount` på `TruckModel`, skild från rammonterade `frontArches`) som rör sig synligt utifrån med `cabRoll`/`cabPitch` under färd.
* **Landsväg 2.0 (G1 — `src/rendering/materials/AsphaltMaterial.ts`, `src/ui/three/roadMesh.ts`, `Scene3D.tsx`):**
  * Ny `wetnessUniform` (`uWetness`, shader-nyckel `stls-pbr-asphalt-v2`) med mörkad regnvåt asfalt och speglande världskoordinat-pölar (`roughness 0,14–0,28`).
  * Delad PBR-asfalt med 300 m-normaliserade UV:er och sanna 3D-lutningsnormaler (`computeRoadSurfaceNormal`) på hela 3,4 km-landsvägen och BK4-omfarten, 3D-profilerade grusvägrenar/diken/slänter (öppna över älven `1 466–1 634 m`), **Älvbron 2.0** (betongpelare ned till `y = −5,5 m` med fundament, längsgående stål-lådbalkar, fackverkskryss, 2 stål-dilatationsfogar vid `1 470 / 1 630 m` och PBR-vattenyta), svenska vägkantsreflexstolpar (`InstancedMesh`), flerskiktad nordisk gran- och björkskog med per-instans färgvariation samt landmärkesbelysning kopplad till `RouteWorld.setNightMode(isDark)` och full `dispose()`.
* **Sann 3D-backlutning, HCT-detaljer, AI-hjul, 165 m helljus & HCT-bromsrök (G2 + G3 — `src/physics/traffic.ts`, `trafficMesh.ts`, `models.ts`, `Scene3D.tsx`):**
  * `AiVehicle.pitchRad` + 3D-lutning i `trafficMesh.ts` samt 5:e `InstancedMesh` med 4 hjul per AI-fordon och separat hytt/skåp för mötande lastbilar.
  * `HctUnitsModel.sync()` samplar både främre koppling och bakre axelgrupp för sann 3D-pitch på `+7 % / −8 %`-backar, rättar det inverterade krängningstecknet (`-pose.roll`), samt visar luftbälgar, stänkskärmar, orange HDR-sidomarkeringslyktor, DUOMATIC-slangar, däckbuktning, styrbar sista axel, per-enhet glödande bromsskivor (`> 330 °C`) och full `dispose()`.
  * Fixad 3D-höjd och lutning för `trailerModel` och `skidMarks` i ruttläge, `165 m` helljus (`70 m` halvljus) samt blågrå bromsrök från överhettade HCT-axelgrupper (`> 340 °C`).
* **Live webbläsar-QA i isolerad Chrome + Playwright (`1280 × 800`, Scenarion A–F) & åtgärdade buggar:**
  * **Korrigerad triangel-winding på 3,4 km-landsvägen (`src/ui/three/roadMesh.ts`):** `buildStripGeometry`, `buildSlopedVergeGeometry`, den streckade mittlinjen (`dashGeo`) och `buildBk4BypassGeometry` hade nedåtriktad winding (`T × R = −Y`), vilket gjorde att `FrontSide`-vägbanan, linjerna, dikena och BK4-omfarten cullades uppifrån sedan v2.0.0. Rättad till `(a, b, c, b, d, c)` (`cross.y > 0`), kompletterad med bredare nordiskt landskap (`halfW + 88 m`), sömlös startasfalt/markbakgrund och ett nytt geometriskt regressionstest i `tests/route-and-traffic.test.ts`.
  * **Vändskivelast `U` & 6×4 tandem-HUD i provkörning (`src/trailerUnit.ts`, `src/ui/App.tsx`, `Scene3D.tsx`):** `analyzeHctCombination` returnerar nu `tractorCouplingLoads`, som skickas in i `buildTestDriveData` så `TYP6X4` kör med verklig bruttovikt och boggigrepptryck (`21,4 t`, `7,1 t` per drivaxel, noll falskt `ASR`-spinn i regn). Hjuldiagrammet i HUD:en visar nu dubbla tandemdrivhjul på `A2 + A3` för 6×4 i stället för felaktigt `"A3 LYFT"` (och döljer `A3` på 4×2), verifierat med nytt regressionstest i `tests/fifth-wheel-and-multi-articulation.test.ts`.
  * **Natt/regn-ljussättning, 165 m helljus & ren ruttmiljö (`src/ui/three/Scene3D.tsx`, `roadMesh.ts`):** Döljer gårds-/kajmiljön (`t.yard.group`, `t.dock.group`) samt platta `t.reflector` i ruttläge (och återställer dem i cleanup), kopplar bort dolda gårdszoner (`SPLIT_MU_ZONE`, `WATER_POOL_ZONE`, vägbulor) i ruttläge, låter regn/snö följa backhöjden `t.truck.rig.position.y`, tar bort dubbelmörkning på våt asfalt (`look.wet.color = 0xd8dde4`) och uppgraderar `165 m`-helljusets riktning/styrka (`decay = 0,85`, sikte `70 m` framåt) samt gatlyktornas/reflexstolparnas nattglöd.
* **Verifiering:** `npx tsc --noEmit` (0 fel), **1 228 tester i 54 testfiler** (100 % gröna), `npm run build` (390 ms, 0 varningar), `npm run build:single` (545 ms, 2 069 kB) samt komplett live-QA i isolerad Chrome (`1280 × 800`, 0 konsolfel, 0 sidfel, 0 WebGL-varningar, 0 px HUD-överlapp i samtliga 6 scenarion A–F).

## 2.0.1 – 2026-12-02

**Oberoende teknisk granskning av v2.0.0 — samtliga 18 fel (F1–F18), 4 testbrister (T1–T4) och 7 misstänkta punkter (S1–S7) åtgärdade med analytiska/handräknade orakeltester.** Samtliga verifierade registerdata (`CMO123.ts`, `EAO533.ts`), författningstabeller (`se-data.ts`), lag (1972:435) 2–5 §§ kärnformler (inkl. 5,6 t på 11 axlar = 0 kr) samt `solver.ts`/`stability.ts`/`turning.ts`/`trailer.ts` är oförändrade.

* **HCT-fysik: 2×2 ABA N-enhetsmodell, lutningskraft per enhet & post-lyft vältning (`src/physics/multiArticulation.ts`, `src/physics/drive.ts`, `src/trailerUnit.ts`, `src/ui/three/Scene3D.tsx`):**
  * **F1, F3, T2, S3:** Omskriven `stepMultiArticulation()` som exakt fördröjningsfri 2×2 Articulated-Body Algorithm (ABA) med absolut kursintegration (utan dubbel subtraktion av `parentYawRate`), exakt off-axle hastighets- och accelerationspropagering, per-axel sidogrepp/relaxation i boggi/trippel, korrekt `aLong_CG = aLong_H + xG·r²`, analytisk lateral kopplingsmassa (`hitchLatMass_kg`), sidokraft/girmoment till dragbilens `stepDrive` och oklampad fysikalisk `rwaRatio`.
  * **F2:** Per-enhet backlutningskraft (`-effLongMass·g·sin θ`, utan dubbelräkning av vändskivelasten `U`) samplad vid varje enhets världsläge längs `SWEDISH_ROUTE`.
  * **F15 & S2:** Verklig sammanvägd tyngdpunktshöjd (`unitCogHeights_m` ur tara + lastade kollin), axelantalsskalad krängstyvhet `hctUnitRollStiffness_NmPerRad(axleCount)`, LTR/hjullyft + post-lyft tippfysik med Steiners tröghetsmoment kring ytterhjulslinjen (infört även i `src/physics/drive.ts` vid `isFullLift`) samt verklig spelkonsekvens vid vältande HCT-släp (varning, nödbroms och kritisk ruttöverträdelse `'trailer_rollover'`).
  * **F17:** Oberoende momentjämviktskontroll (`unitMomentResiduals_Nm`, `maxMomentResidual_Nm < 1e-6 Nm`) i `solveKingpinCascade`, inkl. exakt momentfördelning över axelavståndet för 2-axlig konverterdolly med ledad dragstång.
* **Svenska HCT-/BK2-regler, ordagranna primärkällor & släpgeometri (`docs/sources/`, `src/regulations/hct.ts`, `combination.ts`, `src/game/weighing.ts`, `src/trailerUnit.ts`):**
  * **F17/T3:** Hämtade officiella PDF:er från Transportstyrelsen och sparade ordagranna källutdrag i `docs/sources/`: `tsfs_2025_17_hct_utdrag_2026-12-02.txt` (1–46 §§ + Bilaga 1), `tsfs_2026_74_skylt_utdrag_2026-12-02.txt` (11 § skyltning från 2026-07-14) och `tsfs_2018_40_over64t_utdrag_2026-12-02.txt` (konsoliderad t.o.m. TSFS 2023:44).
  * **F4, S5:** Uppdaterad antagen (`estimated`) geometri för `SEMI_136_FRONT_UNIT`, `SEMI_136_REAR_UNIT`, `DOLLY_2AX_UNIT` och `LINK_TRAILER_UNIT` så samtliga presetter uppfyller TSFS 2025:17 (13–17, 33–35 §§) och TrF 4 kap. 17/17 f §§ (hörnradie fram ≤ 2,04 m, kingpin → bakkant ≤ 12,0 m, realistiska nominella längder t.ex. 31,9 m för `adouble34`). Negativ kopplingslast (`U < 0`) flaggas nu alltid som `'over'` (`hasNegativeCouplingLoad`).
  * **F9, F10:** Dolly-boggi och enskilda släpaxlar prövas mot TrF 4 kap. 12 § (`BOGIE_BANDS`/`TRIPLE_BANDS`/`AXLE_LIMITS`) i `evaluateMultiUnitCombination`; ny `fullTrainOverloadFee` i `src/game/weighing.ts` räknar 2 § (axel/boggi/trippel över dragbil, dolly och alla släp), 4 § 1 st. (tåg), 4 § 2 st. (per fordon) och 5 § (högsta belopp) med bevarat 4 §/3 §-avdrag.
  * **F11–F14, F16:** Explicit `isTemperatureControlled` för bredd 2,56–2,60 m (`null` → `'indeterminate'`, `false` → `'over'`); 25,25 m på allmän väg (`'public_road'`) utan krav på utpekat vägnät; samtliga TrF 4 kap. 17/17 f § delmått (`12,0 / 2,04 / 21,86 / 22,9 / 29,25 m`, `21,86 / 22,9` villkorade av `> 24 m`); fullständig **TSFS 2018:40** (7, 8, 10, 13, 14 §§ för > 64 t och ≤ 25,25 m) + **TSFS 2025:17** (5–46 §§ + 11 §/TSFS 2026:74); vändcirkeln 12,5 / 5,3 m rättad till **TrF 4 kap. 17 § 10** och prövad enbart på motordrivet fordon (`motorVehiclePassesTrf17_10`, tågets svepbredd informativ).
* **Ruttläge "Från kaj till kund", AI-trafik & 3D-prestanda (`src/game/route.ts`, `src/physics/traffic.ts`, `src/ui/three/Scene3D.tsx`, `roadMesh.ts`, `trafficMesh.ts`, `RouteHud.tsx`):**
  * **F5, T4:** Ren, enhetstestad `evaluateRouteInspection()` + `evaluateStop1Live()` som väger **hela fordonståget live** (solo, ekipage och HCT) med kvarvarande gods efter Stopp 1, fullständig lag (1972:435) 2–5 §§ avgift och borttagen påhittad avgiftsfallback.
  * **F12:** Ren `evaluateBridgeCrossing()` som prövar Älvbron mot faktisk **BK2** (bilaga 2 + 10 t axel / 16 t boggi, borttagen påhittad 28 t-gräns) och redovisar brons lokala 24 m-längdföreskrift separat som spelpremiss (`BK2 · LOKAL MAX 24 M`).
  * **F6:** Borttagen 3,6×-felaktig bränsleformel och godtycklig `0,65 × tara`-nyttolast; använder drivlinans verkliga BSFC-delta (`fuelUsed_l` / `lngUsed_kg`), exakt `computeFuelStep_l()` som fallback, separat LNG/CH₄ + pilotdiesel CO₂-beräkning och verklig lastad nyttolast (`computeRoutePayloadTon()`, `null` l/tonkm vid tomkörning).
  * **F7, S6:** Höjdprofilen `routeElevation()` justerad till 12,48 m platå (280 m / 245 m) → exakt **+7,0 %** stigning och **−8,0 %** utförsbacke (±0,2 %); rättad kommentar om trafikplatskurvan (R ≈ 154 m).
  * **F8:** Säker AI-återcirkulation i `src/physics/traffic.ts` som aldrig placerar fordon inom ±45 m från spelarens tåg eller inom 35 m från annat AI-fordon i samma körfält (0 kollisioner och 0 överlapp).
  * **F18, S1, S4, S7:** `.dispose()` på alla `InstancedMesh` i `roadMesh.ts` och `trafficMesh.ts` (anropat i `Scene3D.tsx`), skuggfrustum `follow(x, z, y)` följer backhöjd + 10 m HCT-offset, dynamisk ruttstart `startS = Math.max(16, Math.ceil(trainLen + 8))` och förallokerade scratch-`THREE.Vector3` i kamera-/spegelloopen.
* **Verifiering:** `npx tsc --noEmit` (0 fel), **1 220 tester i 54 testfiler** (100 % gröna), `npm run build` och `npm run build:single` gröna.

## 2.0.0 – 2026-12-02

**"Från kaj till kund, 34,5 m HCT & Plattform 2.0"** — en stor milstolpe som förenar svenska vändskive- och 34,5 m / 74 t HCT-fordonståg, ett sammanhängande 3,4 km 3D-ruttläge med delavlastning i fält, Polisens flygande kontroll och IDM AI-trafik samt full modernisering av bygg-, test- och skrivbordsplattformen (inkl. v1.6.1-fixen för överlappsfri provkörnings-HUD). Samtliga verifierade registerdata för `CMO123` och `EAO533` är helt oförändrade, och samtliga nya typfordon (`TYP6X4`, semitrailers, dolly, link-trailer) är uttryckligen märkta `estimated` (*antagna typfordon – ej registrerade fordon*) med `null` på okända tekniska maxgränser.

* **Svenska vändskiveekipage & 34,5 m / 74 t HCT-fordonståg (`src/regulations/hct.ts`, `combination.ts`, `evaluate.ts`, `src/vehicles/profiles/TYP_DRAGBIL_6X4.ts`, `chassisLab.ts`, `src/physics/multiArticulation.ts`, `src/trailerUnit.ts`):**
  * **Verifierade primärkällor:** ordagrant utdrag av **Trafikförordningen (1998:1276) 4 kap. 15–17 f §§** (`24,0 / 25,25 / 34,5 m`, `21,86 / 29,25 m` lastlängd, `2,55 / 2,60 m` bredd, `12,5 / 5,3 m` vändcirkel) samt **TSFS 2025:17** (ikraft 2025-04-15, ersatte TSFS 2023:42: A-/AB-/B-/C-dubbel, Nordisk kombination, 12 § krav på ≥ 2 drivande axlar och ≥ 310 kW när bruttovikten överstiger 64 ton) sparade i `docs/sources/` och verifierade i `tests/hct-regulations-source.test.ts`.
  * **Typdragbil `6×4` tandem (`TYP6X4`, `status: 'estimated'`):** 3-axlig dragbil med två drivaxlar (tandem A2+A3), 441 kW (antagen), skjutbar JOST-vändskiva (`fifthWheelPos_mm` i `AxleLabPanel` som omfördelar kingpin-trycket $U$ live mellan A1 och tandemboggin samt flyttar 3D-vändskivan längs skjutskenorna!) och tydlig proveniensvarning i `VehiclePanel`.
  * **1–3-leds HCT-ekipage & kingpin-kaskad:** lastbara påhängsvagnar/link-trailers för `semi136` (16,5 m), `nordic27` (26,4 m Nordisk kombination med långdolly — visar `CMO123` 6×2:s 64 t-spärr enligt TSFS 2025:17 12 §), `bdouble32` (31,2 m B-dubbel) och `adouble34` (33,8 m / 74 t A-dubbel i BK4 med 11 axlar). Exakt statisk kingpin-kaskad (`solveKingpinCascade`, `< 1e-6 kg` balansfel), UNECE R55 § 2.6.1 vändskive-D-värde ($D = g \cdot 0{,}6 T R / (T + R - U)$), flerledad svepbredd (`multiJointSweptPath`), Lag (2001:559) 2 § korrekt axelgruppsbruttovikt för påhängsvagnar i `evaluate.ts` samt realtidsstegaren `stepMultiArticulation` med kaskad-RWA, 1-DOF krängning och dollyspärr.
  * **3D-modeller (`src/ui/three/models.ts`):** komplett dragbilschassi med gångbord i durkaluminium, skjutskenor, gjutjärnsvändskiva, suzie-spiralslangar och 1–3 kopplade 3D-enheter (`buildHctUnits`) + anpassad följekamera för 34,5 m fordonståg.
* **"Från kaj till kund" – 3,4 km 3D-ruttläge, delavlastning, flygande kontroll & IDM AI-trafik (`src/game/route.ts`, `src/physics/traffic.ts`, `src/ui/three/roadMesh.ts`, `trafficMesh.ts`, `RouteHud.tsx`):**
  * **Kontinuerlig 3,4 km svensk landsvägskorridor (`SWEDISH_ROUTE`):** terminalutfart (50 km/h) → trafikplats (40 km/h) → 80-landsväg med **+7 % stigning och −8 % utförsbacke** (matas live in i drivlina, VEB+ och bromsvärme) → **Älvbron (BK2 · max 24 m)** med parallell **BK4/HCT-omfart** till höger → **Stopp 1: Kundgård utan lastkaj** med live delavlastning (`Lossa Stopp 1 [U]`, räknar om `analyze()`, uppdaterar 3D-pallar och avslöjar framaxelfällan!) → **Polisens flygande kontrollplats** (vägning av kvarvarande gods inkl. tekniska & juridiska gränser, TSFS 2017:25, TSFS 2025:17 och lag 1972:435 avgift) → **Stopp 2: Logistiknav** med full **Transportrapport** (`l/100 km`, `l/tonkm`, CO₂, max bromstemp, stjärnor).
  * **Deterministisk IDM AI-trafik (`src/physics/traffic.ts` + `trafficMesh.ts`):** Treibers Intelligent Driver Model i båda körfälten (`Ingen` / `Normal` 8 fordon / `Tät` 14 fordon), med personbilar, skåpbilar och mötande lastbilar renderade i endast 4 `InstancedMesh`-draw calls, automatiska bromsljus, säker avståndshållning även bakom 34,5 m HCT-tåg och orienterad SAT-kollisionskontroll.
  * **Fyra nya uppdrag (#25–28, totalt 28 uppdrag i `src/game/missions.ts`):** *#25 Distributionsrundan: Kaj till kund*, *#26 BK2-bron i regnet*, *#27 Nordisk kombination 26,4 m (64 t)* och *#28 E4 Fjärrexpressen 34,5 m / 74 t*.
* **Plattforms- & tekniklyft (`package.json`, `desktop/package.json`, `vite.config.ts`):**
  * Uppgraderat bygg- och testkedjan till **Vite 8.4.1** (Rolldown, `codeSplitting` med 5 rena chunkar för webb/PWA + bevarad singelfil `dist-single/lastsimulator.html` för skrivbordsappen), **Vitest 5.1.2**, **`@vitejs/plugin-react` 6.3.0**, **`vite-plugin-pwa` 2.0.0**, **Electron 45.5.0** och **electron-builder 26.18.0** (0 peer-konflikter, 0 byggvarningar).
* **Verifiering & live-QA (`1280 × 800`):** `npx tsc --noEmit` 0 fel; **1 202 tester i 54 testfiler** (100 % gröna på 6,4 s); live-QA i webbläsare hittade och verifierade fix av noll-normaler i `buildRailGeometry` (HDR Bloom-skydd) samt 0 px överlapp mellan `<header>`, `.route-hud`, `.test-hud` och `.pt-hud`, 0 konsolfel och 0 sidfel.

## 1.6.1 – 2026-12-02

**Överlappsfri provkörnings-HUD på kompakta skärmar (`1280 × 800` m.fl.).**

* **Dynamisk höjdbegränsning & kompaktläge (`cameraConfig.ts`, `Scene3D.tsx`, `PowertrainHud.tsx`, `app.css`):** ny ren `computeDriveHudBounds()` kombinerad med `ResizeObserver` på toppanelen (`.track-stack`) ser till att både högra `.test-hud` och vänstra `Motor-HUD [6]` alltid börjar minst `8 px` nedanför toppanelens och banbannerns verkliga nederkant (utan några DOM-läsningar i 3D-renderloopen). Vid begränsad skärmhöjd aktiveras ett kompaktläge (`.test-hud.compact`) med mjuk vertikal scroll så hastighetsmätare, kamera- och spegelknappar alltid förblir fria och klickbara även vid 4 rader `BK4 38 t` + dubbla backspeglar.
* **Tester:** 1 186 tester i 51 testfiler (+1 nytt test för `computeDriveHudBounds` i `tests/v150-camera-and-qa-fixes.test.ts`), live-verifierat på `1280 × 800` (0 px överlapp, 0 konsolfel).

## 1.6.0 – 2026-12-02

**Realistisk tunglastbilsfysik, förbättrad stabilitet och kontrollerad styrkänsla.** Åtgärdar fem samverkande grundorsaker bakom för tidig vältning och ryckig styrrespons (dokumenterat i `docs/KORFYSIK_GRANSKNING.md`). Samtliga verifierade/uppmätta fordonsdata i `CMO123.ts` och `EAO533.ts`, laglighets-/viktberäkningar och statiska `stability.ts`-formler är oförändrade.

* **Frikoppling av okänt externt `0,46 g / 0,41 g`-tak från 4-DOF-provkörning (`src/ui/App.tsx`):** `buildTestDriveData` använder inte längre `CMO123.dynamics.rolloverEstimate` (okänt lastfall) eller `firstWheelLift_g` som ögonblickligt vältningsstopp i `stepDrive`, eftersom lastfall och 3D-tyngdpunkt är exakt kända i provkörningen. Värdena bevaras oförändrade i fordonsprofilen samt i statiska `curveLimit` och Dynamikfliken.
* **Fysisk 4-DOF-vältning, axeltrycksbevarande hjullyft & realistisk dämpning (`src/physics/drive.ts`, `src/physics/inertia.ts`):**
  * Separerat `wheelLift` (inre hjulet når `0 kg` utan att skapa fantomvikt `> N_axel` på ytterhjulet) från fullbordad vältning (`tipped`). Tagit bort transient dämparspik `c_φ·φ̇` från vältningsutlösaren `dynRollRatio`, samt infört fysisk krängning kring ytterhjulslinjen efter fullt innerhjulslyft (med `zRoll·sin(roll)` rent separerat från `sign(mGroundElastic)`) så bilen bara välter när den faktiskt rullar förbi balansfasen (`~12°–19°`), medan *Gren B* (utan `chassis`) behåller sitt analytiska kontrakt.
  * Sänkt däckens kurvstyvhet `CHASSIS_MODEL.tyre` till realistiska 22,5"-lastbilstypvärden (`c0 = 8,8 / 10,2 rad⁻¹`) och höjt krängningsdämpningen till `152 kNms/rad` ($\zeta_\phi \approx 0{,}28\text{–}0{,}35$).
* **Rättad RSP/ESC-avstängning vid rattåtergång, farthysteres & överstyrningsfokus (`src/physics/drive.ts`, `src/ui/three/Scene3D.tsx`):** `DriveState` sparar nu föregående stegs sanna sidoacceleration `ay` (inkl. `dv_y/dt`) i stället för `v * yawRate`, använder jämn RSP-hysteres i både kränghot (`till ≥ 0,68`, `från < 0,48`) och hastighet (`till > 4,0 m/s`, hålls aktiv ned till `> 1,2 m/s` med mjuk avrampning så topptunga bilar aldrig klipper RSP och välter vid `14 km/h`), ökad RSP-broms-/girauktoritet samt släp-RSP-återkoppling (`externalRollThreat`). Dessutom stabiliserar `mEsc` överstyrning/sladd utan att förstärka insvängningen under naturlig understyrning (`|r| ≤ |rRef|`), vilket halverar släpkrängningen i `55 km/h` älgtest med `ESC PÅ`.
* **2-leds `full_trailer`-koppling, låst dolly med hysteres, knäckstopp & krypstoppsbroms (`src/physics/trailer.ts`):** Rättat 2-kropps Newtonsk vändkrans-/dragstångsprojektion (`mDollySelf = 6 %`, `mBoxFull = 94 %`, exakt `ψ₂ → ψ₁`) och exakt Jacobian `hitchLatMass_kg` i alla ledvinklar (eliminerar lateral co-simuleringsoscillation i 24 m-rondell), lagt till hysteres (`< 3,95 / 4,55 m/s`, `≤ 15° / 18°`) och `0,25 s` S-kurveblandning (`dollyLockBlend`) där den låsta 1-ledsgrenen (`_L`: `I_H,locked`, `fyD + fyR`) och olåsta 2-ledsgrenen (`_U`) hålls **100 % åtskilda** ända fram till sammanvägningen av färdiga krafter och `hitchLatMass_kg` (konvex kombination som eliminerar `hitchLatMass_kg = 0`-kollaps och `±136 kN`-oscillation vid måttlig kurva förbi `4,55 m/s` samt `97,2 kN` 74-växlings gränscykel i `−70°`-jackknife), lagt till första ordningens färdbromsramp (`τ = 0,075 s`) även utan `usePneumatics`, separerat inåtgående `66°–70°` knäckstoppsdämpning (`closeRate > 0,035 rad/s`, direkt mot `geoPen` i kinematiskt läge) från mjuk `smoothstep(-0,12, 0, closeRate)`-tröghetskoppling (`pen1`/`pen2`/`penC`), flyttat `[1,0; 2,4) m/s` lågfartsblandning av `fyDolly`/`fyT` till exakt **en** punkt efter knäckstoppsklampningen (eliminerar `−18,4 kN` längdhopp vid `jk: true → false`), samt ersatt den linjära tangentextrapoleringen (`mAxFeedback * trk.ax` och oskalad `hitchLatMass_kg` vid `softClampLat`-mättnad, som annars gav `−g''(x)·x` upp till `6 085 kg` / `−71,2 kN` fantomkraft i svänginbromsning) med direkt noll-accelerationsutvärdering (`trk.ax = 0` för `hitchLongForce_N` och `aHl = 0` för `hitchLatForceNonInertial_N` med `softClampLat` över `0,54–0,60·m·g` resp. `0,585–0,65·m·g`) samt `softClampLat.deriv`-skalad derivata och exakt kraftbevarande sekantmassa i `hitchLatMass_kg`, ersatt den hårda `0,05 m/s`-bromsavstängningen (`dirSign`) med mjuk `0,15 m/s`-ramp och statisk bromshållkraft mot retardationströghet/lutning/vind (eliminerar `77 kN`-stoppbromsspik i sväng), rättat `mUnsprung` till `axleLoad_kg` och `zRoll·sin(roll)`-tecken, höjt `box12`/`box18`/`full32`/`full38` krängstyvhet och dämpning ($\zeta_\phi \approx 0{,}26\text{–}0{,}28$) samt infört fysisk post-lyft-vältning på släp.
* **Realistisk tunglastbilsstyrning (`src/physics/driverControls.ts`, `src/physics/drive.ts`):** `computeSpeedSteerAuthority` begränsar landsvägsstyrning till `~8°–10°` i `70–90 km/h` (gäller nu även USB-ratt och musratt) med bibehållen full `40°` lågfartsauktoritet upp till `~24 km/h`; `DRIVE_TEST.steerRate = 0,72 rad/s` och digital `baseRate = 1,05`.
* **Tester & dokumentation (`tests/`, `docs/`):** Uppdaterat direktkonstant- och styrresponstester (`tests/inertia.test.ts`, `tests/v110-driving-realism.test.ts`, `tests/drive.test.ts`, `tests/trailer.test.ts`), lagt till 26 omfattande kör-, släp- och vältprov (T1–T10 samt `T3b`, `T5b`, `T6b`, `T7d`, `T8b`–`T8l`) i `tests/driving-rollover-realism.test.ts` samt uppdaterat `docs/KORFYSIK_GRANSKNING.md`, `docs/FYSIK.md`, `docs/TESTRESULTAT.md` och `HANDOFF.md`.

## 1.5.1 – 2026-12-01

**Prestandafix för 3D-renderloopen (v1.5.0-regression).** Rättar en allvarlig `requestAnimationFrame`-förgrening som uppstod när kameran rörde sig vid lastkajen i v1.5.0.

* **Enkel-RAF-garanti i `Scene3D.tsx`:** i v1.5.0 anropade `tick()` metoden `controls.update()` (både vid kameratween och vid ny `OrbitControls`-dämpning) efter att `raf = 0` satts. Det skickade synkront `'change'` → `kick()` (RAF #1), varefter slutet av `tick()` schemalade ännu en `requestAnimationFrame(tick)` utan `raf === 0`-kontroll (RAF #2) – vilket fördubblade antalet parallella 3D-renderingar per bildruta (`2^N`). Nu sker alla interna `controls.update()` via `updateControlsSilent`, `'change'` ignoreras re-entrant inifrån `tick()`, `tick()` kräver `raf === 0 && !disposed`, och `disposed` stoppar eventuella kvarvarande callbacks vid avmontering.
* **Cachade viewportmått & vsync-sammanslagning:** `render()` läser cachade `viewW`/`viewH` (uppdaterade i `ResizeObserver`) i stället för `mount.clientWidth`/`mount.clientHeight` varje bildruta (eliminierar påtvingad DOM-layout/reflow), och både `OrbitControls`-ändringar och palldragning (`onMove`) samlas ihop via `kick()` till högst en rendering per skärmuppdatering. Dämpningsfaktorn höjdes från `0,08` till `0,12` (tröskel `5e-4`) för rappare respons och snabbare vila.
* **Tester:** 1 159 tester i 50 testfiler (+1 regressionstest för enkel-RAF och viewport-cachning i `tests/v150-camera-and-qa-fixes.test.ts`).

## 1.5.0 – 2026-12-01

**"Kamerakontroll, Kamerainställningar & Helhetsgranskning"** — nytt konfigurerbart kamerasystem för lastkaj, provkörning och truckläge, överlappsfri PIP-layout för backspeglar/backkamera/Motor-HUD, märkt låskapacitet för 2-zons mellanvägg samt rättelser av samtliga brister från fullständig kod- och webbläsargranskning. Samtliga 24 uppdrag och 12 körprov är helt oförändrade.

* **Kamerainställningar & fri kamerastyrning (`src/ui/three/cameraConfig.ts`, `Scene3D.tsx`, `App.tsx`):**
  * Ny ren TS-modul `cameraConfig.ts` med persistent lagring (`stls.camera.v1`) och ny sektion **Kamerainställningar** i *Hjälp och information* (samt snabbknapp `⚙ Kamera` i kaj- och kör-HUD): synfält **FOV (35–65°)**, mjuk **kameradämpning** för OrbitControls, separat **rotations-, zoom- och panoreringskänslighet**, **inverterad vertikal styrning**, **fri kamerarotation & mushjulszoom i Provkörning och Truckläge**, **automatisk återcentrering under färd**, **följekamerans avståndsskala (70–160 %)** samt **Ovanifrån-orientering** (fast kartorientering vs fordonets nos uppåt).
  * **Adaptiv inramning vid lastkajen (`computeDockCameraPose` & `clampDockTarget`):** kameravinklarna `1`–`4` anpassar nu avståndet efter fordonslängd och fönsterformat så både `CMO123` (7,35 m) och 13,6 m `BK4`-släp ryms helt utan vänsterklippning även i smalare fönster; blickpunkten begränsas inom gården; pågående kameratween avbryts omedelbart vid egen dragning/zoom; **`0` / `Home`** (samt knappen `⌖ 0`) centrerar kameran.
  * **Kajport B & motpartsfordon (`models.ts`, `Scene3D.tsx`):** Kajport B flyttad bakom det aktiva fordonet (`z = −4,8 m`) med diskret djuptestad skylt, så aktiv dragbil eller 13,6 m släp aldrig skyms i `Översikt (1)` eller `Sida (3)`.
  * **Provkörning – fri kamera, fri sikt & läsbar Hyttvy (`models.ts`, `Scene3D.tsx`):**
    * Dra med mus/finger på 3D-ytan för fri kamerarotation (inkl. huvudvridning i *Hyttvy* och *Sidoruta back*), zooma med mushjulet och dubbelklicka eller tryck `0`/`Home` för återcentrering (pausas automatiskt när *Musratt `N`* är aktiv).
    * *Följekamera* vinklas mjukt ut i fri 3/4-vinkel utanför kajväggen när bilen står backad vid Kajport A och glider in bakom fordonet när man rullar iväg.
    * *Hyttvy* justerad så både 3D-mätartavlan och den sekundära 3D-telemetriskärmen syns skarpt ovanför rattkransen.
    * *Hjulvy* breddad för bättre sikt runt hjul, fjädring och koner; återgång från *Älgtest*/*Backe +8 %* snäpper nu direkt tillbaka till Kajport A.
  * **Truckläge (`Y`):** *Förare*-kameran sidoförskjuten förbi motviktstruckens hydraulcylinder för fri sikt mot gaffelspetsarna, förbättrad *Följe*-kamera, fri musrotation/zoom + `0`-centrering samt borttagen dubbelrendering under nederbörd.
  * **Överlappsfri PIP-layout (`computePipLayout`):** exakt synkroniserad geometri mellan WebGL-scissor och CSS-ramar för *Vänster backspegel*, *Höger backspegel* och *Back-/VBG-kamera* vid alla skärmbredder (även `1144 px`), samt automatisk lyftning av *Motor-HUD (`6`)* ovanför vänster backspegel.
* **Kvarstående punkter från granskningen 2026-12-01 (`HANDOFF.md`):**
  * **Mellanväggens märkta kapacitet (`src/cargo/thermoWall.ts`, `securing.ts`, `BodyEquipPanel.tsx`, `PhysicsPanels.tsx`):** valfri inmatning *Märkt låskapacitet (daN)* för låst 2-zons mellanvägg – med märkt uppgift kan lasten godkännas/underkännas skarpt, utan uppgift gäller fortsatt 800 daN uppskattat typvärde ("kan inte fastställas" under gräns).
  * **CMO123 standardväxellåda & svenskt decimalkomma (`src/physics/powertrain.ts`):** fordon med tillåten tågvikt `≥ 60 t` utan angiven växellådsmodell i registret (bl.a. CMO123 med 65 t) får nu 12-stegs överväxellåda (`ATO2612`-typ, 11:an direkt, 12:an 0,80, slutväxel `3,08:1`, `status: 'estimated'`); typisk slutväxel formateras med svenskt decimalkomma (`3,08:1` / `2,64:1`).
  * **Prestanda & offline-cache:** `setPtHistory` uppdaterar endast React-state när *Motor-HUD (`6`)* är öppen; tangenthjälpen återställer `"3 släpaxel"` + kameratips; `vite.config.ts` höjer Workbox `maximumFileSizeToCacheInBytes` till 4 MiB för PWA-offlinecachen.
* **Rättade funktionella och visuella buggar:**
  * **Modaler & tangentbord (`Scene3D.tsx`, `App.tsx`):** `.overlay` ingår nu i modalspärren och `Esc` stänger öppna dialoger (*Hjälp*, *Kamerainställningar*) utan att avsluta pågående Provkörning eller Truckläge; `ResultDialog` tar inte längre `autoFocus` så `Enter` vid hopp över vågkörning inte råkar starta nästa uppdrag; `.skip-tip` är nu en klickbar knapp; pallyftsanimationer och lastsäkringsbrickor rensas direkt vid avfärd till våg.
  * **Släpvägning & påbyggnadsregler (`src/game/weighing.ts`, `cargoActions.ts`, `placement.ts`, `unloading.ts`):** ny `mergeWeighings()` bevarar släpets axlar, axelgrupper och deras gränser i `WeighingReport`; `findFree`, `nudge`, `rotate`, `bestPlacement` och `unloadingPlan` respekterar nu både *Dubbla lastplan* och *2-zons mellanvägg* på dragbil och släp; *Provkörning* använder `resolveTrailerSpec()` för släpets axellaster och bromsrök samt live `curParams.mu`/`rolloverAy` i G-cirkeln.
  * **UI & CSS (`app.css`, `LiveStrip.tsx`, `VehiclePanel.tsx`, `PrintLoadSheet.tsx`):** rättad `var(--line)` i `BodyEquipPanel`, matchande röd pill-stil för `100 % Nödbroms` i `.test-hud`, höjd z-index för `.hud`/toasts över `.track-stack`, åtgärdat horisontellt spill i högerpanelen (*Säkring*, *Dynamik*, *Lossning*, *Gods*), obruten `"0\u00A0%"` i statusraden, bredare `Däckdimension`-fält och vit kontur bakom `TP` på A4-lastbladet.
* **Tester:** 1 158 tester i 50 testfiler (+8 nya regressionstester i `tests/v150-camera-and-qa-fixes.test.ts`).

## 1.4.1 – 2026-12-01

**Granskningsrättelser till v1.2.0–v1.4.0.** Rättar ett fel som gjorde lastsäkringen mildare än verkligheten och tre
avsteg från projektets regler. Uppdrag, körprov och fysiken i provkörningen är oförändrade.

* **Lastsäkring – låst 2-zons mellanvägg (regel 3, `src/physics/securing.ts`):** gods som förstängdes mot mellanväggen
  jämfördes med framstammens EN 12642-krav (upp till 5 000 daN), så omkring 8,5 t kunde visas som säkert förstängt.
  Nu prövas det mot mellanväggens egen kapacitet på 800 daN. Den är ett uppskattat typvärde, så en kraft över 800 daN
  blir "klarar inte" och en kraft under den "kan inte fastställas", aldrig "klarar". Gods framför väggen prövas bakåt
  mot den på samma sätt.
* **Lastsäkring – bomplan, Plan 2:** gods på Plan 2 prövas nu även mot väggens övre del, andelen (H − h)/H enligt
  riktlinjerna avsnitt 6.3. Okänd invändig höjd ger "kan inte fastställas". Med spärrbalk räknas gods på Plan 2 mot
  bakdörrarnas övre del i stället för mot balken.
* De nya kontrollerna (`BarrierLoad`, `barrierLabel`, `deckUpperWallShare`) visas i lastsäkringspanelen, på
  A4-lastbladet, i beräkningsbeskedet, i flikmarkeringen och i uppdragens säkringsmål.
* **Lag (2001:559) om vägtrafikdefinitioner (regel 4):** definitionerna av boggi (< 2 m) och trippelaxel (< 5 m),
  som regelutvärderingen och överlastavgiften använder sedan v1.2.0, har nu en sparad primärkälla
  (`docs/sources/vagtrafikdefinitioner_lag2001-559_2026-12-01.txt`). Gränserna ligger i `AXLE_GROUP_DEFINITION`
  (`src/regulations/se-data.ts`), och ett test jämför dem ordagrant med lagtexten. Kodens gränser stämde redan.
* **Ursprung i fordonsmenyn (regel 1):** fordonskortet visade modell, årsmodell och axelkonfiguration som
  "Verifierad", och laståtkomst som "Uppskattad", när profilen saknade källa, till exempel efter import. Nu visas
  "Okänd" (`src/vehicles/provenance.ts`).
* **Dokumentation (regel 7):** `HANDOFF.md`, `README.md`, `docs/TESTRESULTAT.md` och `docs/REGLER.md` var inte
  uppdaterade sedan v1.1.1. De beskriver nu v1.2.0–v1.4.1, inklusive de fem testfilerna som saknades.
* **Tester:** 1 150 tester i 49 testfiler (+19 tester: `tests/v141-review-fixes.test.ts` och 4 nya källtester).

## 1.4.0 – 2026-12-01

**"Realistiska Drivlinor, Live Motortelemetri & Avancerad Fordonsmeny"** — komplett fysikalisk tung-lastbilsdrivlina, realtidstelemetri i både HUD och 3D-hyttens sekundära skärm samt en 4-flikig avancerad fordons- och drivlinemeny med interaktiva diagram och icke-förstörande *Drivlinelabb*. Samtliga 24 uppdrag och 12 körprov är helt oförändrade.

* **Fysikalisk drivline-, kopplings-, termik- & förbrukningsmotor (`src/physics/powertrain.ts`, `drive.ts`, `sound.ts`):**
  * **Motorspecifika R6- & V8-kurvor:** Respekterar både `power_kW` och `torque_Nm` i fordonsprofilerna och skiljer på 12,8 l rak 6:a HPDI-LNG (`CMO123`, `345 kW` + VEB+) och 16,35 l V8 diesel (`EAO533`, `382 kW / 2 700 Nm`), med inre motorfriktion samt kompressor- (`~4 kW`) och visko-kylfläktlast (`~20 kW`).
  * **Separerad växellåda × bakaxelutväxling × faktisk däckrullradie:** Två 12-stegsfamiljer (*Direktväxel AT2612-typ* `14,94 → 1,00` med $\eta = 0{,}97$ på 12:an; *Överväxel GRSO925R-typ* `9,16 → 0,80` med $\eta = 0{,}97$ på 11:an och `0,955` på 12:an + `3,27:1` på `EAO533`), dynamisk rullradie $r_{\text{rull}} \approx 0{,}975 \cdot R_{\text{fri}}$ ur drivaxelns däckdimension, split- vs range-växlingstid (`0,15 s` vs `0,34 s` över `6 ↔ 7`) samt effektiv rotationsmasstilläggsfaktor $\gamma_m(g)$.
  * **Torrlamellkoppling med slirningsvärme (`clutchTemp_C`):** Friktionsvärmen $P_{\text{slir}} = T \cdot |\omega_m - \omega_{\text{in}}|$ värmer tryckplattan vid tung backstart på hög växel (varning `> 220 °C`, momentbegränsning `> 360 °C`) medan krypväxel `C1` håller sliret nära noll.
  * **Motortermik & 2D BSFC-förbrukningskarta:** Integrerar kylvätsketemp (termostat `87 °C`, visko-kylfläkt `96 °C` till / `91 °C` från), oljetemp, oljetryck (`bar`), avgastemp (`EGT °C`), `0,0` *fuel cut-off* vid motorbromsning och rätt bränsleslag (Diesel `l/h` & `l/100 km` + AdBlue resp. LNG `kg/h` & `kg/100 km` + tänddiesel).
  * **Distinkt V8- vs R6-motorljud, kylfläktbrus & range-växlingsljud** i `sound.ts`.
* **Live Motortelemetri vid Körning (`PowertrainHud.tsx`, `textures.ts`, `models.ts`, `Scene3D.tsx`):**
  * Utfällbar panel **`Motor [6]`** i Provkörning (infälld som standard för fri sikt) med live SVG-motordiagram och lysande arbetspunkt, split/range/utväxlingskedja, kopplingsslir och kopplingstemp, kylvätske-/olje-/EGT-temperaturer, effektflöde, momentan-/snittförbrukning (`BSFC`) samt 15-sekunders rullande sparkline-graf.
  * Hyttens befintliga sekundära 3D-skärm till höger om ratten (`sideDisp`) visar nu alltid live-motorkurva, temperaturer och förbrukning i *Hyttvy (`C`)*.
* **Avancerad Fordonsinfo- & Drivlinemeny (`AdvancedVehicleModal.tsx`, `VehiclePanel.tsx`, `App.tsx`):**
  * Direktknapp **`Fordonsinfo`** bredvid fordonsväljaren i toppmenyn med 4 flikar: *Fordonskort & Jämförelse* (2D-sidoprofil med måttkedjor, proveniensmärkt datablad, däckrullradie och sida-vid-sida-jämförelse), *Drivlina & Diagram + Drivlinelabb* (interaktivt motor-/VEB+-diagram, sågtandsdiagram `km/h ↔ RPM`, dragkrafts- & backtagningsdiagram vid aktuell bruttovikt samt icke-förstörande *Drivlinelabb* med 4 referensmotorer, lådtyp och slutväxelreglage i Fritt läge), *Axlar, Boggi & Redigering* (utökad med redigerbar effekt, vridmoment, slutväxel, växellåda och däckdimension) samt *Kalibrering & Vågprotokoll*.

## 1.3.0 – 2026-12-01

**"Påbyggnad, VBG-koppling & Hyttsystem"** — sex större verklighetstrogna funktioner på dragbil och släp, både vid lastkajen och ute på körgården (befintliga 24 uppdrag och 12 körprov är helt oförändrade):

* **Dubbla lastplan / Bomplan (Plan 1 + Plan 2) (`src/cargo/doubleDeck.ts`, `collision.ts`, `analysis.ts`, `models.ts`, `PrintLoadSheet.tsx`):** Flyttbara aluminiumbommar i 1,25 m sektioner på både dragbil och släp (ställbar bomhöjd 1,15–1,68 m, bärighet 1 800 kg/sektion, bomvikt 34 kg/sektion inräknad i axeltryck och tyngdpunktshöjd). Kontroll av frihöjd under bommar, fri takhöjd på Plan 2 och ≥ 80 % bomstöd. Fullt stöd i 3D-dragning, Truckläge (`Y`), `SelectionBar` samt separat Plan 1- och Plan 2-ritning på utskrivbart A4-lastblad.
* **4-bladig öppningsbar viksida (`O`), släpets stödben/hjulklossar & ECAS kajnivellering (`src/physics/dockLeveling.ts`, `models.ts`, `BodyEquipPanel.tsx`):** Animerad dragspelsviksida längs vänster skåpsida (öppnas även automatiskt när motviktstrucken kör intill), hjulklossar och teleskopiska stödben på parkerade/frånkopplade släp, samt ECAS luftfjädring vid kaj (`−90..+110 mm`) med fysisk brygglutning, pallyftskraft, 1-klicks auto-nivellering och mjuk automatisk återgång till 0 mm körläge över 15 km/h.
* **Flyttbar 2-zons isolerad mellanvägg & Termolast (`src/cargo/thermoWall.ts`, `securing.ts`, `SelectionBar.tsx`):** Flyttbar 80 mm isolervägg (65 kg punktlast i analysen) som delar skåpet i två oberoende temperaturzoner (*Frys −20 °C / Kyl +4 °C / Torr +15 °C / Värme +18 °C*) med kollisions- och zonkontroll per kolli, formbundet stöd framåt/bakåt i `securing.ts` när väggen är låst i sidoskenorna, samt utritning i 3D och på A4-lastbladet.
* **Fysisk till- & frånkoppling av släp på gården (`T`) + 3D-back-/VBG-kopplingskamera (PIP) (`src/physics/couplingDock.ts`, `Scene3D.tsx`, `sound.ts`):** Koppla loss ett påkopplat släp mitt på gården (sänker stödben, placerar hjulklossar och lossar DUOMATIC-slangarna), kör runt solo, och backa sedan tillbaka med hjälp av den nya 3D-VBG-kameran med riktnings- och centimetervisning samt automatisk VBG-fångsttratt. Toppmenyns snabbknappar finns kvar oförändrade.
* **ECAS Boggipress (`P`), Släpets lyftbara 1:a bakaxel (`3`) & Backlås A3 (`4`) (`src/physics/tractionAssist.ts`, `drive.ts`, `trailer.ts`):** Traktionshjälp enligt EU nr 1230/2012 (≤ 30 km/h, flyttar upp till +30 % drivaxeltryck från stödaxel `A3` → `A2` med mjuk avtrappning 26–30 km/h och exakt massbevarande), lyftbar främre boggiaxel `T1`/`B1` på släp (`Av / Auto / Lyft` med viktspärr, visuellt hjullyft och sänkt rullmotstånd/boggiskrubb) samt backlås som låser medstyrande stödaxel `A3` rakt vid kajbackning.
* **I-Shift körlägen (`Eco` inkl. `I-Roll` / `Standard` / `Power`, `2`), Krypväxel `C1`/`RC1` (`1`), Digital Ombordvåg & komplett Belysnings-/Blinkerspanel (`,`/`.`, `5`, `I`, `O`, `Y`):** Tidigare uppväxling och tomgångsfrirullning (`I-Roll`) i lätt medlut i Eco-läge, ultra-låg krypväxel (max 3,6 km/h) för millimeterprecision mot kaj/VBG, digital ombordvåg (`A1 / Boggi / Släp / Tåg`) i både HUD och 3D-hyttkluster, samt synkroniserade blinkers med automatisk rattåtergång och reläklick, varningsblinkers, helljus, bakre LED-arbetsstrålkastare och tvåtonigt tryckluftshorn.

## 1.2.0 – 2026-12-01

**"Chassi- & axellabb"** — flytta enskilda axlar och hela axelgrupper fritt på både dragbil och typsläp för att experimentera med vikter, laggränser och körning. Icke-förstörande mot verifierade registerprofiler; uppdrag använder alltid originalchassit. 98 nya tester (1 109 totalt).

* **Ren fysikmodul (`src/vehicles/chassisLab.ts`):** Gruppflytt (t.ex. bakboggi `A2+A3`), inbördes axelavstånd (boggispridning), enskilda axlar samt medstyrande/stel stödaxel. Exakt Newtonsk tomviktsjämvikt: fjädrad ram/skåp står still medan ofjädrad axelmassa (950 kg drivaxel, 680 kg övriga) flyttar med axeln – total tjänstevikt bevaras exakt och skåpets bakkant står still medan överhänget ändras. Fysiska gränser: däckfrigång ≥ 1 020 mm, kortaste hjulbas 3,3 m, släphjul minst 0,8 m innanför skåpets bakkant. Flyttade värden märks med proveniens *Axellabb – ej registervärde*.
* **Svenska regler (`evaluate.ts`, `combination.ts`, `trailer.ts`):** Boggispridning byter gräns över 1,0 / 1,3 / 1,8 m; vid **≥ 2,0 m** räknas axlarna som två enkelaxlar (lag 2001:559 om vägtrafikdefinitioner 2 §), vilket även sänker minsta kopplingsavstånd i TrF 4 kap. 13 § (4 m → 3 m). Trippelaxel ≥ 5,0 m räknas inte som trippel. Släpens referensgränser följer aktuellt axelavstånd (t.ex. trippel < 2,6 m → 21 t).
* **Typsläp (`trailerUnit.ts`):** Flyttbar centralboggi (stödlast S, inkl. negativ lyftande krok), dolly (dragstångslängd `L_d`), bakboggi/trippel och spridning – i Kajport B-analysen, kombinationskontrollen och provkörningen.
* **3D (`models.ts`, `Scene3D.tsx`):** Live-axelflytt utan ombyggnad av WebGL-scenen (hjul, stänkskärmar, stänklappar, kardanaxel). Dragbara 3D-handtag vid kajen när fliken *Axlar* är öppen (cyan = enskild axel, gul skena = hel axelgrupp). Knappen *Axellabb* i provkörningen justerar axlar live utan att bilen återställs.
* **Gränssnitt (`AxleLabPanel.tsx`):** Interaktiv chassiritning, sju snabbval, grupp-/axelreglage, jämförelse *Original → Nu* (framaxelandel, bruttotabell, boggigräns, vändcirkel, boggiskrubb, K_us). Ett musdrag = ett ångra-steg. Lastbladet varnar när axlar är flyttade.

## 1.1.1 – 2026-12-01

**"Fullständig QA- och Kvalitetspatch"** — åtgärdar samtliga 35 fel som identifierades vid den genomgripande funktionsgranskningen av v1.1.0 över 3D-modeller, rullande gods, truckläge, tvådelat ekipage, provkörning, förarkontroller, A4-utskrift och beräkningspaneler, verifierat med 10 nya regressionstester (1 011 tester totalt).

* **Rullande cylindriskt gods i 3D & klossnings-UI (`models.ts`, `Scene3D.tsx`, `PrintLoadSheet.tsx`, `SelectionBar.tsx`, `DockBar.tsx`, `CargoPanel.tsx`):** Rättat omkastade `'u'`/`'v'`-axlar i `buildPallet` och provkörningens rullrotation så att `COIL`, `DRUM` och `ROLL_LY` orienteras i rätt ledd med full diameter, placerar klossar/stålvagga framför och bakom i rullriktningen samt roterar fysikaliskt rätt både oroterade och 90°-roterade. Klossnings-UI och A4-lastblad skiljer nu korrekt på `0,8 g` (längsrullning) och `0,5 g` (sidrullning) och rödmarkerar för låga kilklossar.
* **Körbart Truckläge (`Y`) (`forklift.ts`, `Scene3D.tsx`):** Synkat motviktstruckens fysikaliska gaffelcentrum (`forkLoadOffset_m = 1,66 m`) exakt med 3D-gafflarna, rättat kajens slot-indexering så alla olastade pallar går att lyfta, gjort `groundAt` höjomedveten med vägg-/kantspärr (eliminerar vertikal `+1,25 m`-teleportering från gården), infört kontroll av `it.fixed` och uppdragens åtkomstregler (`access`), tagit bort spökpallyften vid avställning, lagt till upprätningsfunktion (`U` / knapp) vid framåttippning, stängt av OrbitControls/musdrag under truckkörning samt säkrat touchknapparna (`onPointerCancel`, `Broms` och återställning).
* **Tvådelat ekipage (Kajport A/B), lossningsförhandsvisning & optimerare (`App.tsx`, `OptimizerPanel.tsx`, `PhysicsPanels.tsx`, `limits.ts`):** Rättat `onAutoStops` så släplast aldrig skrivs över med dragbilens last, säkrat direktstart av Provkörning (`P`) från Släpfliken (stängda bakdörrar, kanonisk pallåterställning, dolda axelskyltar), kopplat `Provbromsa`, `Provsväng`, `Lossning`, sidopanelens statusprickar och `OptimizerPanel` till aktiv enhet, matat in kopplingsstödlast `S` i både optimeraren och 3D-golvets kapacitetszoner, eliminerat dubbelräkning av `S` i `CombinationPanel`, blockerat överlappande pallsläpp under lossningsförhandsvisning, märkt dolly/trippel separat i `LiveStrip`, kopplat 3D-klick på motparten till enhetsbyte samt vägt både bil och släp vid kontrollvägning.
* **Provkörning, fullsläp, körprov & förarassistenter (`driverControls.ts`, `trailer.ts`, `drivingTests.ts`, `missions.ts`, `Scene3D.tsx`):** Flyttat startlägena på Kaj och Bromsprov med fullsläp så 24/25,25 m-ekipage aldrig startar inuti betongkajen samt lagt till släphörn i hinderkollisionen; eliminerat dubbel applicering av släpets lastläge i HUD; lagt till progress-text och `ψ₂`-fällknivskontroll i Körprov #12 samt `ψ₂`-medföljning i backspeglar och *Sidoruta back*; låst följekameran till vald växel i back (inga 180°-kast); rättat växlingsknappen i texterna för Hallandsåsen (`Z` ned); förarmerat Hill-Hold i `Backprov +8 %`; gjort `B` (VEB+) överordnad farthållare; jämnat ut `autoBrakeBlending` utan bromshopp; säkrat pekskärmens rattreglage vid släpp i back och musrattens (`N`) canvasbegränsning samt högerklick-centrering; lagt till modal-/textfältsspärr för tangentbordslyssnare; och förenat dollyspärrens `15°`-gräns och stela backkinematik mellan `trailer.ts` och 3D-spårprognosen.
* **A4-utskrift, GPU-minne, kalibrering & polering (`app.css`, `PrintLoadSheet.tsx`, `CalibrationPanel.tsx`, `calibration.ts`, `VehiclePanel.tsx`, `InfoPanel.tsx`):** Fixat `@media print` på `#root`/`.game3d` så sida 2+ aldrig klipps bort vid utskrift/PDF, breddat SVG-ritningens chassizon så framaxeln `A1` alltid ritas ut för CMO123 och EAO533, eliminerat GPU-minnesläckor och delad instrumentpanelstextur på `companion`-fordon, dolt bakgavellyft på släp (och rullat fram bilen mjukt vid kajutfällning), stoppat tomma kalibreringsmätningar, bevarat fritt läge-last under första sessionen, tagit bort dubbla växelljud/vältningsljud och rättat fordonsbeteckningarna i infopanelen.

## 1.1.0 – 2026-11-30

**"Körkänsla, Släpfysik & Smarta Förarkontroller"** — ett genomgripande lyft för själva körningen av tung lastbil och släp: hastighetsadaptiv Volvo Dynamic Steering (VDS)-känsla med back-ratthållning, steglös musstyrning, fullt Web Gamepad / USB-ratt-stöd, farthållare med automatisk utförsfarthållare, 3-stegs VEB+-spak, kopplingskryp & Backstartshjälp (*Hill-Hold*), prediktiva 3D-spårlinjer på asfalten, pneumatisk dollyspärr vid backning av 24/25,25 m fullsläp, dubbla konvexa backspeglar med vidvinkel, sidorutebackvy samt fördjupad däck-, I-Shift-, turbo- och kopplingsfysik.

**Smarta, adaptiva förarkontroller & assistenter** (`src/physics/driverControls.ts`, `src/ui/three/Scene3D.tsx`, `src/ui/styles/app.css`)

* **Hastighetsadaptiv styrning med Volvo VDS-karaktär & Back-ratthållning (`K`):** Ger fullt `40°` hjulutslag upp till `~26 km/h` (kaj, gårdsmanövrering, 24 m-rondell) men begränsar mjukt till fysikaliskt optimal däckmättnadsvinkel (`~16°–25°`) i landsvägsfart så att tangentbordsstyrning aldrig vrider framhjulen 25° förbi greppgränsen (gör motstyrning i älgtest och slalom omedelbar!). I backväxel under `9 km/h` håller ratten mjukt kvar vald styrvinkel när tangenten släpps så föraren slipper "pump-knacka" under släpbackning.
* **Progressiva pedaler, Kopplingskryp (`Idle Creep` + `Auto-Hold`) & Backstartshjälp (`Hill-Hold`, 2,5 s):** Mjuk initial S-ramp på gas/broms för finmanövrering vid kaj (`Skift` eller `Mellanslag` ger omedelbar `100 %` panikbroms), äkta kopplingskryp (`~3,8 km/h`) som armeras efter första gasimpuls och låser igen med `Auto-Hold` efter `0,85 s` broms vid stillastående, samt automatisk `2,5 s` Backstartshjälp i motlut (`≥ 1,8 %`) tills drivmomentet bär ekipaget uppför.
* **Steglös Musstyrning (`Musratt [N]`) & Web Gamepad / USB-ratt & pedaler (`navigator.getGamepads()`):** Horisontell musrörelse med visuell gradbåge längst ned i bild (högerklick centrerar ratten till `0°`) samt plug-and-play-stöd för både handkontroller (Xbox/DualSense med dödzon och kurva $\gamma = 1{,}45$) och USB-rattar med pedaler (Logitech G29/G920/Thrustmaster med linjär styrrespons).
* **Farthållare & Utförsfarthållare (`I-Cruise [F]`, `+/−` ±5 km/h) samt 3-stegs VEB+-spak (`B` steg `0–3` / håll för max):** PI-reglerar gasen uppför och kopplar automatiskt in VEB+ steg `1 → 2 → 3` (och mjuk EBS-släpsträckning) vid överfart i nedförsbackar som *Hallandsåsen −8 %* utan att värma hjulbromsarna! Dessutom automatisk bromsblandning där lätt fotbroms först nyttjar VEB+.
* **Prediktiva 3D-spårlinjer på asfalten (`Spår [J]`) & Pneumatisk Dollyspärr (`[U]`):** Realtidsberäknade 3D-spårband (`14,4 m` framåt/bakåt, noll heap-allokeringar) som visar bilens framsvep och släpets/bakstammens kommande bana (skiftar från grönt till varningsrött vid hinder eller knäckrisk!), plus pneumatisk vändkransspärr (`< 15 km/h`) som låser bakre leden $\psi_2 \to 0^\circ$ på 24/25,25 m fullsläp under backning och kopplas ur automatiskt i högre fart.

**Fördjupad lastbils-, växellåds- & släpfysik** (`src/physics/drive.ts`, `src/physics/trailer.ts`)

* **Däckens relaxationslängd ($\sigma_\alpha = 0{,}55\text{ m}$) & mjuk C¹-lågfartsövergång (`1,0–2,4 m/s`):** Första ordningens stomrelaxation på fram-, bak-, dolly- och släpaxlar samt kontinuerlig Hermite-blandning mellan Ackermann-kinematik och 2-DOF slipvinkeldynamik (eliminerar ryck kring `5,4 km/h`).
* **Last- & lutningsadaptiv `I-Shift` med växelhopp (`Skip-Shift`), `R1`/`R2` backväxlar & Turboladdtryck (`turboBoost`):** Lätt lastade bilar startar i `D2`/`D3` och hoppar över 2 växlar åt gången när momentreserven räcker, medan tunga 60–64 t tåg i motlut startar i `D1` och drar varje växel. Två backväxlar (`R1` krypback `≤ 9 km/h` för kajprecision, `R2` högback `≤ 16,6 km/h` för gårdsbackning via `Q`/`Z`) samt organisk turboladdtrycksdynamik ($\tau_{\text{spool}} \approx 0{,}32\text{ s}$).
* **Dynamisk vertikal dragkrokslast (`hitchVertForce_N`) & kopplingsklonk (`couplingClunk`):** Centralaxelsläps stela dragstång överför nigningslast nedåt på dragbilens krok vid inbromsning (ökar boggilasten och avlastar framaxeln), medan fullsläps ledade dragstång ger `0 N`. Detekterar även dragstångens genomgång genom kopplingsglappet mellan drag och påskjutning.

**Sikt, speglar, kameror & Web Audio** (`src/ui/three/Scene3D.tsx`, `src/ui/three/textures.ts`, `src/ui/sound.ts`)

* **Dubbla live-backspeglar (`V`: Vänster + Höger spegel med automatisk konvex vidvinkel):** Visar nu både vänster och höger sida av ekipaget med mjuk FOV-breddning (`38° → 50°`) och utåtvinkling vid släpknäck/backning, samt smart varannan-bildrute-rendering på lägre grafiknivåer.
* **5 körkameror inkl. *Sidoruta back* (`window`) & blick-i-kurva:** Föraren kan luta ut huvudet genom vänster sidoruta rakt bakåt längs skåp och släp, hyttkameran vrider mjukt blicken in i kurvor och följekameran ramar in släpets bakkant vid backning.
* **Syntetiserat I-Shift-, turbo-, VEB+- och kopplingsljud + utökat 3D-instrumentkluster:** Tryckluftsklonk vid växling, laddtrycksvissling med avlastningspys, stegvis VEB+-ton och dovt VBG-kopplingsklonk i `sound.ts`, samt live visning av `R1`/`R2`, `CC`, `TURBO bar`, `VEB 1–3` och `DOL` på 3D-instrumentbrädan i hytten.

## 1.0.0 – 2026-11-30

**"Proffsutgåvan"** — ett stort lyft för både professionell lastplanering och interaktiv 3D-simulation i fyra samordnade pelare: **tvådelad ekipagelastning (dragbil + lastbart typsläp vid Kajport B) med flakmeter (`LDM`), EUR-pallplatser och utskrivbart grafiskt A4-lastblad (`Ctrl+P` / PDF)**, **rullande cylindriskt gods & klossnings-/vaggfysik enligt TSFS 2017:25 8 §**, **körbar 3D-motviktstruck & el-pallyft vid lastkajen (`Truckläge [Y]`)**, samt **12:e automatiska körprovet (*Släpbackning Kajport B*) och uppdrag 22–24**.

**Pelare 1 – Ekipagelastning Bil + Släp, Flakmeter (`LDM`) & Grafiskt A4-lastblad** (`src/trailerUnit.ts`, `src/cargo/ldm.ts`, `src/ui/components/PrintLoadSheet.tsx`, `src/state/store.ts`, `src/report.ts`, `src/ui/components/LiveStrip.tsx`, `src/ui/components/PhysicsPanels.tsx`, `src/ui/App.tsx`)

* **Lastbara typsläp vid Kajport B (`trailerUnit.ts`).** Alla fyra typsläp (`box12`, `box18`, `full32`, `full38`) representeras som fullständiga beräkningsprofiler (`VehicleProfile`, uttryckligen märkta `estimated` – *antagna typsläp, ej registrerade fordon*) som körs genom samma statik-, osäkerhets-, lastsäkrings- och regelmotor (inkl. bilaga 1:s släpvagnstabell ≥ 6,6 m) som dragbilen.
* **Live koppling mellan släp och dragbil (`analyzeEkipage`).** Centralaxelsläp beräknar faktisk vertikal stödlast `S` vid dragöglan `K` (`coupling: true`) och matar den live in i dragbilens axeltrycksanalys (och fångar även negativ lyftande stödlast `S < 0` vid baktung kärra). Fullsläp bär framdelen på sin 2-axliga dolly (`S = 0`) med kontroll mot 18 t boggi och 24 t trippelboggi. Hela fordonståget prövas live mot TrF 4 kap. 13 §, UNECE R55 (`D`/`Dc`/`V`) och lag (1972:435) 4 §, och släpets verkliga lastade massa/TP/tröghet (`loadedTrailerSpec`) följer med rakt in i 3D-provkörningen!
* **Enhetsväxlare & 3D-vy vid Kajport A + B.** Toppraden låter dig koppla släp i fritt läge, växla mellan **Dragbil (Kaj A)** och **Släp (Kaj B)** (där motparten står parkerad bredvid med genomskinliga skåpväggar och sina riktiga 3D-kollin) samt flytta kollin mellan dragbil och släp (fullt ångra/gör om i `store.ts`).
* **Flakmeter (`LDM`), EUR-pallplatser & volym (`src/cargo/ldm.ts`).** Beräknar golv-LDM (`golvyta / 2,40 m`, 1 EUR = `0,40 LDM`, staplat gods `w > 0` ökar inte golv-LDM), EUR-ekvivalenter, yta och volym i `LiveStrip`, beräkningsbeskedet och A4-lastbladet (rena planeringsmått, påverkar aldrig lagligheten).
* **Utskrivbart grafiskt A4-lastblad (`PrintLoadSheet.tsx`, `Ctrl+P` / knappen `A4-blad`).** Modal förhandsgranskning och ren `@media print`-layout med skalbara 2D SVG-ritningar ovanifrån (meterskala, varje kolli med vikt/stopp/cylinder/klossstatus, tyngdpunktskors `TP` och axeltryck) för både dragbil och tillkopplat släp, 95 %-osäkerhetsband, lossningsförlopp, TSFS 2017:25 / EN 12195-1 / 8 §-säkring, signaturfält och tydligt juridiskt förbehåll.

**Pelare 2 – Rullande cylindriskt gods & klossnings-/vaggfysik (TSFS 2017:25 8 §)** (`src/cargo/types.ts`, `src/cargo/scenario.ts`, `src/physics/rolling.ts`, `src/physics/securing.ts`, `src/physics/lashing.ts`, `src/physics/cargoDynamics.ts`, `src/ui/three/models.ts`, `src/ui/three/Scene3D.tsx`)

* **Fyra nya cylindriska godstyper:** `ROLL_ST` (stående pappersrulle Ø 1,2 m), `ROLL_LY` (liggande pappersrulle), `COIL` (stålcoil Ø 1,2 × 1,0 m, 2 400 kg) och `DRUM` (flänsad kabeltrumma).
* **Exakt klossnings- och vagggeometri (`src/physics/rolling.ts`).** Glidfriktion (även gummimatta `μ = 0,6`) hindrar inte cylindriskt gods från att rulla. Rulltröskeln räknas exakt ur klosshöjd $h$ och radie $R$ enligt $c_{\text{rull}} = \sqrt{2Rh - h^2}/(R - h)$ (`minWedgeHeight_mm(0,60 m, 0,80 g) = 132 mm`) eller stålvaggans vinkel $\tan\theta$ (`39° → 0,81 g`). Okänd klosshöjd (`wedgeHeight_mm === null`) ger `rollUnknown` / *"kan inte fastställas"* och kan aldrig ge godkänt i uppdrag.
* **3D-cylindrar, synliga klossar/stålvagga och äkta rullfysik.** `buildPallet` renderar 3D-pappersrullar, bandade stålcoils och kabeltrummor med synliga gula trä-/gummiklossar eller gul stålvagga. Under 3D-provkörningen rullar oklossade cylindrar med stel solid-cylindertröghet ($a = \frac{2}{3}(a_{\text{net}} - 0,01 g)$) och synlig hjulrotation (`rollAngleRad`), medan klossade (`≥ 140 mm` / `39°`) ligger helt stilla!

**Pelare 3 – Körbar 3D-motviktstruck & el-pallyft vid lastkajen (`Truckläge [Y]`)** (`src/physics/forklift.ts`, `src/ui/three/models.ts`, `src/ui/three/Scene3D.tsx`)

* **Ren TS-truckfysik (`src/physics/forklift.ts`).** Stöder både **Motviktstruck 3,0 t** (4 350 kg egenvikt, `0,05–2,55 m` lyftmast) och **El-pallyft 2,2 t** (680 kg, `0,05–0,22 m`), med bakhjulsstyrd Ackermann-kinematik, sänkt toppfart vid hög mast och verklig framåt-tippmomentbalans kring framaxeln ($M_{\text{tipp}}/M_{\text{mot}}$) där hård inbromsning med tung högt lyft last får bakhjulen att lätta och trucken att tippa framåt!
* **Kör, lyft & lasta i 3D (`Y`).** Ny södra betongramp ner från lastkajen till gårdsplanen gör att motviktstrucken kan köra mellan kajplanet, skåpets bakdörrar och CMO123:s öppningsbara vänstersida. Styr med `W/S` (kör), `A/D` (bakhjulsstyrning), `R/F` (gaffelhöjd), `Mellanslag` (lyft/ställ ned kolli med samma kollisions- och åtkomstregler som resten av appen), `Tab` (byt trucktyp), `C` (kamera) och touchreglage på iPad.

**Pelare 4 – 12:e körprovet (*Släpbackning Kajport B*) & Uppdrag 22–24** (`src/game/drivingTests.ts`, `src/game/missions.ts`)

* **Körprov #12: *Släpbackning Kajport B* (`trailer_dock`, Släpficka B3 på `z = −31 m`).** Helt kollisionsfri 16 m lång släpficka (verifierad mot alla 4 `YARD_BUILDINGS` och övriga 11 banor). Kopplar automatiskt släp om bilen är solo, lägger i backväxeln och kräver godkänd centrerad backning (`≤ 55 cm` sidofel, `≤ 7,5°` släpvinkel) utan fällkniv (`≤ 65°`), fällda koner eller påkörd stoppbalk. Kortast tid i sekunder sparas som personbästa.
* **Uppdrag 22 – *Stålcoilen från SSAB* (Svår):** `2 × 2 400 kg` stålcoils + `6 × 700 kg` stödpallar på gummimatta/XL-skåp med `0` spännband — kräver minst `140 mm` kloss eller `39°` stålvagga (8 §), `≥ 5 %` marginal och `≤ 20 mm` sidobalans.
* **Uppdrag 23 – *Fjärrtåget Göteborg–Luleå* (Svår):** Helt tvådelat BK4-ekipage — lasta både dragbilen (`12 × 900 kg` vid Kajport A) och 38 t 5-axligt BK4-fullsläp (`20 × 1 100 kg` vid Kajport B) utan dollyöverlast (`≤ 18 t`), med `≥ 5 %` marginal och `≤ 25 mm` sidobalans.
* **Uppdrag 24 – *Kundlossning med motviktstruck* (Medel):** `4 × 1 150 kg` stående pappersrullar (stopp 1 från CMO123:s vänstersida) + `6 × 800 kg` terminalpallar (stopp 2 bakifrån) utan överlast vid avgång eller efter stopp 1 — perfekt att spela med körbara `Truckläge [Y]`!

**Tester & verifiering:** 991 tester i 41 testfiler (+16 handräknade tester i `tests/v100-pro-edition.test.ts`), `npx tsc --noEmit` 0 fel, PWA + fristående HTML + Windows `.exe` byggda, och full live E2E-verifiering i webbläsaren (0 konsol-/sidfel).

## 0.39.0 – 2026-11-30

Stor helhetsgranskning, rättning av fysik-, regel-, 3D-, ljud- och HUD-buggar samt ett samlat lyft för tunga nedförsbackar och fordonståg: **11:e körprovet (*Hallandsåsen −8 % (200 m)*)**, **uppdrag 21 (*Hallandsåsen med 41 t ekipage*)**, interaktiv **Volvo-modulerad släpsträckbroms (`H` / `Sträck [H]`)**, **fordonstågets överlastavgift enligt lag (1972:435) 4 §**, **verifierad 24 000 kg-gräns för släpkärra** på CMO123 (profilrevision 4), **tabellkalibrering för CMO123:s luftfjädrade boggi**, samt helt kollisionsfri provbana och överlappningsfri HUD/backspegel.

**Nya v0.39.0-funktioner** (`src/game/drivingTests.ts`, `src/game/missions.ts`, `src/game/weighing.ts`, `src/physics/trailer.ts`, `src/calibration/calibration.ts`, `src/vehicles/profiles/CMO123.ts`, `src/ui/three/Scene3D.tsx`, `src/ui/components/PhysicsPanels.tsx`)

* **11:e automatiska körprovet: *Hallandsåsen −8 % (200 m)* (`downhill_fade`, `DOWNHILL_FADE_ZONE`).** Ny 200 m nedförsbackszon längs `z = −78 m` (`x = +65 → −135 m`, stoppficka till `−172 m`) som automatiskt sätter `−8 %` lutning. Håll `40–70 km/h` utan att överhetta färdbromsarna (`< 420 °C`) eller tömma lufttankarna (`≥ 5,5 bar`, ingen nödbroms) och stanna helt i målfickan; **lägsta uppmätta max-bromstemperatur (`°C`)** sparas som personbästa.
* **Uppdrag 21: *Hallandsåsen med 41 t ekipage* (Svår).** `6 × 1 000 kg` maskinmodul + `6 × 600 kg` kabeltrumma på CMO123 (BK1) med 18 t centralaxelkärra (`1 000 kg` stödlast vid `8,6 m`, ~41 t tågvikt), sågat trä på aluminium (`μ = 0,4`), EN 12642 kod L, högst `4` spännband, minst `4 %` axelmarginal och sidbalans `|y_G| ≤ 20 mm`. Öppnar provkörningen direkt i *Hallandsåsen −8 %* med `Släp 18 t`.
* **Interaktiv släpsträckbroms (`H`, `Sträck [H]`, `STRÄCK`-lampa & pekknapp).** Modulerar släpbromsen (Volvo Stretch Brake-princip, `0,38×`) så släpet behåller `> 92 %` av sitt sidogrepp samtidigt som dragstången sträcks och bromsknäckningstendensen (`hitchLatForce_N`) i utförskurvor minskas. Även aktiv RSP bromsar nu släpet via manöverledningen.
* **Överlastavgift för fordonståg enligt lag (1972:435) 4 § (`trainOverloadFee`).** Beräknar både bruttovikt på hela fordonståget och summan av respektive fordons egna 2–3 §-avgifter, och tar ut det högsta beloppet (4 § 2 st.) med visning direkt i `Regler → Fordonståg`.
* **CMO123 profilrevision 4 & boggikalibrering för tabellmodell.** Lagt till verifierad `maxCenterAxleTrailer_kg = 24 000 kg` ur Transportstyrelsens registerutdrag (prövas nu i `evaluateCombination`), rättat spårviddsproveniensen till `estimated`, lagt till tabellkalibrering (`groups.*.share.tableHigh.*`) för luftfjädrad lastberoende boggi, och visat CMO123:s boggikurva i `VehiclePanel`.
* **Komplett punkteringsval (`Punka HB` / `RR`).** Lagt till höger bakdäck (`RR`) bredvid `VF / HF / VB` i provkörningen.

**Omfattande granskning & åtgärdade buggar (fysik, regler, 3D-bana, rendering, ljud & HUD)**

* **Fysik & stabilitet:** Exakt 2×2-massmatris (Schur-komplement) för lateral dragkrokströghet (`hitchLatMass_kg`) mellan `drive.ts` och `trailer.ts` samt `dt ≥ 0`-skydd i `Scene3D.tsx`/`suspension.ts`/`trailer.ts` (eliminerar helt co-simuleringsoscillation när en lätt/olastad bil drar ett tyngre 18–38 t släp); tröghetsbaserad dragstångskraft (`fDrawbarLong_N`) inkl. bromsknäckningskomponent och korrekt `full_trailer`-rotation (`cos ψ₂`) i `trailer.ts` (dubbelt `* cosG` borttaget); rättad motvinds-korsprodukt och `rollPenalty22_g` i `wind.ts`; `dt ≤ 1e-6`-skydd, `mLong`-viktöverföring och `mUnsprung`-markreaktion i `drive.ts`; ingen dubbelrotation av `cogOffsetU/V` i `cargoDynamics.ts`; mättad väggkraft = `0` i `slosh.ts`; rättad ISO 8608-faktor `π` i `suspension.ts`; sammanräknad flerkolli-tippsurrning i `lashing.ts`; `extraLoads` genomgående i `capacity.ts`, `remedy.ts`, `unloading.ts`, `placement.ts`, `optimize.ts`, `stability.ts`, `road.ts`, `weighing.ts` och `missions.ts`; exponentiell uppåt-bracketing i `capacity.ts` (åtgärdar ~2 000 kg underskattning för konkav boggikurva på CMO123); undantag för `__`-punktlaster mot framstamsförskjutning i `analysis.ts`; IBC-vätskesynk i `bulk.ts` & `App.tsx`; `diagonalsurrning` + spärrbalk i `report.ts`.
* **Regler & fordonståg:** Hoppar över `tech.group.*` vid `< 2` aktiva axlar och skyddar `gross.nominal > 0` i `evaluate.ts`; förhindrar dubbelräkning av stödlast `S` i `allAxles` och parsorterar släpaxlar i `combination.ts`; `overloadFee` skyddad mot obestämda/enkelaxlade gränser; striktare delavlastnings- och körprovskontroller (borttagen rullnings-exploit i broms-/Split-μ-prov, korrekt `rearHeadingRad` i `reverse_dock`).
* **3D-gård, rendering & ljud:** Exporterad `YARD_BUILDINGS` omlokaliserad helt fri från samtliga 11 provbanor och 25,25 m-ekipage (inkl. åtgärdad krock i *24 m Rondell* och *Backprov +8 %*), flyttad container/pallstapel/södra staket och vidgad rondellinfart i `models.ts`; infälld bakgavellyft placerad innanför bakändan; avstängd `aoPass.autoDetectTransparency` och bevarad N8AO-singelgeometri i `PostProcessingPipeline.ts`; rättat nigningstecken i `SceneController.ts`; återanvänd `PMREMGenerator` i `LightingRig.ts`; LRU-begränsad textursprite-cache, `webglcontextlost`-hantering, `full_trailer` 2-leds bakhjulspositioner och bortkopplad `showLashing3d` från fysisk lastlåsning i `Scene3D.tsx`; `AudioContext.suspend()` vid tyst/dold flik och cachat brus i `sound.ts`.
* **HUD & gränssnitt:** Smal enrads-topprad under provkörning (`LiveStrip`/`MissionHud` dolda), staplad `.track-stack` (noll överlappning mellan banväljare och målbanner), live-backspegel flyttad till nedre vänstra hörnet, `.drive-hud`/`.skip-tip` rensad vid vågrapport, tvåkolumns-formulär i `Gods`-fliken utan överlappande etiketter, horisontell skroll på breda fysiktabeller, rättat tecken i `brakeCompat`, uppdaterad `InfoPanel` och `ControlsHelp` (`T`, `H`), samt korrekt fokus i underkänd `ResultDialog`.

**Tester:** 975 (+19, 40 testfiler, inkl. automatiskt kollisionstest mellan samtliga byggnader och alla 11 provbanor samt stabilitetstest för 2×2-dragkrokskoppling).

## Ej versionerat – underhåll 2026-11-30

* **GitHub Pages aktiverat.** Pages-workflowen hade fallerat på de senaste commitarna i `actions/configure-pages` eftersom Pages inte
  var påslaget i repot. Aktiverat med källa *GitHub Actions*; PWA:n är nu live på
  <https://johanjohansson790-droid.github.io/swedish-truck-load-simulator/>. Ingen kodändring.
* **Röktest i webbläsare** (headless Chrome, mjukvaru-WebGL) av `dist/`, `dist-single/lastsimulator.html` och livesidan:
  startmeny → uppdrag 1 → provkörning → Punkteringsprov 70 km/h → punktering VF → Esc, utan konsolfel, nätverksfel
  eller lyssnarläckor.

## 0.38.0 – 2026-11-30

Tre samordnade lyft för fysik, 3D-inlevelse och provbana: **realtidsfysik för däckpunktering (enkelhjul fram vs. dubbelmontage bak)** i 4-DOF-motorn med spindelbultsavböjning, panikbromsförstärkning, ljud, 3D-hjulskollaps och Dynamikflikens jämförelsetabell, ett **poolat 1-draw-call 3D-partikelsystem** (däckrök, punkteringsrök, het bromsrök `> 240 °C` på dragbil/släp och last-/kallvädersberoende avgasplym) + en **animerad 3D-motviktstruck med blinkande varningsljus** på logistikterminalen, samt det tionde automatiska körprovet (**Punkteringsprov 70 km/h**) och tjugonde uppdraget (*Punktering på E4*).

**Realtidsfysik för däckpunktering & analyspanel** (`src/physics/tyres.ts`, `src/physics/drive.ts`, `src/ui/sound.ts`, `src/ui/three/textures.ts`, `src/ui/components/PhysicsPanels.tsx`, `src/ui/three/Scene3D.tsx`, `src/ui/App.tsx`)

* **Enkelhjul fram (`FL`/`FR`) vs. dubbelmontage bak (`RL`/`RR`) (`BLOWOUT_MODEL`, `computeBlowoutEffects`).**
  Uppskattad punkteringsmodell (UMTRI/NHTSA *heavy-truck blowout*, helt separerad från laglighetskontrollen):
  * Rullmotståndsspik `Δc_rr = 0,2335` på enkelhjul (`c_rr = 0,24`) mot `0,0785` på tvillingpar (`c_rr = 0,085`),
    asymmetriskt girmoment `M_z = ±ΔF_x · T/2`, kollapsad sidostyvhet (`0,61×` fram / `0,84×` bak) och sidogrepp
    (`0,64×` / `0,87×`), hjulsänkning (`130 mm` / `35 mm`), ihållande krängningsmoment samt framaxelns spindelbultsmoment
    (`r_scrub = 75 mm`, rattdrag + styrspindelavböjning `δ_pull` i 4-DOF innan föraren styr emot).
  * **Dynamisk panikbromsfälla i `stepDrive`:** punkteringskrafterna räknas på faktisk dynamisk hjullast i varje 5 ms-steg
    – hård bromsning flyttar last framåt och förstärker sidodraget `|M_z|` kraftigt, medan kontrollerad motstyrning håller
    kursen rak.
* **Analytisk punkteringstabell i Dynamikfliken (`analyzeBlowout`, `PhysicsPanels.tsx`).** Jämför framaxel A1 mot
  drivaxel A2 (`ΔF_x`, sidodrag `kNm`, motstyrning och hjulsänkning). Returnerar `null` (*"Kan inte fastställas"*) om
  spårvidder eller laster saknas.
* **Live-kontroller, 3D-hjulskollaps, ljud & instrumentering.** Ny grupp **Däck OK / Punka VF / Punka HF / Punka VB** i
  provkörningens topprad, `sfx.blowout()` (8,5 bar smäll + gummidunk), nedsjunket vobblande 3D-hjul, röd **`PUNK`**-lampa
  och röd varningsram i hyttens live 3D-instrumentkluster, rött streckat hjul i 6-hjuls-SVG:n samt `PUNKA`-lampa och
  sidodragsvarning i kNm i HUD:en.

**Fysikdrivet 3D-partikelsystem & levande logistikterminal** (`src/ui/three/models.ts`, `src/ui/three/Scene3D.tsx`)

* **Poolat rök- och avgaspartikelsystem (180 partiklar, 1 draw call, noll frame-allokeringar).** Genererar vitgrå
  **däckrök** vid sladd/hjulspinn/ABS, mörkgrå **gummirök** från punkterat hjul, blågrå **bromsrök** från glödande
  bromsskivor (`≥ 240 °C`) på både dragbil och släp, samt **avgasplym** som förtätas under hög motormomentlast och i
  kallt väder (snö/is).
* **Animerad 3D-motviktstruck (`YardForklift`).** Patrullerar en elliptisk terminalslinga kring `(28, −18)` (helt fri från
  kaj, backficka B2 och samtliga 10 provbanor) med gaffelstativ, lastad EUR-pall, rullande hjul och blinkande orange
  varningsljus. Bevarar 0 % GPU-belastning i viloläge vid kajen.

**10:e automatiska körprovet & uppdrag 20** (`src/game/drivingTests.ts`, `src/game/missions.ts`, `src/ui/three/models.ts`)

* **10:e körprovet: *Punkteringsprov 70 km/h* (`blowout_test`, `BLOWOUT_ZONE`).** Ny 80 m konkorridor längs `z = +96 m`
  (norra staket/granskog flyttade till `z = +106 / +111 m`) med röd startport (`PUNKA FR!`), gul målport (`MÅL 80m`) och
  12 koner. Höger framdäck (`FR`) smäller automatiskt vid 0 m-linjen i 70 km/h; kräver bestämd vänster motstyrning och
  korridorhållning (`±2,35 m`, 0 fällda koner) till mål eller kontrollerat stopp (`≥ 25 m`). Högsta godkända ingångsfart i
  `km/h` sparas som personbästa.
* **Uppdrag 20: *Punktering på E4* (Svår).** `6 × 1 050 kg` maskinblock + `6 × 450 kg` reservdel, sågat trä på aluminium
  (`μ = 0,4`), EN 12642 kod L, `STF 500 daN`, högst `4` spännband, `≥ 12 %` axelmarginal (lätta pallar främst för att
  avlasta framaxeln A1 inför framdäckspunktering) och knivskarp sidbalans `|y_G| ≤ 15 mm`. Öppnar provkörningen direkt i
  *Punkteringsprov 70 km/h*.

**Tester:** 956 (+14, 39 testfiler).

## 0.37.0 – 2026-11-30

Tre stora fysiska, 3D- och spelmässiga lyft: **svenskt 25,25 m / ~64 t BK4 5-axligt fullsläp (`full38`, 2-axlig dolly + 3-axlig trippelboggi)** med **live lastfördelning på släp (`Mitt / Fram / Bak / Hög TP`)**, exakt balkjämvikt per axelgrupp och **synliga 3D-pallar inuti släpskåpet** (med X-ray på tangent `X`), **animerad underhängd bakgavellyft (Zepro-stil, tangent `T`)** + en kraftigt uppgraderad **svensk logistikterminal i 3D** (vädertätning & skyddspollare vid kajen, `30 km/h` + `BK4 · MAX 64T`-skyltning, blå 40-fotscontainer, EUR-pallstaplar, industristaket och nordisk granskog längs horisonten), samt ett nionde automatiskt körprov (**Backprov +8 % (80 m)**) och ett nittonde uppdrag (*BK4 64 t fjärrtåg*).

**5-axligt 25,25 m BK4-fullsläp (`full38`) & live släplastfördelning** (`src/physics/trailer.ts`, `src/ui/three/models.ts`, `src/ui/three/Scene3D.tsx`, `src/ui/App.tsx`)

* **38 t 5-axligt BK4-vändskivesläp (`TRAILER_PRESETS.full38`, antaget typsläp — ej registrerad profil).** 2-axlig styrbar
  främre dolly (`L_d = 3,15 m`) + 3-axlig bakre trippelboggi (`rearBogieAxles = 3`, `1,32 m` inbördes avstånd → `2,64 m`
  spännvidd, BK1/BK4-gräns `24 t`), `L_w = 8,35 m`, 13,6 m skåp och `0 kg` stödlast (~25,25 m och ~63,6 t BK4-tågvikt
  bakom CMO123). Ger `2,32 m` inskärning i `R = 16 m` (`+0,51 m` djupare än 24 m `full32`), trippelboggi-skrubb
  `(2/3)·m_bak·s_boggi`, 5-axels bromstermik och anpassad 25,25 m-kamera + trippelboggi-SVG i släp-HUD:en. Ingår även i
  Dynamikflikens släpdynamik- och UNECE R13-tabeller.
* **Live släplastfördelning & exakt balkjämvikt (`applyTrailerLoadPreset`, `computeTrailerAxleLoads`).** Fyra lägen
  (**Mitt / Fram / Bak / Hög TP**) i provkörningens topprad förskjuter nyttolastens tyngdpunkt (`±18 %` av skåplängden)
  eller höjer tyngdpunkten (`+0,48 m`, lägre `f_φ` och nära fördubblad krängningsvinkel), uppdaterar `I_zz` via Steiners
  sats och varnar i HUD:en vid överlastad dollyboggi (`> 18 t`, höjer led-1-RWA), överlastad trippel-/bakboggi
  (`> 24 / 18 t`), för hög stödlast (`> 1 500 kg`) eller **negativ lyftande stödlast** (`< 0 kg`, ökad RWA på kärra).
* **Synliga 3D-pallar inne i släpet & X-ray på släpskåp (`setTrailerCargoVisual`, `setTrailerXray`).** Släpskåpet
  innehåller 3D-EUR-pallar som flyttas framåt/bakåt eller staplas högt direkt när lastläget byts och syns genom
  släpväggarna med genomsiktstangenten `X`.

**Animerad underhängd bakgavellyft & uppgraderad svensk terminalmiljö** (`src/ui/three/models.ts`, `src/ui/three/Scene3D.tsx`)

* **Underhängd parallellogram-bakgavellyft (`TailLiftRig`, `setTailLift`).** Glidram under chassit, dubbla
  hydraulcylindrar och tvådelad fällbar aluminiumplattform med varningsflaggor i 3 sekventiella lägen vid kajen
  (`Inne → Kaj → Mark`, tangent `T` eller knappen *Lyft* i kameraraden). Fälls automatiskt in vid avfärd och provkörning.
* **Svensk logistikterminal runt kaj och provbana (`buildDock`, `buildYard`).** Gummitätning med gula inriktningsränder
  och gula skyddspollare vid kajporten, hastighets- och bärighetsskylt (`30` + `BK4 · MAX 64T`), blå 40-fotscontainer,
  EUR-pallstaplar, industristaket längs södra och norra gårdsgränsen samt nordiska granar längs horisontlinjen (flyttade
  helt fria från samtliga 9 provbanor).

**9:e automatiska körprovet & uppdrag 19** (`src/game/drivingTests.ts`, `src/game/missions.ts`, `src/ui/three/models.ts`)

* **9:e körprovet: *Backprov +8 % (80 m)* (`hill_climb`, `HILL_CLIMB_ZONE`).** Ny 80 m backprovssträcka längs `z = −60 m`
  med `+8 % START` / `MÅL 80m`-markeringar, 6 fällbara koner och automatisk `+8 %` väglutning (ny `+8 %`-knapp i
  toppraden). Mäter tid (`s`) och toppfart från stillastående, underkänner bakåtrullning (`v < −0,35 m/s`) eller sänkt
  lutning (`< +6 %`), och sparar snabbaste klättringstid som personbästa.
* **Uppdrag 19: *BK4 64 t fjärrtåg* (Svår).** `6 × 1 100 kg` stålrullar + `9 × 600 kg` emballage (`12 000 kg` nyttolast)
  på bärighetsklass **BK4** med 38 t 5-axligt 25,25 m fullsläp (~63,6 t tågvikt): kräver `≥ 5 %` axelmarginal (varken
  tunga rullar längst fram eller längst bak klarar 5 % – de måste centreras på rad 2–3) och `|y_G| ≤ 20 mm`, och öppnar
  provkörningen direkt med 38 t BK4-fullsläpet i *Backprov +8 %*.

**Tester:** 942 (+9, 38 testfiler).

## 0.36.0 – 2026-11-30

Fyra stora fysiska och 3D-/PBR-lyft: **svenskt 24 m 4-axligt vändskivesläp / fullsläp med styrbar dolly (`full32`, ~56 t tågvikt)** med äkta 2-leds fysik och 2-leds 3D-rigg, **varvtalsberoende motorvridmomentskurva (`engineTorqueAtRpm`)** härledd direkt ur registrerad märkeffekt, en stor **3D-/PBR-uppgradering av hytt, skåp och nordisk väderatmosfär** (live 3D-digitalinstrumentkluster i hyttvy, animerade vindrutetorkare, rostfri takljusbåge med 4 HDR-LED-extraljus, klass V/VI trottoarspegel, vakuumisolerad LNG-kryotank på LNG-fordon, infällda EN 12640-golvöglor och väderkopplad himmel/dimma i `LightingRig`), samt ett åttonde automatiskt körprov (**24 m Rondell & Svepprov**) och ett artonde uppdrag (*24 m-ekipaget med fullsläp*).

**2-leds 24 m vändskivesläp / fullsläp (`full32`)** (`src/physics/trailer.ts`, `src/ui/three/models.ts`, `src/ui/three/Scene3D.tsx`, `src/ui/App.tsx`)

* **32 t 4-axligt svenskt fullsläp (`TRAILER_PRESETS.full32`, antaget typsläp — ej registrerad profil).** 2-axlig styrbar
  främre dolly (`L_d = 3,15 m` dragkrok → vändkrans) + 2-axlig bakboggi (`L_w = 7,45 m` vändkrans → bakboggi) på
  385-supersingelhjul, 12,2 m skåp och `0 kg` vertikal stödlast på dragkroken (~24 m och ~56 t tågvikt bakom CMO123).
* **Exakt 2-leds geometrisk inskärning (`fullTrailerOffTracking`) & kaskad-RWA (`analyzeTrailerCombination`).**
  Beräknar `R_D = √(R² + d_oh² − L_d²)`, `R_T = √(R_D² − L_w²)` och `ΔR = R − R_T` (`1,81 m` vid `R = 16 m`, över tre
  gånger 12 t-kärrans inskärning) samt kaskadkopplad 2-leds bakåtförstärkning (RWA). Ingår nu i både släpdynamik- och
  UNECE R13-bromskompatibilitetstabellen i Dynamikfliken.
* **2-leds realtidsfysik & 3D-rigg (`stepTrailer`, `buildTrailer`, `Scene3D.tsx`).** Integrerar både dollyns ledvinkel
  `ψ₁` och vändkransens ledvinkel `ψ₂` med Fiala/tanh-sidokrafter per boggi, 2-leds backningskinematik med `70°`-stopp på
  båda lederna, 4 fjädrande axlar med `TruckWheelRig`-däckbuktning, oberoende glödande bromsskivor, anpassad 24 m-kamera,
  valknapp **Fullsläp 32 t** i provkörningen och 2-leds `ψ₁/ψ₂`-SVG i HUD:en.

**Varvtalsberoende motorvridmomentskurva (`engineTorqueAtRpm`)** (`src/physics/drive.ts`, `src/ui/three/Scene3D.tsx`)

* **Härledd strikt ur registrerad `power_kW` (inga påhittade motordata).** Konstant maxvridmoment
  `T_max = P_rated / ω(1 400 rpm)` i det gröna bandet `950–1 400 rpm` (`2 353 Nm` för CMO123:s `345 kW`),
  laddtrycksuppbyggnad `600–950 rpm` (`58 % → 100 %`), konstant märkeffekt `1 400–1 850 rpm` och mjuk regulatoravtrappning
  över `1 850 rpm`.
* **Märkbar växling med tungt 56 t-ekipage.** `stepDrive` driver hjulen via `T(rpm) · utväxling · η / R_hjul` (med
  slirkoppling vid `1 050 rpm` under `2,2 m/s` för backstart) och redovisar `engineTorque_Nm` samt `enginePower_kW` live i
  HUD:en (grön RPM-stapel i `950–1 450 rpm` + `Nm`-avläsning) och i 3D-instrumentklustret.

**3D-/PBR-lyft: live 3D-instrumentkluster, vindrutetorkare, hytt-/skåpdetaljer & väderatmosfär** (`src/rendering/LightingRig.ts`, `src/ui/three/textures.ts`, `src/ui/three/models.ts`, `src/ui/three/Scene3D.tsx`)

* **Live 3D-digitalinstrumentkluster (`createDashboardDisplay`).** 512×160 `CanvasTexture` monterad i 1:a-persons
  hyttinteriör (`cabInterior`), uppdaterad i ~12 Hz utan React-state med hastighetsbåge, varvtalsbåge (grönt
  vridmomentsband + blått VEB+-band), växel, `Nm`, bromstemp, lufttryck och aktiva varningslampor.
* **Animerade vindrutetorkare & utökade PBR-detaljer.** Två 3D-torkararmar som sveper automatiskt i regn och snöfall och
  parkerar i torrt/is; rostfri takljusbåge med 4 HDR-LED-extraljus, klass V/VI trottoarspegel, dubbelarmade sidospeglar
  med spegelglas, dörrhandtag, dimljus, luftintagssnorkel, **rostfri vakuumisolerad LNG-kryotank** med blå LNG-dekal på
  fordon med verifierad LNG-motor (CMO123), samt infällda EN 12640-golvöglor, sparklister i aluminium och LED-taklampor
  inne i skåpet. Fixade även så att gummispår (`placeSkid`) nu ligger exakt i respektive hjulspår.
* **Väderkopplad nordisk atmosfär (`LightingRig.setWeather`).** Modulerar `Sky` (`turbidity`, `rayleigh`, `mie`), solljus,
  PMREM-miljökarta och `scene.fog` för `'clear' | 'rain' | 'snow' | 'ice'` utan att bryta dygnstid (`day/evening/night`).

**8:e automatiska körprovet & uppdrag 18** (`src/game/drivingTests.ts`, `src/game/missions.ts`, `src/ui/three/models.ts`)

* **8:e körprovet: *24 m Rondell & Svepprov* (`swept_turn`, `SWEPT_TURN_ZONE`).** Ny 3D-rondell vid `(-64, +68)` med
  upphöjd mittö, blå svenska rondellskyltar, `"24m"`-markering och 32 fällbara inner-/ytterkoner (`R_inre = 11,5 m`,
  `R_yttre = 19,5 m`). Godkänner `270°`-varv utan fällda koner och sparar kortast varvtid (`s`) som personbästa.
* **Uppdrag 18: *24 m-ekipaget med fullsläp* (Svår).** `6 × 1 150 kg` pappersrullar + `6 × 600 kg` förpackningar blandat
  med 32 t 4-axligt fullsläp (`0 kg` stödlast, ~56 t tågvikt): kräver `≥ 8 %` axelmarginal och `|y_G| ≤ 20 mm` i sidled,
  och öppnar provkörningen direkt med 32 t fullsläp i *24 m Rondell & Svepprov*.

**Tester:** 933 (+13, 37 testfiler).

## 0.35.0 – 2026-11-30

Fyra stora fysiska och 3D-drivna utbyggnader: dynamisk **vattenplaning (NASA TN D-2056 / Horne)** med lastberoende kontakttryck och 1-nods däcktermik, **2-DOF vertikal fjädring & ISO 8608 vägprofiler** (klass A/B/C + Eisenmann/OECD DIVINE dynamiskt vägslitage), **2-lednings tryckluftsbroms för släp (DUOMATIC)** med UNECE R13 bilaga 10 bromskompatibilitet, släpbromsfading och kopplingskraft, samt full **diagonalsurrning / direktsurrning (EN 12195-1)** ända ut i 3D-scenen, ett sjunde automatiskt körprov (**Vattenplaning 6 mm**) och ett sjuttonde uppdrag (*Skyfall på motorvägen*).

**Vattenplaning (NASA TN D-2056) & 1-nods däcktermik** (`src/physics/tyres.ts`, `src/physics/drive.ts`, `src/ui/components/PhysicsPanels.tsx`)

* **Lastberoende vattenplaningshastighet (`computeHydroplaningSpeed`, `hydroplaningGripFactor`, `analyzeHydroplaning`).**
  Beräknar kritisk vattenplaningshastighet `v_p = 6,34·√(p_kPa)·k_tread(d, h_w)` `[km/h]` ur varje axels faktiska
  medelkontakttryck, mönsterdjup (`12 / 10 / 2 mm`) och vattendjup (`h_w`). Lätt belastade axlar eller slitna däck
  (`2 mm`) tappar våtgreppet långt tidigare än tungt belastade axlar, och när vattenkilen tar över kollapsar både
  våtfriktionen (ned mot `0,14×`) och det pneumatiska eftersprånget (`trailScale = gripScale²`), så rattmotståndet
  försvinner. Returnerar `null` ("kan inte fastställas") om kontakttryck saknas eller axeln är lyft.
* **1-nods däcktermik (`stepTyreTemperature`).** Integrerar rullmotståndshysteres, glidningsvärme samt luft- och
  vattenkylning (jämvikt `~62 °C` i torr landsvägsfart, snabb nedkylning i 6 mm vatten; optimalt grepp `40–85 °C`).
* **Dynamikfliken:** ny tabell visar kontakttryck och vattenplaningshastighet `v_p` per axel vid `6 mm` vatten för
  `12 mm` nya respektive `2 mm` slitna däck.

**2-DOF vertikal fjädring, ISO 8608 vägprofiler & dynamiskt vägslitage** (`src/physics/suspension.ts`, `src/physics/drive.ts`, `src/ui/three/Scene3D.tsx`)

* **Deterministiska ISO 8608-vägprofiler (`isoRoadElevation`, `bumpElevationAt`).** 7-moders spatial vägprofil för
  ISO 8608 klass A (`16·10⁻⁶ m³`), B (`64·10⁻⁶ m³`) och C (`256·10⁻⁶ m³`) kombinerad med kontinuerliga
  halvsine-vägbulor.
* **Kvartsbilsanalys & Eisenmann/OECD DIVINE vägslitage (`analyzeSuspension`, `eisenmannWearFactor`).** Beräknar
  karossfrekvens `f_s`, hjulstudsfrekvens `f_u`, Dynamic Load Coefficient (`DLC = σ_Fz / F_z0`) och dynamisk
  vägslitagefaktor `D_dyn = 1 + 6·DLC² + 3·DLC⁴` per axel och visas som egen sektion i Dynamikfliken.
* **Realtidslösare för 3 axlar i 5 ms-loopen (`stepSuspension`).** Driver vertikal axel- och chassirörelse,
  4-punkts hyttfjädring, nignings-/krängningsimpulser vid vägbulor samt hjulstudsens greppreduktion (`frontGripScale`,
  `rearGripScale`) i 4-DOF-modellen. Vägklass `Väg A / B / C` kan växlas live i provkörningen.

**2-lednings släpbroms (DUOMATIC), bromskompatibilitet & släpets bromsfading** (`src/physics/pneumatics.ts`, `src/physics/trailer.ts`, `src/rendering/materials/MaterialLibrary.ts`, `src/ui/three/models.ts`)

* **DUOMATIC 2-lednings pneumatik (`stepTrailerPneumatics`).** Modellerar röd matarledning (släpets förrådstank
  `10,5 bar`, automatisk katastrof-/nödbroms om matartrycket faller under `4,5 bar`) och gul manöverledning med
  valbart **Släp EBS** (`τ = 0,22 s`) eller **fördröjd ventil** (`τ = 0,48 s` + `0,16 s` löptid) i provkörningen.
* **UNECE R13 bilaga 10 bromskompatibilitet & kopplingskraft (`analyzeBrakeCompatibility`, `couplingCompressive_kN`).**
  Analyserar retardationsbalansen mellan dragbil och släp (12 t / 18 t) vid `6,5 bar` styrtryck och räknar ut om
  släpet skjuter på dragbilen (`+kN`, knäckningsrisk) eller drar sträckt (`−kN`). Visas live i HUD och i Dynamikfliken.
* **Släpets bromstemperatur, 3D-glöd, däckbuktning & animerade DUOMATIC-slangar.** `stepTrailer` integrerar egen
  bromstemperatur, termisk fading (`> 320 °C`) och släpvattenplaning. I 3D har släpet nu 3-nivåers `TruckWheelRig`
  med lastberoende däckbuktning, oberoende termiskt glödande bromsskivor (`trailerBrakeDisc`, `toneMapped: false`)
  samt animerade röda och gula DUOMATIC-slangar mellan bil och dragstång.

**Direktsurrning (EN 12195-1), 6 mm vattenbassäng, 7:e körprovet & uppdrag 17** (`src/physics/lashing.ts`, `src/physics/cargoDynamics.ts`, `src/game/drivingTests.ts`, `src/game/missions.ts`, `src/ui/components/PhysicsPanels.tsx`, `src/ui/three/Scene3D.tsx`)

* **Diagonalsurrning / direktsurrning i hela kedjan (`directGeometry`, `directSets`, `directSecuredIds`).** Valbart
  kryssbandsläge (4 symmetriska diagonalband per kryss) i `lashingPlan` och Säkringsfliken: fungerar även på
  friktionsfri yta (`μ = 0`), takar effektiv kraft mot svagare golvöglor (`directCappedByAnchor`), låser godset i
  realtidens `cargoDynamics` och ritas som smaragdgröna diagonalband i 3D.
* **7:e automatiskt körprov: *Vattenplaning 6 mm* (`hydroplane`, `WATER_POOL_ZONE`).** 76 m lång 6 mm vattenbassäng
  (`waterPool`, `transmission: 0`) vid `z = +15,5 m` med hjulstänk från alla aktiva hjul, `Däck 10/2 mm`-väljare,
  automatisk bedömning (`≤ 1,35 m` spåravvikelse, `≤ 14°` girning) och sparat personbästa i `km/h`.
* **Uppdrag 17: *Skyfall på motorvägen* (Svår).** `6 × 1 050 kg` industrikomponenter + `3 × 400 kg` kretspallar på
  hala plastpallar över räfflat aluminium (`μ = 0,15`, kod L, diagonalsurrning `LC 2 000 daN`): kräver `≥ 8 %`
  axelmarginal, `|y_G| ≤ 25 mm` och högst `12` band (3 täta diagonalkryss mot > 20 band med överfallssurrning), och
  öppnar provkörningen direkt på *Vattenplaning 6 mm*.

**Tester:** 920 (+12, 36 testfiler).

## 0.34.0 – 2026-11-30

Nästa nivå på både tung fordonsfysik och mekanisk 3D-/PBR-grafik: radialfjädring, kontaktyta och pneumatiskt eftersprång (styrkänsla i ratten) för tunga lastbilsdäck, asymmetrisk däckfriktion vänster/höger (**Split-μ** med EBS GMA-bromsstabilisering och mekanisk differentialspärr **Diffspärr** `G`), ISO 8608 mikro-vägprofil, 3D-däckbuktning vid lastning och kurvkörning, glödande ventilerade bromsskivor vid bromsfading, axelbalkar/luftbälgar/roterande kardanaxel under chassit, UNECE R48-blinkers, ett sjätte automatiskt körprov (**Isbroms Split-μ**) samt ett sextonde uppdrag (*Isfläcken vid utfarten*).

**Däckens radialfjädring, Split-μ & mekanisk differentialspärr** (`src/physics/tyres.ts`, `src/physics/drive.ts`, `src/ui/components/PhysicsPanels.tsx`)

* **Radialfjädring, kordalängd för kontaktyta & styrkänsla (`computeTyreDeflection`, `computeSteeringFeelTorque`).**
  Beräknar vertikal däcknedfjädring `δ_z = F_z / k_t` (`980 kN/m` enkelhjul 385/55 R22,5, `1 720 kN/m` tvillingpar
  2 × 315/70 R22,5), kordalängd `L_c = 2·√(2·R·δ_z − δ_z²)`, kontakttryck `[kPa]` samt självcentrerande styrmoment i
  ratten `[Nm]` ur det pneumatiska eftersprånget `t_p(α)` som avtar när framhjulen börjar ploga på halka.
* **Split-μ (asymmetrisk friktion `muLeft`/`muRight`), EBS GMA & mekanisk diffspärr (`diffLock`, tangent `G`).**
  * Vid hård inbromsning med höger hjulspår på blankis (`μ = 0,1`) och vänster på bar asfalt (`μ = 0,8`) skapas det
    verkliga bromsgirmomentet `M_z = ½·(F_broms,V − F_broms,H)·T` som drar nosen mot högfriktionssidan; med `ESC PÅ`
    dämpar EBS GMA + ESC girningen, medan `ESC AV` ger full obalans som föraren måste parera med ratten.
  * Vid start på Split-μ ger en öppen differential högst `2·min(F_V, F_H)` (det spinnande hjulet på isen begränsar
    drivkraften), ASR-bromsdiffen överför delmoment, och **mekanisk diffspärr (`G`)** låser axelhalvorna för full
    `F_V + F_H`-dragkraft upp till `30 km/h` (där den automatiskt kopplas ur för att skydda bakaxeln).
* **Ny sektion i Dynamikfliken (`analyzeSplitMu`).** Visar radialfjädring `δ_z [mm]`, kontaktyta `L_c [mm]` och
  kontakttryck per axel samt Split-μ bromsgirmoment `[kNm]` och backstartförmåga (öppen diff vs ASR vs diffspärr;
  `"kan inte fastställas"` om spårvidd saknas).

**3D-däckbuktning, glödande bromsskivor, chassimekanik, Isbroms Split-μ & uppdrag 16** (`src/rendering/materials/MaterialLibrary.ts`, `src/ui/three/models.ts`, `src/ui/three/Scene3D.tsx`, `src/game/drivingTests.ts`, `src/game/missions.ts`)

* **3D-däckbuktning & mekaniskt underrede (`buildTruck`, `buildTrailer`).** Varje hjul har nu en 3-nivåers upphängning
  (`pivot → squish → spinner`) som komprimerar däcket mot asfalten och buktar däcksidan i realtid efter faktisk
  hjullast (både vid kajlastning och i 4-DOF-kurvor), ventilerade gjutjärnsbromsskivor med fasta bromsok, solida
  axelbalkar, diffklump, roterande kardanaxel med knutkors, parabelbladfjädrar fram, dubbla gummiluftbälgar bak,
  bromsklockor och 1,5 Hz UNECE R48-blinkers/varningsblinkers.
* **Termisk HDR-glöd på överhettade bromsskivor (`setBrakeDiscTemperature`).** Över `330 °C` glöder bromsskivorna från
  körsbärsrött till orangerött (`toneMapped: false`), så kraftig bromsfading ger mjuk selektiv HDR-bloom inne i fälgen.
* **6:e automatiskt körprov: *Isbroms Split-μ* (`split_mu`).** Spegelblank PBR-isbana (`iceSheet`, `transmission: 0`)
  längs höger hjulspår vid `z = +36 m`: mäter bromssträcka `[m]` (med sparat personbästa), spåravvikelse (`≤ 1,25 m`)
  och girvinkel (`≤ 12°`). Dessutom bevaras nu `renderer.autoClear` strikt runt overlay- och backspegelpassen.
* **Uppdrag 16: *Isfläcken vid utfarten* (Svår).** `6 × 1 050 kg` vägsalt + `6 × 350 kg` sandpallar i snö och iskant med
  låst stödaxel nere: kräver `≥ 8,5 %` startförmåga på packad snö utan överlast på `A1` samt `|y_G| ≤ 25 mm`, och öppnar
  provkörningen direkt på Split-μ-isbanan.

**Tester:** 908 (+6, 35 testfiler).

## 0.33.0 – 2026-11-30

Fristående PBR- och efterbehandlingslyft i ett eget ramverksoberoende renderingslager (`src/rendering/` + `src/components/SimulationCanvas.tsx`), helt isolerat från fysikmotor (`src/physics/`), fordonsspecifikationer (`src/vehicles/`) och befintliga enhetstester.

**Steg 1 – Nordisk fysisk himmel, PMREM-miljöljus & texelsnappade skuggor** (`src/rendering/GraphicsConfig.ts`, `src/rendering/LightingRig.ts`)

* **Fysisk nordisk himmel & PMREM-IBL (`LightingRig`).** Atmosfärisk `Sky` med nordiskt dagsljus (`turbidity: 2,5`, `rayleigh: 1,2`, `mieCoefficient: 0,004`, `mieDirectionalG: 0,82`, solhöjd `36°`) som bakas direkt in i `scene.environment` via `PMREMGenerator.fromScene(skyScene, 0.04)` och kompletteras med `HemisphereLight(0xdce8f8, 0x3a3d42, 0.35)` så chassits undersida behåller detalj.
* **Texelsnappade solskuggor utan flimmer (`snapTargetToShadowTexel`).** `DirectionalLight` med snäv `±28 m`-frustum runt fordonet där skuggkamerans mål kvantiseras mot det ortonormala skuggtexel-rutnätet (`texelSize = 56 / shadowMapSize`) samt `shadow.bias = -0.0003` och `shadow.normalBias = 0.025`, vilket eliminerar både *shadow swimming* och *shadow acne*.
* **Kvalitetsprofiler utan dubbel tone mapping (`GraphicsConfig`).** Profiler för `'low' | 'medium' | 'high'` (med bakåtkompatibel `'ultra' → 'high'`-mappning). Garanterar att `WebGLRenderer` kör `THREE.NoToneMapping` när `PostProcessingPipeline` hanterar ACES Filmic, och `THREE.ACESFilmicToneMapping` på `'low'` utan kompositor.

**Steg 2 – PBR-materialbibliotek, HDR-lyktor & anti-tiling PBR-asfalt** (`src/rendering/materials/MaterialLibrary.ts`, `src/rendering/materials/AsphaltMaterial.ts`, `src/ui/three/models.ts`)

* **Delad PBR-palett (`MaterialLibrary`).** Klarlackad `MeshPhysicalMaterial` på hytt och skåp (`clearcoat: 0.9`, `clearcoatRoughness: 0.1`, `roughness: 0.32`), industriellt chassistål (`0x26292e`, `metalness: 0.65`), matt däckgummi (`roughness: 0.88`, `metalness: 0.0`), borstad aluminium på fälgar och bränsletankar (`metalness: 0.85`, `roughness: 0.28`) samt Fresnel-hyttglas utan dyr `transmission`-pass (`transmission: 0`, `opacity: 0.52`, `envMapIntensity: 1.6`).
* **Selektiva HDR-lyktor (`toneMapped: false`).** Strålkastare, positionsljus, bromsljus och backljus (samt släpets baklyktor) växlar mellan `emissiveIntensity = 2.5` (tänd) och `0.0` (släckt) för att ensamma passera bloom-tröskeln utan att vit skåplack blöder.
* **Anisotropisk PBR-asfalt utan rutmönster (`AsphaltMaterial`).** Deterministiska `DataTexture`-kartor (`albedoMap` i `SRGBColorSpace`, `normalMap` och `roughnessMap` i `NoColorSpace`), `4× / 8× / 16×` anisotropisk filtrering och en lågfrekvent makroshader (`onBeforeCompile`) i världskoordinater som varierar skrovligheten mellan `0,68` och `0,92`.

**Steg 3 – PostProcessingPipeline (`n8ao` + selektiv HDR-bloom + ACES), SceneController & SimulationCanvas** (`src/rendering/PostProcessingPipeline.ts`, `src/rendering/SceneController.ts`, `src/components/SimulationCanvas.tsx`, `src/ui/three/Scene3D.tsx`)

* **Linjär `HalfFloatType`-kompositor (`postprocessing` + `n8ao`).** Kör `RenderPass` (med hårdvaru-MSAA `4×` på `'high'`) → `N8AOPostPass` skalad för meter-enheter (`aoRadius: 1.2`, `intensity: 2.4`, halvupplösning på `'medium'`, full upplösning med `4` denoise-sampel på `'high'`) → sammanslagen `EffectPass` med `BloomEffect` (`mipmapBlur: true`, `luminanceThreshold: 1.1`, `intensity: 0.55`) och `ToneMappingEffect(ACES_FILMIC)`.
* **Strikt resurshantering (`dispose()`) & envägs arkitektur.** Samtliga klasser i `src/rendering/` frigör texturer, PMREM-targets, geometrier, material och interna `N8AOPostPass`-renderTargets vid nedmontering och kvalitetsväxling. `SceneController.sync(snapshot)` tar emot en skrivskyddad ögonblicksbild och `SimulationCanvas.tsx` håller React helt utanför 60 Hz-loopen.

**Tester:** 902 (+8 i `tests/rendering.test.ts`, 34 testfiler).

## 0.32.0 – 2026-11-30

Djupgående realismslyft genom hela simulatorn: pneumatiskt 2-krets tryckluftsbromssystem (EBS-svälltid, luftförbrukning vid bromspumpning, kompressorregulator och automatisk fjäderbroms under `4,5 bar`), aerodynamisk sidvinds- och stormbymodell (`0 / 14 / 21 m/s`) med krängmoment och weathercocking-girmoment på både skåpbil och släpkärra, 2-sektions torsionsmodell för chassiramens vridning (`torsionalRolloverThreshold`), utökad realtids-lastfysik (framåttippning under inbromsning, ändlig klämkraft från överfallssurrning och fallande travat gods), 1:a-persons 3D-hyttinteriör med animerad ratt, 4-punkts hyttfjädring och horisontellt spegelvänd live-backspegel, ett femte automatiskt körprov (**Backficka B2**) samt ett femtonde uppdrag (*Stormbron & höga skåp*).

**Pneumatiskt tryckluftsbromssystem & aerodynamiska stormbyar** (`src/physics/pneumatics.ts`, `src/physics/wind.ts`, `src/physics/drive.ts`, `src/physics/trailer.ts`, `src/ui/sound.ts`)

* **2-krets tryckluftsbroms enligt UNECE R13 / EBS (`stepPneumatics`).** Modellerar bromscylindrarnas exponentiella
  svälltid (`τ_apply = 0,18 s`, `τ_release = 0,14 s`), förrådstryck (`10,5 bar` nominellt, `×1,35` luftåtgång med
  tillkopplat släp), varvtalsstyrd kompressorregulator (`9,4 → 10,8 bar`), lågtrycksvarning med hyttsummer under
  `6,0 bar`, proportionellt begränsat färdbromstryck under `6,5 bar` samt automatisk mekanisk **fjäderbroms** (med
  gasfrånkoppling) om tanktrycket pumpas ned under `4,5 bar`.
* **Aerodynamisk sidvind & turbulenta vindbyar (`computeWindForces`, `gustAtTime`, `analyzeCrosswind`).** Beräknar
  vektoriell relativ vindhastighet `V_rel` mot skåpets sidoyta (`~34–38 m²` för bil + `~28 m²` för 2-axlig skåpkärra),
  sidokraft `F_y`, krängningsmoment kring krängaxeln och aerodynamiskt girmoment kring tyngdpunkten (weathercocking
  mot vinden vid baktill liggande tryckcentrum/släp, medvindsgir vid baktung solo-bil). Kan växlas live i
  provkörningen (**Vind 0** / **Vind 14** / **Storm 21**) med vindbrus i Web Audio och egen analysrad i Dynamikfliken.

**Ramvridning (torsion) & uppgraderad realtids-lastfysik** (`src/physics/stability.ts`, `src/physics/cargoDynamics.ts`, `src/ui/components/PhysicsPanels.tsx`)

* **2-sektions torsionsmodell för chassiram (`torsionalRolloverThreshold`).** Kopplar främre och bakre fjädringssektion
  via ramens vridstyvhet (`K_frame ≈ 320 kNm/rad`, UMTRI) inklusive P-delta-avstyvning, så att boggins högre
  krängstyvhet och ramens vridvinkel `|φ_bak − φ_fram|` sänker gränsen för första hjullyft med `~8–25 %` jämfört med
  stel balk (returnerar `null` om spårvidd saknas).
* **Framåttippning, ändlig klämkraft & tyngdkraftsfall i skåpet (`stepCargoDyn`).**
  * Höga, smala kollin som står utan förstängning framåt tippar nu fysiskt framåt (`pitchTiltRad`) vid hård
    inbromsning även på gummimatta där de inte glider, medan framstam eller tät grannpall förstänger dem.
  * Överfallssurrade rader simuleras med sin faktiska vertikala klämkraft `F_clamp = 2·n·sin α·F_T` (`clampForces_N`).
  * Travade övre pallar (`w > 0`) vars underlag glider undan (`< 35 %` bärande yta) accelererar nedåt i tyngdkraften
    och slår i skåpgolvet med verklig krängnings- och slagimpuls.

**3D-hyttinteriör, live-backspegel, Backficka B2 & uppdrag 15** (`src/ui/three/models.ts`, `src/ui/three/Scene3D.tsx`, `src/game/drivingTests.ts`, `src/game/missions.ts`)

* **1:a-persons förarplats & 4-punkts hyttfjädring (`cabInterior`, `steeringWheel`).** I *Hyttvy* (`C`) syns A-stolpar,
  instrumentbräda och ratt med gul 12-slagsmarkering som vrids i realtid (`13,5×` hjulvinkeln), medan hytten fjädrar
  mjukt i nigning och krängning över ramen vid inbromsning och vägbulor.
* **Horisontellt spegelvänd live-backspegel (`mirrorCam`).** Visas automatiskt i *Hyttvy*, i backväxel och med
  tillkopplat släp så att föraren ser skåpsidan, släpets ledvinkel `ψ`, koner och backfickans linjer på riktigt.
* **5:e automatiskt körprov: *Backficka B2* (`reverse_dock`).** Gulmålad `3,40 × 11,5 m` lastficka vid `z = −16 m` med
  koner och gummistoppbalk: mäter tid (`s`, med sparat personbästa), sidofel (`≤ 45 cm`), vinkelfel (`≤ 7°`) och
  konkontakt – fungerar både för ensam bil och med tillkopplad 2-axlig skåpkärra!
* **Uppdrag 15: *Stormbron & höga skåp* (Svår).** `6 × 500 kg` höga elskåp (`2,0 m`, TP `1,0 m`) + `6 × 1 250 kg`
  baspallar på gummimatta (`μ = 0,6`), EN 12642 `XL`-skåp och `0` spännband i regn och `21 m/s` stormbyar: tunga pallar
  längst fram överlastar `A1` (`> 9 000 kg`), medan glipor `> 15 cm` får elskåpen att tippa.

**Tester:** 894 (+14, 33 testfiler).

## 0.31.0 – 2026-11-29

Ledat tungt ekipage i 3D och realtid: tvåvägskopplad centralaxel-skåpkärra (12 t / 18 t typsläp) med äkta bakåtförstärkning (Rearward Amplification, RWA), geometrisk inskärning, backningsvikning (knäckvarning/knäckstopp), släpets egen krängningspendel och 3D-hjullyft, manuell I-Shift-växling (`Q`/`Z`/`M`) för stark VEB+ i nedförsbacke, sparade personbästa för alla fyra körprov, ABS/ESC-ventilpulseringsljud samt ett fjortonde uppdrag (*Skåp med kärra – stödlastfällan*).

**Tvåvägskopplad släpvagnsfysik & 3D-skåpkärra** (`src/physics/trailer.ts`, `src/physics/drive.ts`, `src/ui/three/models.ts`, `src/ui/three/Scene3D.tsx`, `src/ui/components/PhysicsPanels.tsx`)

* **Exakt ledfysik kring dragkroken (`stepTrailer`).** Integrerar 2-DOF släpdynamik med momentjämvikt kring
  kopplingspunkten (`I_H = I_zz,t + m_t·c_t²`), Fiala/tanh-däckkrafter med sidolastkänslighet, boggiskrubb,
  TSM-pendeldämpning under ESC, släpets egen 1-DOF krängningspendel (med hjullyft och släpvältning) samt tvåvägs
  kraftåterkoppling (`externalMass_kg`, `externalLongForce_N`, `externalHoldForce_N`, `externalLatForce_N`,
  `externalYawTorque_Nm`) tillbaka in i dragbilens 4-DOF-modell.
* **Bakåtförstärkning (RWA), inskärning & backningsinstabilitet.** Vid 0,5 Hz dubbel undanmanöver (älgtest) ger den
  tunga 18 t-kärran äkta bakåtförstärkning (pisksnärtseffekt `RWA > 1,15–1,8×`). Vid krypfart och backning gäller
  exakt ledkinematik med synlig inskärning (`offTracking`), varning vid `|ψ| ≥ 45°` och fysiskt knäckstopp vid `70°`.
* **3D-modell av 2-axlig centralaxel-skåpkärra (`buildTrailer`, märkt som typsläp).** V-dragstång, kopplingsögla,
  röda/gula tryckluftsslangar, cykelskydd, ECE 104-reflexer, baklyktor/bromsljus som följer dragbilen, två rullande
  hjulaxlar med synligt 3D-hjullyft samt konfällning i älgtest/slalom. Väljs direkt i provkörningens topprad
  (**Solo** / **Släp 12 t** / **Släp 18 t**), med grafisk ledvinkelmätare, tågvikt och live-RWA i HUD:en.
* **Analytisk ekipageöversikt i Dynamikfliken.** Visar tågvikt, geometrisk inskärning (`R 16 m` / `R 25 m`),
  släpets krängningsfrekvens och beräknad RWA vid 60 och 80 km/h (tydligt märkt som antagna typsläp).

**Manuell I-Shift-växling, banrekord, ABS/ESC-ljud & uppdrag 14** (`src/physics/drive.ts`, `src/game/drivingTests.ts`, `src/state/store.ts`, `src/ui/sound.ts`, `src/game/missions.ts`, `src/game/weighing.ts`)

* **Manuellt växelval (`manualGear`, tangenter `Q`/`Z`/`M` + HUD-knappar).** Låter föraren växla ned manuellt före
  branta nedförsbackar för att hålla 2 100–2 300 rpm och maximal `VEB+`-effekt med 40+ t tågvikt, med inbyggt
  övervarvningsskydd (`≤ 2 450 rpm`).
* **Sparade personbästa per körprov (`updateTrackRecord`, `stls.trackRecords.v1`).** Sparar lokalt bästa godkända
  resultat för Älgtest (`km/h`), Bromsprov (`m`), Kurvcirkel (`g`) och Slalom (`s`), visar dem i snabbstartsraden och
  annonserar `★ NYTT REKORD!` på resultatbanderollen.
* **ABS/ESC-pulseringsljud (`sound.ts`).** Diskret mekaniskt ventilpulsljud när `ABS`, `ESC` eller `RSP` arbetar.
* **Uppdrag 14: *Skåp med kärra – stödlastfällan* (Svår).** `6 × 1 100 kg` + `6 × 700 kg` blandat på kajen med
  uttalad spelpremiss `1 000 kg` vertikal stödlast på dragkroken (`8,6 m` bakom A1), vilket ökar boggitrycket med
  `~1 574 kg` och lyfter framaxeln med `~574 kg` (verkar live i 3D, axeltryck och vägning via `missionExtraLoads`).
  Provkörning (`P`) startar med 12 t skåpkärran kopplad.

**Tester:** 880 (+10, 32 testfiler).

## 0.30.0 – 2026-11-29

Nästa detaljsteg för tunga lastbilars fysik och spelkänsla: Housner-modell för dynamiskt vätskeskvalp och fri-yta-effekt i delvis fyllda 1 000 l IBC-tankar (med synligt skvalpande blå vätska i 3D), äkta elektroniska stödsystem (**ESC**, **RSP** vältprevention med ytterframhjulsbromsning, **ASR** antispinn, **ABS**), körbar väglutning (`0 %`, `+10 %`, `−8 %`) i provkörningen, automatisk körprovsmotor för fyra banmoment med snabbstartsknappar och bedömning, synligt 3D-hjullyft och axelspecifika gummispår, samt ett trettonde uppdrag (*Halvfulla vätsketankar*).

**Vätskeskvalp (Housner / NASA SP-106) & IBC-tankar** (`src/physics/slosh.ts`, `src/cargo/types.ts`, `src/cargo/scenario.ts`, `src/ui/three/models.ts`, `src/ui/components/CargoPanel.tsx`, `src/ui/components/PhysicsPanels.tsx`)

* **Ny lastbärare: `IBC` (1 000 l IBC-tank, `1 200 × 1 000 × 1 160 mm`, tara `60 kg`).** I fritt läge och uppdrag kan
  fyllnadsgraden (`liquidFill`, t.ex. `40 %`, `60 %`, `80 %`, `100 %`) väljas och justeras med automatisk vikt- och
  tyngdpunktshöjdsberäkning. I 3D byggs en galvaniserad stålbur runt halvtransparent HDPE-behållare med synlig blå
  vätskemassa (`liquidPivot`) som skvalpar live under körningen.
* **Statisk fri-yta-effekt & dynamisk 1:a skvalpmod (`tankSloshParams`, `analyzeSlosh`, `stepSloshSystem`).** För en
  60 % fylld IBC utan skvalpskott ligger egenfrekvensen `f_1 ≈ 0,88 Hz` (nära lastbilens krängningsfrekvens),
  ~`238 kg` konvektiv massa per tank svänger med låg dämpning (`ζ = 0,06`) och ger både virtuell tyngdpunktshöjning
  `Δz_fs = B_t²/(12·h_f)` och fördröjda krängnings-/nigningsmoment (`rollTorque_Nm`, `pitchTorque_Nm`) + dynamisk
  TP-förskjutning tillbaka in i 4-DOF-chassit. Vid `≥ 98 %` fyllnad (eller `≤ 5 %`) upphör den fria ytan. Dynamikfliken
  visar skvalpmassa, egenfrekvens och virtuell TP-höjning när delvis fyllda tankar är lastade.

**ESC, RSP vältprevention, ASR, ABS & körbar backlutning** (`src/physics/drive.ts`, `src/ui/three/Scene3D.tsx`)

* **Elektroniska stödsystem (`escEnabled`, tangent `E`).**
  * **RSP (Roll Stability Program):** prediktiv övervakning av krängningsandel, krängningshastighet och sidoacceleration.
    Stryper gasen, ansätter progressiv färdbroms och bromsar ytterframhjulet så dess friktionscirkel mättas längsgående
    (kontrollerad understyrning + öppnad kurvradie) för att förhindra vältning, precis som i verkliga Volvo ESP / WABCO RSC.
  * **ESC (antisladd):** korrigerar girhastighetsfel (`r − r_ref`) via selektiv hjulbromsning vid över- eller understyrning.
  * **ASR (antispinn):** stryper drivkraften på halt underlag (snö/is) för att undvika hjulspinn.
  * **ABS:** flaggar aktiv låsningsreglering och ger gummispår på samtliga aktiva markkontakterande axlar.
* **Körbar väglutning (`gradePct`: `Plan 0 %`, `Upp +10 %`, `Ned −8 %`).** Gravitationskomponenten `m·g·sin θ`,
  normalkraftsskalning `cos θ` och lastöverföring längs backen verkar direkt i 4-DOF-provkörningen så att spelaren kan
  känna bromsvärme och fading i nedförsbacke jämfört med kall `VEB+`-motorbroms samt dragkraftsbehov uppför.

**Körprovsmotor, snabbstartsknappar, 3D-hjullyft & uppdrag 13** (`src/game/drivingTests.ts`, `src/ui/three/Scene3D.tsx`, `src/game/missions.ts`, `src/ui/styles/app.css`)

* **Fyra automatiskt mätta banmoment (`stepDrivingTests`) med snabbstart (`TRACK_PRESETS`).** En topprad i provkörningen
  ger direkt rullande start framför **ISO Älgtest**, **0–80 m Bromsprov**, **Kurvcirkel R 16 m**, **5-portars Slalom**
  eller **Kaj**, med live-instruktioner och automatisk godkänd/underkänd-bedömning (ingångsfart, stoppsträcka, `ΔT °C`,
  max `g`, krängning, `β`, fällda koner och laststatus).
* **Synligt 3D-hjullyft, axelspecifika gummispår & elektroniska varningslampor.** Hjul vars normalkraft faller till
  `0 kg` lyfter fysiskt från marken i 3D-scenen och lämnar inga däckspår; understyrning lämnar framhjulsspår,
  överstyrning/hjulspinn drivaxelspår och ABS alla aktiva axlar. HUD:en visar aktiva lampor för `ABS`, `ASR`, `ESC`,
  `RSP` och `SKVALP %`.
* **Uppdrag 13: *Halvfulla vätsketankar* (Svår).** `4 × IBC` (60 % fyllda, `660 kg`, `1,2 × 1,0 m`) + `6 × EUR`
  (`900 kg`) blandat på kajen: kräver parvis centrerad lastning (`|y_G| ≤ 30 mm`) och låter spelaren uppleva
  vätskeskvalpet direkt i älgtestet med `P` + `X`.

**Tester:** 870 (+20, 31 testfiler).

## 0.29.0 – 2026-11-29

Stort fysik- och spelkänslelyft för hur lasten påverkar lastbilen i realtid: 3D-tröghetstensor och krängningspendel, 4-DOF realtids-chassi- och däckdynamik (slipvinklar, däckens lastkänslighet, fungerande motstyrning, 12-stegs växellåda och termisk bromsfading), tvåvägskopplad realtids-lastfysik i skåpet (glidning, tippning och väggslagimpulser tillbaka i chassit), komplett provbana på gården med ISO-älgtest, slalom, fysiska vägbulor och fällbara koner, 6-hjuls live-telemetri samt ett tolfte uppdrag (*Snedlast & kurvstabilitet*).

**3D-tröghetstensor, krängningspendel & köregenskaper** (`src/physics/inertia.ts`, `src/ui/components/PhysicsPanels.tsx`)

* **Exakt 3D-tröghetstensor (`computeMassProperties`).** Beräknar totalmassa, 3D-tyngdpunkt `(x_G, y_G, z_G)` samt
  gir-, krängnings- och nigningströghetsmoment (`I_zz`, `I_xx`, `I_yy`) och polaritetskvot `κ_z = I_zz / (M·a·b)` ur
  fordonsprofilen och varje enskilt placerat kolli (Steiners sats), så att skillnaden mellan koncentrerad mittlast och
  utspridd "hantellast" både syns i Dynamikfliken och känns direkt i ratten.
* **Krängningspendel & styrbalans (`computeHandlingMetrics`).** Beräknar P-delta-avstyvad krängstyvhet
  `k_φ,eff = k_φ − M·g·h_s`, egenfrekvens `f_φ` [Hz], dämpkvot `ζ_φ`, dynamisk krängningsgradient [°/g], statisk
  snedlutning `φ_0`, dynamisk undanmanöver-översläng (älgtest) samt understyrningsgradient `K_us` [°/g] (SAE J670) med
  22,5"-radialdäckens lastkänslighet – inklusive direkt jämförelse med upplyft stödaxel A3.

**Tvåvägskopplad realtids-lastfysik i skåpet** (`src/physics/cargoDynamics.ts`, `src/ui/three/Scene3D.tsx`)

* **Fysisk glidning, kollision och tippning per kolli (`stepCargoDyn`).** Varje osurrat kolli simuleras på skåpets
  lutande golv (`a_v = a_y·cos φ + g·sin φ`, `a_u = a_x − g·sin θ`) med Coulomb-friktion, pall-mot-pall-kedjekollisioner
  och fysisk vältning av höga tippkänsliga pallar.
* **Tvåvägskoppling tillbaka in i lastbilen.** Kollisioner mot sidoväggar och framstam matar en verklig
  krängnings-/nigningsimpuls (`J = m·Δv·h_c`) tillbaka in i chassits 4-DOF-oscillator och spelar ett kraftberoende
  smäll-ljud (`sfx.cargoImpact`). Förskjutna och tippade pallar flyttar ekipagets tyngdpunkt `(Δx_G, Δy_G)` i realtid,
  vilket direkt ändrar axeltryck, snedlutning och tippgräns. Med tangent **X** (eller knappen *Skåp genomsikt*) syns
  godset arbeta live inifrån skåpet under körningen.

**4-DOF chassi-, däck-, växellåds- & bromsvärmemotor** (`src/physics/drive.ts`, `src/ui/sound.ts`)

* **2-DOF dynamisk sidodynamik + 2:a ordningens krängning & nigning.** Fiala/tanh-däckkrafter med sidolastkänslighet,
  äkta driftvinkel `β`, fungerande **motstyrning** som häver bakvagnssladd, boggiskrubbmoment, krängningsresonans vid
  snabb dubbel undanmanöver samt dynamiska 4/6-hjulslaster med verkligt hjullyft när inre hjulet når 0 kg.
* **12-stegs automatlåda (I-Shift-modell) & termisk bromsfading.** Realistiska växelutväxlingar med automatiska
  växlingar, varvtal (`rpm`) som driver både Web Audio-motor-/turboljudet och varvtalsberoende VEB+-effekt (med
  nedväxling vid motorbroms), samt färdbromstemperatur (`brakeTemp_C`) som överhettar och fadar över 320 °C medan VEB+
  håller färdbromsarna kalla.
* **Live stödaxelväxling (`L`).** På fordon med olåst lyftbar stödaxel (t.ex. CMO123 i fritt läge) kan A3 lyftas och
  sänkas direkt under provkörningen med omedelbar effekt på drivgrepp, rullstyvhet, stabilitet och 3D-axelhöjd.

**Provbana, 6-hjuls telemetri-HUD & uppdrag 12** (`src/ui/three/models.ts`, `src/ui/three/Scene3D.tsx`, `src/game/missions.ts`, `src/ui/styles/app.css`)

* **Komplett trafikövningsplats på gården (300 × 300 m).** Utöver kurvcirkeln (R 16 m) och 0–80 m bromsprovbana finns
  nu ett **ISO 3888-2 älgtest (dubbel undanmanöver)**, en **5-portars slalomkorridor**, tre **fysiska vägbulor** (en hel
  och två växelvisa ensidiga som skickar tidsfördröjda nignings- och krängningsimpulser genom framaxel och boggi) samt
  **fällbara koner** som välter vid träff.
* **6-hjuls live-telemetri i provkörnings-HUD:en.** Visar 6-hjuls SVG-chassidiagram med live-vikter i ton och
  hjullyftindikering, lutande krängningshorisont (`°`) och driftvinkel `β`, växel (`D1–D12 / R`) + RPM-stapel,
  färdbromstemperatur med fading-varning, laststatus i skåpet och fällda koner.
* **Uppdrag 12: *Snedlast & kurvstabilitet* (Medel).** 6 tunga, höga maskinpallar (`1 100 kg`, `1,6 m`) + 6 lätta
  pallar (`350 kg`) blandat på kajen: kräver symmetrisk lastning i sidled (`|y_G| ≤ 30 mm`) för jämn kurvstabilitet.
* **3D-stoppvyn (fix).** Förhandsgranskning av lossningsstopp döljer nu även de lossade pallarna direkt i 3D-skåpet.

**Tester:** 850 (+17, 29 testfiler).

## 0.28.0 – 2026-11-29

Direktsurrning och kontroll av golvets surrningspunkter enligt TSFS 2017:25 15 § / EN 12640, lossningssäker optimerare med sidoförstängningsviktning, interaktiv 3D-förhandsgranskning av lossningsstopp, steglös analog touch-ratt och snabbknappar för väglag/dygnstid, exporterbart svenskt beräkningsbesked samt ett elfte uppdrag (*Framaxelfällan*).

**Lastsäkring: direktsurrning & 15 § surrningspunkter** (`src/physics/lashing.ts`, `src/ui/components/PhysicsPanels.tsx`)

* **Symmetrisk diagonalsurrning (`directDiagonalSliding`).** Räknar enligt EN 12195-1 ut hur stor lastvikt `pairs`
  symmetriska diagonalpar med `F_R = min(LC_band, LC_fästpunkt)` håller mot glidning – även på friktionslösa/oljiga ytor
  (`μ = 0`).
* **Surrningspunkternas hållfasthet i golvet (`anchorCheck`, TSFS 2017:25 15 § / EN 12640).** Säkringspanelen låter
  användaren ange märkt `LC` på golvets surrningspunkter (`Okänd`, `800`, `1 000`, `2 000`, `4 000 daN`). För grimma
  takas tillåten kraft automatiskt till `min(LC_band, LC_fästpunkt)` och ökar bandantalet vid behov; vid överbelastad
  fästpunkt flaggas felet, och saknas uppgift redovisas uttryckligen `"kan inte fastställas"`. Planen blir även
  genomförbar vid `μ = 0` när sidor/bakåt är förstängda och grimma tar framåtkraften.

**Lossningssäker optimerare & 3D-förhandsgranskning av stopp** (`src/optimizer/optimize.ts`, `src/ui/components/OptimizerPanel.tsx`, `src/ui/components/UnloadingPanel.tsx`, `src/ui/App.tsx`)

* **Kontroll av samtliga delavlastningar i optimeraren.** `PlanMetrics` prövar hela `unloadingPlan` (`allUnloadStepsLegal`,
  `worstUnloadOverloadKg`) och gynnar sidoförstängda rader (`sideBlockedShare` ≤ 15 cm enligt 16 §), så att planer där
  bakre stopp avlastar framaxeln vid avgång men orsakar överlast på A1 efter lossning sållas bort. Miniskissen i
  optimeringsdialogen färgkodar pallarna per stopp och ritar tyngdpunkten.
* **Klicka på ett stopp i Lossningspanelen för live-3D-vy.** Att klicka på en rad i *Lossningsförlopp* visar hur lasten,
  axeltrycksskyltarna, fjädringen och tyngdpunkten ser ut direkt i 3D efter det stoppet, utan att ändra scenariot.

**iPad Pro / pekskärm & topprad** (`src/ui/three/Scene3D.tsx`, `src/ui/App.tsx`, `src/ui/styles/app.css`)

* **Steglös analog touch-ratt i provkörningen.** Ovanför `◀ / ▶`-knapparna på pekskärm finns ett dragreglage
  (`◀ Dra för steglös ratt ▶`) med dödzon i mitten och automatisk återfjädring vid släpp för mjuka kurvradier på iPad Pro.
* **Snabbknappar i toppraden.** Direktknappar för väglag (`Torrt` / `Vått` / `Snö` / `Is`) och dygnstid
  (`☀ Dag` / `◐ Kväll` / `☾ Natt`) utan tangentbord.

**Svenskt beräkningsbesked & uppdrag 11 (*Framaxelfällan*)** (`src/report.ts`, `src/game/missions.ts`, `src/ui/App.tsx`)

* **Kopiera eller exportera beräkningsbesked (`.txt`).** Under *Arkiv* kan ett komplett svenskt planeringsunderlag
  kopieras eller laddas ned med förbehåll, axeltryck och 95 %-band, juridisk/teknisk utvärdering (med `"kan inte fastställas"`
  för okända gränser), lossningsförlopp, lastsäkringsplan inkl. 15 § fästpunktskontroll samt pallkoordinater i cm.
* **Uppdrag 11: *Framaxelfällan* (Svår).** `6 × 1 300 kg` (stopp 2) + `6 × 800 kg` (stopp 1) på CMO123: att ställa
  stopp 2 kloss mot framstammen och stopp 1 längst bak är lagligt vid avgång (`A1 ≈ 7,4 t`), men när stopp 1 lossas
  försvinner hävstången bakom boggin och A1 passerar sin tekniska gräns 9 000 kg (`≈ 9,2 t`) om inte lastpaketet
  förskjuts bakåt.

**Tester:** 833 (+8, 27 testfiler).

## 0.27.0 – 2026-11-29

Fullt pekskärms- och PWA-stöd för iPad Pro 13" (M5) vid sidan av Windows-appen: multitouch-reglage i provkörningen, automatisk GitHub Pages-publicering för installation på hemskärmen, Web Audio-upplåsning i iPadOS Safari, safe-area-marginaler och Apple M-chip-detektion.

**iPad Pro & pekskärmsstyrning** (`src/ui/three/Scene3D.tsx`, `src/ui/App.tsx`, `src/ui/styles/app.css`, `src/ui/components/GameMenus.tsx`)

* **Multitouch-reglage i provkörningen.** På pekskärmsenheter (`pointer: coarse` eller vid beröring) visas ergonomiska
  tumkluster i nederhörnen med separat pekarkaptur (`setPointerCapture`) per knapp så att gas/broms/VEB+ och
  vänster/höger styrning kan hållas in samtidigt, plus knappar för fram-/backväxel (`D / R`, eller `↺ Räta upp` efter
  vältning) och avslut. Kör-HUD:en med G-kraftscirkeln flyttas automatiskt upp ovanför höger tumkluster.
* **Direktknapp för provkörning i uppdrag.** En **Provkör**-knapp visas nu i toppfältet under uppdrag så att provkörning
  kan startas utan tangentbord.
* **Safe-area och helskärm på iPadOS.** HUD och pekreglage respekterar `env(safe-area-inset-*)` runt rundade hörn och
  hemindikatorn, och `toggleFullscreen` hanterar WebKit-prefix samt visar tips om *Dela → Lägg till på hemskärmen* på
  iPad Safari.

**PWA, ljud, GPU & GitHub Pages** (`index.html`, `vite.config.ts`, `src/ui/sound.ts`, `src/ui/three/gpu.ts`, `.github/workflows/pages.yml`)

* **GitHub Pages-arbetsflöde (`pages.yml`).** Bygger och publicerar PWA-utgåvan (`dist/` med dynamisk `STLS_BASE`,
  `start_url`/`scope` i manifestet samt `404.html`) automatiskt vid push till `main`.
* **iPadOS PWA-helskärm & Web Audio.** `apple-mobile-web-app-capable` och `black-translucent`-statusfält i `index.html`,
  samt automatisk upplåsning av `AudioContext` vid första fingertryck i Safari.
* **Apple Silicon-detektion.** `classifyGpu` känner igen `Apple M`-chip som högprestanda och flaggar aldrig `Apple GPU`
  på iPadOS som svag integrerad PC-grafik.

**Tester:** 825 (+1, 26 testfiler).

## 0.26.0 – 2026-11-29

Fördjupad fysik över hela simulatorn: kinematisk Ackermann-styrgeometri, boggiskrubb, svepbredd och EU-vändcirkel (12,50 / 5,30 m), tvågruppers friktionscirkel med understyrning respektive bakvagnssladd (överstyrning) i provkörningen, UNECE R55 V-värde och stödlastens hävstångsverkan på dragbilen, mekanisk energibudget på hjulen och vägslitagefaktor samt samverkan mellan överfallssurrning och grimma, dubbel tippkontroll och tvålagers formsluten stapling ur EU-riktlinjerna.

**Styrgeometri, svepbredd och boggiskrubb** (`src/physics/turning.ts`, `src/ui/components/PhysicsPanels.tsx`, `src/ui/three/Scene3D.tsx`)

* **Exakt Ackermann-geometri och medstyrande axlar.** `ackermannAngles` beräknar styrvinklar för inre och yttre
  framhjul ur spårvidd och kinematiskt axelavstånd (`cot δ_yttre − cot δ_inre = T_1 / L`), och `rearSteerAngle`
  beräknar medstyrningsvinkeln på styrda stöd-/pusher-axlar så att alla styrda hjul delar momentant rotationscentrum.
  Båda visas direkt på 3D-hjulen i provkörningen.
* **Boggiskrubb vid tvär manövrering.** `turningScrub` placerar vridcentrumet på medianen av de ostyrda bakaxlarnas
  normalkrafter (minimerar Coulomb-skrubben `μ·g·Σ N_i·|x_i − x_piv|`) och redovisar hur stor andel av styraxelns
  sidogrepp som åtgår för att vrida bakboggin (oberoende av `μ`; 0 på CMO123 tack vare medstyrande A3). Är en bakaxels
  styrbarhet okänd returneras "kan inte fastställas".
* **Svepbredd, bakutsväng och EU-vändcirkel (EU 1230/2012).** `sweptPathAtRadius` och `euTurningCircle` beräknar yttre
  och inre radie, korridorbredd och bakre karosshörns utsväng (`tailSwing_m`) ur registrets längd, bredd, axelavstånd
  och bakre överhäng samt prövar EU-kravet 12,50 / 5,30 m (CMO123 klarar med inre radie 8,36 m och bakutsväng 67 cm).

**Provkörning: tvågruppers friktionscirkel & över-/understyrning** (`src/physics/drive.ts`, `src/ui/App.tsx`, `src/ui/three/Scene3D.tsx`)

* **Separat sidogrepp fram och bak.** `stepDrive` beräknar kvarvarande sidokraftskapacitet på framaxeln respektive
  bakgruppen (drivaxel + icke-driven stödaxel) ur varje axels dynamiska normalkraft och pålagda längskraft
  (`F_y,max = √((μ·N_dyn·g)² − F_x²)`).
* **Understyrning vs. bakvagnssladd (överstyrning).** Kraftig gas som avlastar framaxeln ger `skidMode = 'understeer'`,
  medan t.ex. VEB+-motorbroms i kurva på is med upplyft stödaxel A3 mättar drivaxeln och ger `skidMode = 'oversteer'`
  (bakvagnen kastar ut i 3D och HUD:en varnar specifikt för bakvagnssladd respektive understyrning; med A3 nere
  stabiliserar den obromsade stödaxeln bakvagnen).

**Fordonståg: UNECE R55 V-värde & stödlaststatik** (`src/regulations/combination.ts`, `src/analysis.ts`, `src/ui/components/PhysicsPanels.tsx`)

* **Dynamiskt V-värde för släpkärra (UNECE R55 bilaga 7 § 2.11.4).** `requiredVValue_kN` och `evaluateCombination`
  kontrollerar `V = a · max(1, X²/L²) · C` mot dragkopplingens V-värde (`75 kN` verifierat på CMO123), med `a = 1,8 m/s²`
  vid luftfjädring, `2,4 m/s²` utan och **tre-värd logik** ("kan inte fastställas") om fjädringstypen är okänd och kravet
  hamnar däremellan.
* **Stödlastens hävstångsverkan på dragbilen.** `analyzeWithCouplingLoad` löser om dragbilens axeltryck och
  regelutvärdering med punktlasten `S` på dragkopplingen (avlastar framaxeln A1 och ökar bakboggin med mer än `+S`).
  Saknas kopplingspunktens läge returneras "kan inte fastställas".

**Transportenergi, vägslitage & lastsäkring ur primärkällorna** (`src/physics/road.ts`, `src/physics/lashing.ts`, `src/physics/securing.ts`)

* **Mekanisk energibudget på hjulen och vägslitagefaktor.** `cruiseEnergyBudget` beräknar rull-, luft- och
  lutningsmotstånd, hjul-/motoreffekt samt mekaniskt arbete i MJ och kWh per mil vid 80 km/h (null om yttermått saknas).
  `roadWearEsal` beräknar relativt vägslitage enligt AASHO:s fjärdepotensregel `Σ (N_i / 10 t)⁴`.
* **EU-riktlinjerna 6.2.4, 6.2.6 och 6.3 samt betongfriktion i TSFS 2017:25 bilaga 1.** `combinedForwardSliding` och
  `lashingPlan` låter befintliga överfallssurrningar och grimmor samverka framåt (`2,0 + 8,2 = 10,2 t`),
  `topOverTippingDual` prövar både `c_y = 0,5` med STF och `c_y = 0,6` med `0,5·LC` (`8,9` resp. `8,1 t`),
  `stackedFormFitCapacity` prövar både övre lagret och hela tvåpallsstapeln mot väggarna, och betongfriktion (`0,7` /
  `0,55`) är tillagd i `FRICTION_TABLE`.

**Tester:** 824 (+11, 26 testfiler), handräknade och källkontrollerade.

## 0.25.0 – 2026-11-29

Kombinationskontroll för fordonståg enligt Trafikförordningen 4 kap. 13 § och UNECE R55 (D/Dc), termisk bromsbelastning i långa nedförsbackar, dynamiskt framaxelgrepp och telemetri i provkörningen, realtidsljud i Web Audio, fyra körkameror med levande G-krafts-HUD, grimmor i 3D, utökade fordons- och gårdsdetaljer samt det tionde uppdraget *Höga maskinpallar*.

**Fordonståg och koppling** (`src/regulations/se-data.ts`, `src/regulations/combination.ts`, `src/ui/components/PhysicsPanels.tsx`, `src/ui/App.tsx`)

* **Trafikförordningen 4 kap. 13 § (första och andra stycket).** Alla fyra rader i 4 kap. 13 § första stycket
  (`COUPLED_AXLE_MIN_SPACING`) samt bilaga 1:s särskilda släpvagnstabell (`bk1TrailerTableLimit`) är inlagda och
  automatiskt verifierade mot den sparade författningstexten.
* **Delkombinationer och kopplingskrafter (UNECE R55).** `evaluateCombination` kontrollerar juridisk tågvikt,
  släpvagnsvikt, kopplingsavstånd (med automatisk prövning av varje möjlig sammanhängande axelkombination enligt
  4 kap. 13 § andra stycket när första stycket underskrids), teknisk tågvikt/släpvagnsvikt samt erforderligt D- eller
  Dc-värde (`g·T·R/(T + R)`) och valfri vertikal stödlast S. Saknas en teknisk uppgift i fordonsprofilen (t.ex.
  D-värde på EAO533) blir resultatet "kan inte fastställas".
* **Fordonståg-panel i fritt läge (Regler-fliken).** Avstängd som standard; alla släpvagnsuppgifter anges av användaren
  (inga påhittade släpdata lagras för något fordon).

**Fysik och fordonsdynamik** (`src/physics/road.ts`, `src/physics/drive.ts`, `src/ui/components/PhysicsPanels.tsx`)

* **Termisk bromsbelastning i lång nedförsbacke.** `downhillBrakePower` beräknar kontinuerligt bromseffektbehov i given
  lutning och fart (konservativt samt med luftmotstånd), drivgreppbegränsad hjälpbromstäckning (VEB+), återstående
  värmeeffekt på färdbromsarna (`serviceBrake_kW`) och total värmeenergi (`serviceEnergy_MJ`) över en angiven
  backlängd (visas i Dynamikfliken för 6 km nedförsbacke).
* **Dynamiskt framaxelgrepp och utökad telemetri i provkörningen.** `stepDrive` tar nu även `frontLoad_kg` och
  `frontLoadPerAx`: kraftig acceleration som avlastar framaxeln minskar sidogreppet proportionellt (understyrning), och
  varje steg redovisar `gripUsage` (friktionscirkelandel), `retarderActive`, `slipRad` (illustrativ sladdvinkel),
  `dynFront_kg` och `dynDrive_kg`.

**Realtidsljud i provkörningen** (`src/ui/sound.ts`, `src/ui/three/Scene3D.tsx`)

* **Syntetiserat körljud (Web Audio).** Kontinuerligt motorljud med 12-stegs växelkurva, dovt VEB+-motorbromsljud när
  hjälpbromsen arbetar, underlagsberoende sladd-/hjulspinnsljud (asfaltskrik respektive snö-/issvisch), svenskt
  backpip och pneumatiskt tryckluftspys vid stopp. Följer ljudavstängningen och städar upp ljudnoder vid avslut.

**3D-grafik, kameror och HUD** (`src/ui/three/textures.ts`, `src/ui/three/models.ts`, `src/ui/three/Scene3D.tsx`, `src/ui/styles/app.css`)

* **Fyra körkameror i provkörningen (`C` eller HUD-knapp):** Följekamera (fartberoende synfält 40–47°), Hyttvy
  (monterad på hytten så fjädring och krängning känns), Hjulvy (visar framhjulens och styrande stödaxelns vinkel samt
  vattenstänk) och Ovanifrån.
* **Levande G-kraftscirkel och stoppsträckemätning.** Provkörningens HUD visar en SVG-friktionscirkel med väglagets
  gräns `μ·g`, tippgränsring och aktuell punkt `(a_y, a_x)`, `VEB+`-indikator, greppandel, live-laster på A1 och
  drivaxeln samt uppmätt stoppsträcka vid inbromsning från ≥ 15 km/h till stillastående.
* **Grimmor framåt i 3D.** När grimma framåt är vald i lastsäkringsplanen ritas orange grimband (`#f08826`) i 3D runt
  radens framsida ner till golvkanten.
* **Fordons- och gårdsdetaljer.** Svenska EU-registreringsskyltar (fram och bak ur profilens registreringsnummer),
  ECE 104-konturmarkering (vit längs sidorna, röd bak), takmarkeringsljus, bakre dragkoppling på fordon med
  kopplingsdata, upplysta fönster på bakgrundsbyggnaderna på kväll/natt, bromssträckemarkeringar i asfalten (0–60 m),
  reflexer på konerna och tallar kring gårdsplanen.

**Tionde uppdraget** (`src/game/missions.ts`, `src/ui/components/GameMenus.tsx`)

* **Uppdrag 10 – *Höga maskinpallar* (Svår).** 6 höga maskinpallar à 600 kg (höjd 1,9 m, tyngdpunkt 0,95 m) på
  friktionsmatta (`μ = 0,6`), EN 12642 kod L. Friktionsmattan stoppar glidning bakåt och i sidled, men hindrar inte
  tippning i sidled (`0,6·0,95 = 0,57 m > 0,40 m`): spelaren måste förstänga mot både framstam och sidoväggar för att
  klara uppdraget utan spännband.

**Tester:** 813 (+12, 25 testfiler), handräknade och kontrollerade mot sparad författningstext (alla 4 rader i TrF
4 kap. 13 § 1 st; UNECE R55 D/Dc, 4 kap. 13 § 1–2 st och bilaga 1 släpvagnstabell samt saknat D-värde på EAO533;
termisk bromsbelastning kW och MJ; framaxelunderstyrning och telemetri i `stepDrive`; uppdrag 10 löst med 0 band och
underkänt med 6 tippande pallar mitt på flaket).

## 0.24.0 – 2026-11-29

Fördjupad fysik för formsluten lastsäkring (EU-riktlinjerna avsnitt 6.3), drivaxelns grepp vid motorbroms i nedförsbacke, jämviktsfart i uppförsbacke med luftmotstånd samt riktningsberoende kurv- och godsgänser i provkörningen.

**Lastsäkring** (`src/physics/securing.ts`, `src/ui/components/PhysicsPanels.tsx`)

* **Formsluten last utan surrning (EU-riktlinjerna 2014 avsnitt 6.3).** `formFitCapacity` beräknar högsta totalvikt
  `m_t = F_B / ((c − μ)·g)` per riktning och högsta pallvikt `m_p = m_t / (N·k)` vid jämn fördelning mot EN 12642-väggar
  (inklusive taken 5 000 daN framåt och 3 100 daN bakåt för kod L). Vid okänd karossklass eller nyttolast visas
  "kan inte fastställas".
* **Tippning vid provbromsning och provsväng.** `slideForward` och `slideSideways` tar nu även med osäkrade kollin med
  tipprisk (`tips[d]`), även när friktionen ensam skulle ha räckt mot ren glidning.

**Väglag, backe och fordonsdynamik** (`src/physics/road.ts`, `src/ui/components/PhysicsPanels.tsx`)

* **Riktningsberoende godsgäns och tippning framåt.** `cargoDirectionLimit` och `cargoForwardLimit` prövar både glidning
  (`μ·g`) och tippning (`g·b/d`, EN 12195-1 ekv. 3) per riktning. Högt/smalt gods som inte är förstängt framåt tippar
  därmed vid `g·b_fram/d` före glidgränsen `μ·g`.
* **Drivaxelns grepp vid hjälpbroms i nedförsbacke.** `downhillAuxBrakeHold` tar drivaxellasten `N_driv(−θ)` ur
  fysikmotorns kvasistatiska fall (last flyttas framåt i nedförsbacken) och markerar `grepp` när backkraften överstiger
  `μ_väg·N_driv(−θ)·g`, eftersom motorbroms/retarder bara verkar via drivaxeln.
* **Jämviktsfart i uppförsbacke.** `uphillBalanceSpeed` löser kraftbalansen mellan `min(η·P/v, μ_väg·N_driv(θ)·g)` och
  `m·g·(sin θ + C_rr·cos θ) + ½·ρ·C_d·A·v²` upp till fartspärren 90 km/h med motoreffekt och yttermått ur registret.
  Saknas effekt eller mått visas "kan inte fastställas".

**Provkörning** (`src/physics/drive.ts`, `src/ui/App.tsx`, `src/ui/three/Scene3D.tsx`)

* **Asymmetrisk tippgräns och sidoförstängning.** Vänster- och högerkurva använder nu respektive riktnings tippgräns
  (`rolloverLeftAy` / `rolloverRightAy`) och sidogräns för godset (`cargoLeftAy` / `cargoRightAy`), så att gods som står
  förstängt mot t.ex. vänsterväggen inte felaktigt glider i högerkurva medan högerkurvans lägre tippgräns respekteras.
* **Rättelse:** `Escape` under provkörning stoppar nu händelsebubbling så att startmenyn inte öppnas samtidigt som
  provkörningen avslutas.

**Tester:** 801 (+9), handräknade och kontrollerade mot sparad källtext (avsnitt 6.3: kod L 8 498 kg / 472 kg per pall,
kod XL med μ 0,30 = full nyttolast; framåttippning 0,4 g < 0,6 g; motorbroms på is begränsas av avlastad drivaxel;
klätterfart mot kraftbalansen; asymmetrisk kurva och sidoförstängning i `stepDrive`).

## 0.23.0 – 2026-11-29

Kombinerad belastning på osäkrat gods vid samtidig kurva och inbromsning, klarlack på lastbilen, strålkastarkäglor på kväll/natt samt fartberoende synfält i provkörningen.

**Fysik** (`src/physics/drive.ts`)

* **Friktionsellips på osäkrat gods.** Vid samtidig kurva och inbromsning räknas nu den kombinerade belastningen
  `(|a_y| / cargoAy)² + (a_broms / cargoAx)² > 1`. Om summan överstiger 1 glider godset åt den riktning som har störst
  kvot (`left`/`right` eller `forward`), även när varken sidoaccelerationen eller inbromsningen ensam överstiger sin
  gräns.

**Grafik** (`src/ui/three/models.ts`, `src/ui/three/Scene3D.tsx`)

* **Klarlack (`MeshPhysicalMaterial`).** Hyttens lack, skåpets ytterväggar och hyttens rutor använder nu
  `MeshPhysicalMaterial` med klarlacksskikt (`clearcoat`).
* **Strålkastarkäglor på kväll och natt.** Halvtransparenta, svagt nedåtlutade ljuskäglor framför strålkastarna som
  följer både tid på dygnet och väglag: dolda på dagen, svaga på kvällen (0,035; 0,055 i regn/snö) och tydligare på
  natten (0,075; 0,11 i regn/snö). Käglorna döljs under GTAO:s normalpass så att de inte ger falsk AO-skugga.
* **Fartberoende synfält (FOV).** Kameran i provkörningen vidgar synfältet mjukt från 40° upp till 47° med farten och
  återställs till 40° när provkörningen avslutas.

**Tester:** 792 (+1), handräknat. 10 m/s, tan δ = 0,075 (a_y ≈ 1,5 m/s²), broms 0,2 (≈ 1,66 m/s²) med gränser 2,0 m/s²:
glider inte vid enbart kurva eller enbart broms, men glider framåt vid kombinerad kurva och inbromsning.

## 0.22.0 – 2026-11-29

Provkörningens drivaxel följer friktionscirkeln, och gården visar däckmönster, flakgolv, backljus och vägspray.

**Fysik** (`src/physics/drive.ts`)

* **Friktionscirkel på drivaxeln.** Det grepp kurvan redan tar, |a_y| / (μ·g), dras från drivningen och hjälpbromsen:
  μ_eff = μ·√(1 − (a_y / (μ·g))²). a_y är sidoaccelerationen vid stegets början, samma värde som bromsens
  friktionscirkel redan använder. Rakt fram är μ_eff = μ, så de tidigare testerna står kvar.
* **Hjulspinn** när gaspådragets effektkraft överstiger drivaxelns grepp. Det syns i mätaren och lämnar däckspår.

**Grafik**

* Däcken har en procedurmässig bump-karta med längsgående kanaler och tvärgående klackar. Flakgolvet är mörk
  räfflad plywood.
* Strålkastare och sidomarkeringsljus följer tiden på dygnet. Backljusen tänds i backväxeln.
* Nigningen i provkörningen använder samma lastöverföring (kF, kR) och `SAG_DYN` som körningen till vågen, på både
  fram- och bakaxel.
* På våt väg och snö, utom på låg grafiknivå, sprutar 160 partiklar upp bakom drivhjulen när bilen rullar fort,
  spinner eller sladdar. De stiger, bromsas och tonar ut.

**Tester:** 791 (+1), handräknat. 10 m/s, μ 0,5, tan δ = 0,2: 2,365 m/s² rakt fram och 1,331 m/s² i kurvan, med
hjulspinn eftersom 54 kN effektkraft överstiger drivgreppet.

## 0.21.0 – 2026-11-29

Fysik och grafik i provkörningen, enligt uppdraget till efterträdaren.

**Fysik** (`src/physics/drive.ts`)

* **Dynamisk lastöverföring på drivaxeln.** Drivaxelns last är N₀ + k·a_x, där k (`driveLoadPerAx`) kommer ur
  fysikmotorn: drivaxellasten vid 1 m/s² framåt minus den stillastående. Greppgränsen löses analytiskt, så att
  kraften och accelerationen hör ihop.
  * Vid acceleration framåt ökar lasten på drivaxeln och därmed greppet. Om k·μ·g/m är 0,9 eller mer används den
    statiska gränsen, eftersom den analytiska lösningen då inte är stabil.
  * Vid backning används den statiska gränsen. Lastöverföringen räknas inte till bilens fördel.
  * Hjälpbromsen (VEB+) taktas av samma grepp, men inbromsningen avlastar drivaxeln, så gränsen blir lägre än den
    statiska.

**Grafik** (`src/ui/three/Scene3D.tsx`)

* **Medstyrande stödaxel.** Axlar bakom framaxeln med `steered` följer Ackermann under provkörningen:
  δ_stöd = −arctan(((x − L) / L) · tan δ). En axel bakom girningscentrum styr åt motsatt håll.
* **Däckspår vid sladd.** När bilen glider och har rört sig minst 0,35 m sedan förra märket ritas två spår vid
  drivaxelns hjul. Märkena är mörkgrå (#141619, opacitet 0,45) och på snö ljusare (#8c96a2, opacitet 0,55). Högst
  240 märken; de äldsta tas bort.
* **Bromsljus** på hög och ultra. En röd punktljuskälla bakom baklyktorna tänds när baklyktan lyser starkt:
  intensitet 1,2 på dagen och 4,5 på kvällen och natten.

**Tester:** 790 (+1), handräknat. Start från stillastående, μ 0,5, drivlast 10 t, k = 400 kg/(m/s²): 2,383 m/s² utan
lastöverföring och 2,642 m/s² med. Hjälpbroms på is (μ 0,1, 10 m/s) ger lägre retardation när drivaxeln avlastas.

## 0.20.0 – 2026-11-29

Grafik- och fysikförbättringar enligt uppdragsbeskrivningen till efterträdaren. Ägaren bad om att de genomförs.

**Grafik**

* **Asfaltsstruktur:** en bump-karta för kornig asfalt på torrt och vått väglag ger djup i släpljus och
  strålkastare.
* **Vattenpölar på våt asfalt:** en roughness-karta där mörka fläckar blir blanka pölar och resten fuktig, sträv
  asfalt.
* **Planspegel (Ultra):** bilen, lamporna och kajen speglas i våt asfalt, med genomskinlighet 0,22, och i is, med
  0,38.
  * Spegeln har en egen skuggare som blandar in speglingen med genomskinlighet. `Reflector`s standardskuggare
    ritar helt ogenomskinligt, och då hade gården blivit en ren spegel.
  * Spegeln renderas inte om när `scene.overrideMaterial` är satt (GTAO:s normalpass).

**Fysik i provkörningen** (`src/physics/drive.ts`)

* **Friktionscirkeln:** i en kurva får inbromsningen bara det grepp som kurvan lämnar, √((μ·g)² − a_y²). Begär du
  mer blir det sladd.
* **Hjälpbroms (VEB+), tangent B:** bromskraften är min(P_hjälpbroms / v, μ·N_driv·g). Den verkar bara via
  drivaxeln, så på is begränsas den av drivgreppet. Effekten tas ur fordonsprofilen. Är den okänd finns ingen
  hjälpbroms.

**Tester:** 789 (+2), handräknade:

* Inbromsning i kurva: μ 0,5, 10 m/s, tan δ = 0,2, L = 5 m. Det ger a_y = 4,0 m/s², kvar för broms 2,84 m/s², och
  med motstånden ≈ 2,92 m/s².
* VEB+ 327 kW: 0,958 m/s² vid 20 m/s på torr asfalt, och 0,577 m/s² vid 10 m/s på is, där drivgreppet begränsar.

## 0.19.0 – 2026-11-29

Från och med nu är spelet ett **Windows-spel**. Målmaskinen är en bärbar speldator med Ryzen 7 5800H och RTX 3070.

**Provkörning på gården** (P, eller Verktyg → Provkör på gården)

* Du kör själv: W/↑ gas, S/↓/mellanslag broms, A/D styr, R backväxel och Esc avslutar. Kameran följer bilen.
* Realtidsfysiken finns i `src/physics/drive.ts`. Den räknas i delsteg om högst 5 ms.
  * Drivkraften är begränsad av effekt och grepp: η·P/v eller μ·N_driv·g. Drivaxeltrycket kommer ur fysikmotorn.
  * Motstånden är rullmotstånd och luftmotstånd. Frontarean räknas ur registrets bredd × höjd, och C_d = 0,6 är
    uppskattat.
  * Bromsningen är högst μ·g, eftersom ABS antas hålla hjulen vid friktionsgränsen.
  * Svängningen följer en kinematisk cykelmodell med det effektiva axelavståndet ur fysikmotorn: r = v·tan δ / L.
    Om a_y skulle överstiga μ·g blir det sladd, och bilen glider utåt.
* Bedömningarna görs varje steg:
  * Tippning sker vid tippgränsen. Gränsen är den lägsta av appens stela gräns och den valda externa uppskattningen.
  * Hjullyft visas när den externa uppskattningen anger en gräns för det.
  * Osäkrat gods glider i sidled eller framåt, och pallarna rör sig i 3D.
  * Vid krock stannar bilen mot byggnader, stolpar och kajen.
* Mätarna visar fart, växel, sidoacceleration, en stapel för andelen av tippgränsen, acceleration eller
  inbromsning, kurvradie och varningar.
* En målad kurvcirkel med R 16 m och koner ligger bortom vågen.
* Framhjulen styr synligt, och hjul på en lyft axel snurrar inte. Bilen nigar vid inbromsning, kränger illustrativt
  i kurvor (6 °/g om profilen saknar krängvinkel) och välter vid tippgränsen. R börjar om efter en vältning.
* Solens skuggkamera följer bilen, och skåpet visas helt utan genomskärning.

**Grafik**

* **Ultra** ger 8× MSAA, skuggkarta 8192, GTAO med 24 sampel, full anisotrop filtrering och tätare nederbörd. Den
  är standard i Windows-appen när ett eget grafikkort hittas.
* **Tid på dygnet** (N, eller Hjälp → Inställningar):
  * Dag.
  * Kväll: låg varm sol och tända lyktor.
  * Natt: månljus, gatlyktor, kajbelysning och strålkastare på bilen.

  Himlen, omgivningsljuset, dimman och miljöreflektionerna byggs om för varje läge.

**Windows**

* Electron ber om det kraftfulla grafikkortet (`force_high_performance_gpu`), och renderingen stryps inte i
  bakgrunden.
* Inställningarna visar vilket grafikkort som används. Om det är processorns inbyggda grafik förklarar de hur man byter
  till RTX-kortet i Windows. Se `docs/WINDOWS.md`.

**Tester:** 787 (+11): körfysiken mot handräkning (friktionsbegränsad start, is, broms μ·g, kurvradie L/tan δ,
a_y = v²/R, sladd vid μ·g, ordningen gods → hjullyft → tippning, gods framåt vid inbromsning, backväxel,
rattens hastighet) och igenkänning av grafikkort (RTX 3070 Laptop, Ryzens Radeon, SwiftShader).

## 0.18.0 – 2026-11-29

Dynamikdata för CMO123 är införda som **justerbara grundvärden**. Profilen har nu revision 3. Värdena är
uppskattade och inte verifierade för just denna bil (se `docs/FORDON_CMO123.md`).

* **Hjälpbroms VEB+.** Effekten är härledd ur användarens beräkning: 66 km/h vid 2 100 varv och 72 km/h vid
  2 300 varv i 8 % nedförsbacke med 25 t, vilket i appens modell motsvarar 327 och 357 kW.
  * Varvtalet väljs i Dynamikfliken. Grundvärdet är 2 100 varv, eftersom det är det försiktiga valet.
  * Fart som motorbromsen håller visas för 4–10 % nedförsbacke. Över 90 km/h visas "> 90".
* **Tippgräns enligt extern beräkning:**
  * Stödaxel nere: 0,46 g, spann 0,34–0,57.
  * Stödaxel lyft: 0,41 g, spann 0,34–0,54. Första hjulet lyfter vid ≈ 0,40 g, och krängningen blir 10,7° i
    grundfallet.
  * Ett reglage väljer värdet inom spannet, och appen byter automatiskt mellan nere och lyft.
  * Kurvgränserna räknar med det lägsta av det valda värdet och appens stela gräns.
* **Fordonspanelen** visar hjälpbromsen och märker effekten "(uppskattat)". Ursprunget finns i proveniensen för
  varje uppgift.
* **Migrering:** en sparad CMO123-profil får de nya grundvärdena, men egna inmatade värden behålls.

**Tester:** 776 (+2). De härledda effekterna ger tillbaka 66 och 72 km/h. Uppgifterna är inte märkta verifierade.
Spannen är konsekventa och profilen validerar.

## 0.17.0 – 2026-11-29

**Nytt uppdrag: Vinterbacken** (Svår)

* 6 EUR-pallar à 700 kg ska lastas på en gård med packad snö. Utfarten är en 14 % uppförsbacke, och bilen ska kunna
  starta i den utan överlast. Väglaget är en spelpremiss och friktionstalet är uppskattat.
* Lösningen är inte självklar:
  * Med stödaxeln nere klarar bilen högst ungefär 13 %, var lasten än står.
  * Med stödaxeln uppe (dragkraftshjälp) och lasten längst fram klarar den 15,9 %, och A2 får 10,99 t av 11,5 t.
  * Med stödaxeln uppe och lasten längre bak blir drivaxeln överlastad.
* Nytt mål: *Kan starta i 14 % uppförsbacke*. Det räknas med fysikmotorns startförmåga på snö och med de axlar som
  just då är lyfta.
* Uppdraget har eget väglag. Snön syns i scenen och styr greppet vid körningen till vågen. V och väglagsknapparna
  ändrar inte väglaget under uppdraget.

**Gränssnitt**

* Uppdragskorten i menyn visar en kort sammanfattning, så att långa följesedlar inte trycker ut layouten.
* Uppdragsrutan visar väglaget när det inte är torrt.
* I Dynamikfliken visar starträden vilka axlar som är lyfta.

**Prestanda**

* Startförmåga, fordonsdata och de kombinerade hjullasterna räknas bara när Dynamikfliken är öppen. De består av
  bisektioner med många analyser.

**Tester:** 774 (+4).

## 0.16.0 – 2026-11-29

Fysiken kan nu ta emot de fordonsdata som saknas för CMO123. Fram till dess visas "kan inte fastställas".

**Ny sektion Dynamikdata** (Verktyg → Fordon)

Uppgifterna anges från datablad eller mätning och märks "preliminär – manuellt inmatat":

* motorbroms + retarder (kW)
* krängvinkel per g (°/g)
* krängaxelns höjd (mm)
* bromsfördelning per axel (%, t.ex. 40/35/25)

Valideringen kräver att bromsfördelningen summerar till 100 %, att krängvinkeln ligger mellan 0 och 30 °/g och att
krängaxelns höjd ligger mellan 0 och 3 000 mm.

**Dynamikfliken, Fordonsdata**

* **Motorbroms i nedförsbacke:** den fart motorbromsen kan hålla i 4, 6, 8 och 10 % nedförsbacke.
  v = P / (m·g·(sin θ − C_rr·cos θ)). Luftmotståndet räknas inte, så värdet är en nedre gräns.
* **Tippgräns med krängning:** a_y/g = (T/2) / (h + (h − h_r)·R_φ). Den visas bredvid den stela gränsen.
* **Bromsning utan ABS med fast bromsfördelning:** visar den största retardationen innan första axeln låser, och
  vilken axel det blir. Axellasterna tas ur fysikmotorn. Boggins fördelning beror på lasten, så de är inte linjära i
  retardationen, och gränsen söks därför med bisektion. Tester visar att en fördelning efter de dynamiska
  axellasterna ger hela μ·g.

**Tester:** 770 (+7).

## 0.15.0 – 2026-11-29

Djupare fysik.

**Surrning med grimma framåt** (EN 12195-1 ekv. 35)

* Kryssa i *Grimma framåt* och välj grimmans LC enligt etiketten (1 600, 2 000 eller 2 500 daN). Rader som saknar
  stöd framåt får då grimmor i stället för de många överfallssurrningar som annars krävs framåt.
* Grimmans vinklar räknas ur en *antagen* geometri: grimman ligger an mot radens framsida på halva höjden och fästs
  vid golvkanten en radlängd bakåt.
* Beräkningen är konservativ, eftersom friktionen från överfallssurrningen inte räknas med framåt.
* Formeln är kontrollerad mot riktlinjernas båda räkneexempel (7,5 t och 8,2 t). Exempel 1:s överfallssurrning
  (13,7 och 1,7 t) testas också.

**Bromsning i backe** (Dynamikfliken)

* Retardationen blir g·(μ·cos θ ∓ sin θ). Välj plan väg, 8 % uppför, eller 6 eller 10 % nedför.
* Stoppsträckan räknas för varje fart. Om backen är brantare än greppet visas "stannar inte", till exempel på is i
  10 % nedförsbacke.

**Inbromsning i kurva (friktionscirkeln)**

* Kurvan tar a_y = v²/R av greppet, och kvar för inbromsning blir √((μg)² − a_y²).
* Visas för 50 km/h vid R 50 m, 70 km/h vid R 100 m och 80 km/h vid R 200 m. Om kurvan redan tar mer än greppet
  visas "sladd".

**Hjullaster vid samtidig inbromsning och högerkurva** (`combinedWheelLoads`)

* Fysikmotorns kvasistatiska fall med både a_x och a_y, per axel och sida. Det lättast belastade hjulet och
  hjullyft redovisas.
* Fallen påverkar varandra. Sidolasten fördelas efter axlarnas vertikala last, som ändras vid inbromsning, så
  resultatet är inte summan av de separata fallen. Ett test visar det.

**Tester:** 763 (+7).

## 0.14.0 – 2026-11-28

Lastsäkringen har blivit en del av spelet. Uppdragen har fått en instruktör.

**Nytt uppdrag: Säkrad last** (Medel)

* 6 EUR-pallar à 600 kg ska säkras enligt TSFS 2017:25 med högst 6 spännband.
* Förutsättningarna står i följesedeln: skåpet är certifierat enligt EN 12642 kod L, banden har STF 500 daN och
  friktionen är 0,2 utan intyg. De är *spelpremisser*, inte uppgifter om CMO123. Med okänd klass går uppdraget inte
  att klara ("kan inte fastställas").
* Nya mål: *Lasten säkrad enligt TSFS 2017:25* (allt förstängt, hållet av friktion eller surrat, och väggarna klarar
  kraften) och *Högst 6 spännband*.
* Två rader om tre mot framstammen ger 3 + 3 band bakåt, och tvärställda pallar två i bredd ger 2 + 2 + 2. Två
  filer mitt i skåpet kräver 9 band. Står lasten en bit från framstammen krävs 7 band per rad framåt.
* I uppdraget är säkringsinställningarna låsta, och banden räknas som monterade enligt planen.

**Spärrbalk** (fritt läge, Säkringsfliken)

* En spärrbalk direkt bakom sista raden förstänger lasten bakåt.
* Du väljer 1–3 balkar och anger kapaciteten per balk *enligt märkningen*. Appen har inga typvärden, så utan angiven
  kapacitet visas "kan inte fastställas".
* Balkarna ritas i 3D som aluminiumrör mellan sidoväggarna.

**Instruktör**

* Uppdragsrutan visar nästa steg utifrån det första målet som inte är uppfyllt, till exempel att börja lasta, lasta
  resten, titta i åtgärdsförslaget, förstänga mot framstammen eller köra till vågen.
* Den pekar ut vart du ska titta, men ger inte lösningen.

**Körningen till vågen** (PR #1)

* Inbromsningen startar exakt inom tidssteget, så att bilen stannar precis vid målet. Läge och fart följer samma
  acceleration hela vägen.
* Utan drivgrepp står bilen kvar, och Enter hoppar över körningen.
* Bromsljusen lyser vid inbromsning och under vägningen.
* Hjulen på en upplyft axel snurrar inte.

**Övrigt**

* Säkringsfliken räknar surrade kollin som säkrade i sammanfattningen.

**Tester:** 756 (+13): rörelseprofilen vid kort sträcka, farttak och bromsstart mellan bildrutor, och utebliven drivkraft (PR #1), samt Säkrad last (förutsättningar, tre giltiga eller ogiltiga uppställningar med handräknat antal
band, okänd klass ger inte godkänt), instruktören och spärrbalken (förstängning bakåt, kapacitet 2 × 800 daN räcker,
1 × 800 räcker inte, okänd kapacitet).

## 0.13.0 – 2026-11-28

Mer avancerad fysik med lastsäkring enligt föreskrifterna, surrning, väglag och kurvgränser. Spelet har nu väder.

**Lastsäkring enligt TSFS 2017:25** (`src/physics/securing.ts`)

Källorna är sparade i `docs/sources/` och jämförs med koden rad för rad.

* **Förstängning enligt 16 §.** Det *sammanlagda* fria utrymmet längs kedjan till väggen får vara högst 15 cm. Det
  ersätter v0.12:s regel om 3 cm per glipa. Kedjan räknas som kortaste väg.
* **0,6 i sidled vid tipprisk** (8 § allmänt råd).
* Tippningen räknar nu med förskjuten tyngdpunkt, enligt EN 12195-1 ekv. 3.
* **Friktion enligt bilaga 1.**
  * Hela tabellen ur EN 12195-1 finns att välja.
  * Standard är μ = 0,2, som gäller utan intyg.
  * Högre värden märks "kräver intyg".
* **Väggarnas hållfasthet (EN 12642 L/XL, riktlinjerna avsnitt 2.1–2.3).**
  * Kraften från förstängt gods jämförs med väggens provkrav: framstam L 0,4 P upp till 5 000 daN, bakdörrar L
    0,25 P upp till 3 100 daN, och så vidare.
  * Okänd klass, som är standard för CMO123, ger "kan inte fastställas".

**Surrning enligt EN 12195-1** (`src/physics/lashing.ts`)

* Antal överfallssurrningar per tvärgående rad. Glidning räknas med ekv. 10 och tippning med ekv. 16.
* Säkerhetsfaktorer 1,25/1,1. STF väljs mellan 250 och 500 daN, och deformerbart gods ger halverad förspänning.
* Vinkeln räknas ur lastens höjd.
* Kontrollerat mot riktlinjernas räkneexempel: 16,0 t och 2,0 t (ekv. 10), 8,9 t och 8,1 t (ekv. 16) samt 8,2 t
  (ekv. 35).
* Appen förklarar varför överfallssurrning framåt kräver många band, och föreslår förstängning i stället.
* **Banden är monterade enligt planen:**
  * Banden ritas i 3D.
  * Pallarna märks "surrad".
  * Provtesterna och kurvgränsen räknar med banden.

**Väglag och körgränser** (`src/physics/road.ts`)

* Väglagen torr asfalt, våt asfalt, packad snö och is har uppskattade friktionstal.
* **Start i uppförsbacke:** greppet räknas med lastöverföringen ur fysikmotorn.
  * Med stödaxeln nere och uppe, så att dragkraftshjälpen syns. Appen visar om drivaxeln då blir överlastad.
  * Om framaxeln avlastas helt i en brant backe redovisas det som gräns.
* **Stoppsträcka** vid 30–80 km/h.
* **Högsta fart i kurva** för R 25–200 m. Den styrs av sladd, tippning eller osäkrat gods.
* Körningen till vågen använder väglagets grepp för start och inbromsning.

**Spelet och 3D**

* **Provsväng 0,5 g** (tangent K): osäkrade pallar glider i sidled och skåpet kränger.
* **Spännband i 3D:** blå band över varje rad, med spärrhandtag.
* **Väder efter väglaget** (tangent V):
  * Våt asfalt blir mörk och blank, och det regnar.
  * Packad snö ger snötäckt gård och snöfall.
  * Is blir blankt.
  * Ingen nederbörd på låg grafiknivå.
* Säkringsfliken visar vägglasten per riktning, friktionen enligt bilaga 1, karossklass och bandplan.
  Dynamikfliken visar väglag, start i backe, stoppsträcka och kurvgränser.

**Tester:** 743 (+43): lastsäkring mot TSFS (förstängning 15 cm, kortaste kedja, tippning 0,6, förskjuten
tyngdpunkt, väggarnas provkrav och hela tabell 1), surrning mot riktlinjernas exempel, väglag och kurvgränser mot
handräkning samt källtextkontroll.

## 0.12.0 – 2026-11-28

Förfinat gränssnitt och mer avancerad fysik.

**Fysik**
* **Lastsäkring (förenklad)** (`src/physics/securing.ts`):
  * Kraven är 0,8 × lastens vikt framåt och 0,5 bakåt och åt sidorna (Transportstyrelsen, *Lasta lagligt* 2026,
    TSFS 2017:25).
  * Kontrollen görs per pall och riktning. En pall är *blockerad* om den står mot väggen eller mot en annan
    blockerad pall, med högst 3 cm glipa och minst 5 cm överlapp. Annars hålls den av *friktionen* om friktionstalet
    räcker, och i övriga fall *kräver den lastsäkring*.
  * Friktionstalet är ett tydligt märkt antagande som du väljer: 0,2/0,3/0,45/0,6.
  * Tippning räknas som stel kropp: pallen tippar om kravet × tyngdpunktshöjden är större än halva fotavtrycket.
  * Väggarnas och bakdörrarnas hållfasthet är okänd och redovisas därför inte som godkänd.
* **Provbromsa 0,8 g:** osäkrade pallar glider fram till närmaste stöd i 3D. Det är en illustration, och
  framvagnen nigar.
* **Lastsäkring i 3D** (tangent L): en bricka på varje pall visar ✔ blockerad, eller ! och riktning när pallen kräver
  säkring.
* **Tippgräns i kurva** (`src/physics/stability.ts`):
  * Den sidoacceleration då första hjulsidan avlastas helt, ur fysikmotorns hjullaster för stel kropp.
  * Den räknas exakt ur två lösningar, eftersom hjullasterna är linjära i sidoaccelerationen. Den kritiska axeln
    redovisas.
  * Värdet är en övre gräns: fjädring och däck sänker den verkliga tippgränsen.
* **Axeltryck vid inbromsning** 0,3/0,5/0,8 g, och tyngdpunktens höjd för ekipaget och lasten.

**Gränssnitt**
* **Verktygsraden** har grupper och egna SVG-ikoner i stället för emoji. Menyerna **Verktyg** (planer, fordon och
  vägning, vågen, provbromsning) och **Arkiv** (spara, öppna, exportera, importera, radera) är rullgardiner som går
  att styra med tangentbordet.
* **Detaljpanelen har flikar:** Status, Axlar, Säkring, Dynamik, Lossning, Gods och Regler. En färgprick visar
  status, och vald flik sparas.
* **Notiser staplas.** De har typ (info, klart, varning, fel), en nedräkningslinje och ligger ovanpå utan att flytta
  panelerna.
* **Statusraden** visar risken vid vägning.
* **Uppdragsmenyn** har en framstegsrad, och klarade uppdrag markeras.
* **Resultatet** räknar upp poängen.
* **Laddningsskärmen** har en snurra.

**Tester:** 700 (+13): tippgräns mot handräkning (tom CMO123: g·1,83/(2·1,0) = 0,915 g, A2 först), kontroll att den
inre hjulsidan är 0 vid gränsen, lastöverföring vid inbromsning, samt blockeringskedjor, glipor, friktion, tippning
och provbromsning.

## 0.11.0 – 2026-11-28

Bättre fysik och grafik.

**Fysik**
* **Längsdynamik vid körning till vågen** (`src/physics/longitudinal.ts`):
  * Accelerationen begränsas av motoreffekten ur registret (CMO123 345 kW, EAO533 382 kW) och av friktionen på
    drivaxeln, med lastens verkliga drivaxeltryck.
  * Rullmotståndet räknas in. Tyngre last ger långsammare acceleration.
  * Bilen bromsar in och stannar exakt med varje axel på vågen.
  * Verkningsgrad, friktionstal och rullmotstånd är *uppskattade* typvärden och används bara för körningen,
    aldrig för laglighetsbedömningen.
* **Lastöverföring vid acceleration och inbromsning:** fysikmotorns kvasistatiska fall ger axeltrycket under
  körningen. En ruta visar fart, acceleration och *dynamiskt* axeltryck. Exempel: framaxeln ökar från 8 420 till
  9 560 kg vid inbromsning med 1,8 m/s². Gränserna gäller statisk last, och det står i rutan.
* **Fjädringen** är en dämpad svängning, så den ger efterfjädring när lasten ändras och nigning vid inbromsning.
* **Krängning** i sidled kommer ur fysikmotorns vänster- och högerlaster.
* Fjädringsvägarna är fortfarande illustrativa.

**Grafik**
* **Atmosfärisk himmel** (Rayleigh- och Mie-spridning). Solen står i samma riktning som solljuset, och
  miljöreflektionerna i lack, glas och metall kommer från samma himmel.
* **Grafiknivå** (Hjälp → Inställningar):
  * *Hög:* skuggkarta 4096, ambient occlusion (GTAO), svag glöd i lampor och kantutjämning med MSAA.
  * *Medel:* skuggor.
  * *Låg:* utan skuggor.
* Datorer utan grafikkort (programvarurendering) får automatiskt högst medelnivå.
* Skyltar och markörer ritas efter efterbehandlingen, så att de är skarpa.

**Uppdrag:** godset i "Fullt flak" står nu blandat på kajen, så det går inte att lasta i tur och ordning.

**Tester:** 687 (+6) för längsdynamiken: effekt- och friktionsbegränsning mot handräkning, att bilen stannar exakt
vid målet, och en triangelprofil mot analytisk lösning.

## 0.10.0 – 2026-11-28

Mer realism: lastning bakifrån vid kaj, kontrollvägning och överlastavgift enligt lag.

**Lastning som i verkligheten**
* Bilen står **backad mot en lastkaj** med skärmtak, kajbuffertar och lastbrygga. Bakdörrarna är uppslagna 270°.
* En **elektrisk pallyft** kör varje pall från kajen över bryggan och in i skåpet. Pallen står kvar tills
  pallyften hämtar den, och målet markeras där du pekar.
* **Åtkomstregel** (`src/game/access.ts`): en pall kan bara placeras eller tas ut där den har fri väg från en
  öppning, så lasten byggs framifrån och bakåt.
  * Korridoren visas blå eller röd, hindren markeras och meddelandet säger vad som står i vägen.
  * ★ Bästa plats, Längst fram och Lasta allt följer också regeln.
* **Karossens öppningar i fordonsprofilen:**
  * CMO123: öppningsbar vänstersida (verifierad), bakdörrar (antagna).
  * EAO533: bakgavellyft (preliminär), sidan okänd.
* **Fysisk lossning per stopp:** stoppets pallar måste kunna tas ut genom stoppets öppning utan att annat flyttas.
  Det ersätter den tidigare förenklade ordningskontrollen.
* **Nytt uppdrag "Kund utan kaj":** stopp 1 lossas med truck genom CMO123:s öppningsbara vänstersida och godset står
  blandat på kajen.
* **Fritt läge:** välj *Pallyft bakifrån*, *Bak + öppningsbar sida* eller *Fri placering*.

**Kontrollvägning – "vågen säger ifrån"**
* **Kör iväg** stänger dörrarna. Bilen kör till en **axelvåg** och vägs axel för axel, med en LED-tavla och ljud.
  Enter, mellanslag eller klick hoppar till resultatet.
* **Verkligheten är ett stickprov** inom fordonsdatans dokumenterade osäkerheter, med samma modell som
  osäkerhetsbanden (`perturbedSolve`). Vågen kan därför visa något annat än beräkningen.
* **Risk vid vägning** visas i uppdragsrutan och statuskortet. Den är andelen Monte Carlo-stickprov med överlast.
* **Överlast vid vägningen underkänner uppdraget.** Resultatet visar vägt mot beräknat och
  **överlastavgift enligt lag (1972:435)** med uträkning:
  * 1 000 kg avdrag per axel, alltså 2 000 kg för en boggi enligt förarbetena.
  * Grundbelopp 2 000 kr och en progressiv taxa.
  * Bruttovikten fördelas per axel med 500 kg avdrag, och det högsta beloppet tas ut (5 §).
  * Lagtext och förarbeten finns sparade i `docs/sources/`.
* **Till vågen** i fritt läge gör samma simulerade vägning.
* "Fullt flak" fick nya vikter (6 × 1 200 + 12 × 400 kg). Med de gamla vikterna gav även den bästa lösningen 21 %
  risk vid vägning.

**Grafik**
* **Lastbilen byggs ur registermåtten:**
  * längd, bredd och höjd
  * axlar och bakre överhäng
  * främre överhäng (beräknat)
  * hjulens diameter, beräknad ur däckdimensionerna
  * dubbelmontage och spårvidd
* **Skåp med automatisk genomskärning:** väggen mot kameran och taket ovanifrån blir genomskinliga. Det finns
  innerbelysning, låsstänger, markeringsljus, underkörningsskydd, tank och stänklappar.
* **EUR-pallar** av brädor och klossar med inplastade kartonger och pallettiketter (vikt, stopp, streckkod).
* **Miljö:** dagsljus med mjuka skuggor, miljöreflektioner, betong och asfalt, pallställ, belysning och en vy
  **Från kajen** in i skåpet. Alla texturer genereras i koden.
* **Fjädringen** är illustrativ: framaxeln sjunker med lasten och boggins luftfjädring nivåreglerar efter en kort
  dykning.
* **Rättat:** 3D-scenen var spegelvänd, så vänster sida ritades till höger. Vänster sida är nu där den ska vara.

**Regler och beräkningar**
* **Samlad dom:** en *känd* teknisk gräns som är nära ger nu "Nära gräns". Tidigare kunde beskedet vara grönt
  trots till exempel A1 8 934 kg mot registrets 9 000 kg och 30 % risk vid vägning.
* `analyze()` redovisar `overRisk`.

**Tester:** 681 (+36): åtkomstregler (12), vägning och överlastavgift mot handräkning (17), uppdrag (17), 3D-modellens
mått ur registret (5).

## 0.9.0 – 2026-11-28

Endast 3D, uppdrag med poäng, och en Windows-app.

**Spelet**
* **Bara 3D.** Scenen fyller fönstret och HUD:en ligger ovanpå. Sidovyn, vyn ovanifrån och kapacitetsdiagrammet
  i 2D är borttagna.
* **Startmeny** med sex uppdrag, från lätt till svårt, och fritt läge med alla planeringsverktyg.
* **Uppdrag:** följesedel, mål som bockas av live, klocka, antal drag och **Kör iväg** (Enter). Lastbilen kör iväg
  och resultatet visas med poäng, 1–3 stjärnor och bästa resultat. Hjälp kostar poäng. Uppdragen använder den
  inbyggda fordonsprofilen.
* **Kapacitetszoner:** när en pall lyfts visar golvet var dess mitt kan stå utan att någon känd gräns överskrids.
  Grönt betyder ja, rött nej och lila att det inte kan fastställas.
* **Ny scen:**
  * kaj i flakhöjd med kantlist och bryggplåtar, och ett lager i bakgrunden
  * detaljerad lastbil
  * vikt och lossningsstopp på varje pall, och godsfärg efter vikt
  * lastens tyngdpunkt som en orange kula
  * mjuk fjädring och mjuka kameraövergångar
  * infoskylt över pallen under muspekaren
* **PC-kontroller:**
  * kameravinkel med 1–4, rotation med Q/E och zoom med +/−
  * Tab väljer nästa pall på kajen, F ställer den längst fram och B på bästa plats
  * D visar eller döljer detaljpanelen, F1 öppnar hjälpen och Esc menyn
  * helskärmsknapp
* **Ljudeffekter** syntetiseras med Web Audio och kan stängas av.

**Windows**
* `desktop/`: Electron-app som laddar enfilsbygget i ett eget fönster, sandlådat och helt utan nätverksanrop.
* Arbetsflödet *Windows-app* bygger en portabel .exe och ett installationsprogram på `windows-latest`. Vid tagg
  `v*` blir de en GitHub-release.
* Se [docs/WINDOWS.md](docs/WINDOWS.md).

**Motor och tester**
* `src/game/missions.ts`: uppdrag, mål, poäng och rekord som ren logik.
* 15 nya tester (645 totalt):
  * varje uppdrag är lösbart med samma fysik och regler
  * målen bryts i rätt fall, till exempel tunga pallar längst bak, stopp i fel ordning och för lite last på BK2
  * laglighet som inte kan fastställas ger aldrig godkänt
  * poängformeln jämförs med handräknade värden
* Reducern har fått åtgärden `reset` för byte mellan uppdrag och fritt läge utan ångrahistorik.

## 0.8.0 – 2026-11-28

Början på 3D-spelet.

* **3D-läge** (three.js 0.170) som alternativ till 2D: lastbil, flak, hjul och lastkaj. Välj med knappen
  2D/3D. Valet sparas.
* **Dra och släpp i 3D** med mus och finger, från kajen till flaket och tillbaka. Samma magnet, kollisionskontroll
  och fysik som 2D. Dubbeltryck roterar.
* **Axeltryck vid hjulen** i 3D med statusfärg. Flaket sjunker synligt med lasten. Det är en visuell överdrift och
  ingen beräknad fjädring.
* **Kameror:** snett, sida, bak, ovanifrån, plus fri orbit och zoom.
* 3D-koden laddas först vid behov, så 2D startar lika snabbt.
* Spelplan i [docs/SPEL_3D.md](docs/SPEL_3D.md).

## 0.7.0 – 2026-11-28

Förfinad och optimerad.

**Prestanda**
* Regelutvärderingen använder ingen Intl-formatering i den varma loopen: 32 → 24 µs per utvärdering.
* Kapacitetskurvan beräknar lutningar direkt ur fysiklösningen och verifierar i 2 punkter i stället för 4:
  17,3 → 6,4 ms, med samma resultat (handberäknade tester oförändrade).
* Det som räknas om vid släpp (Monte Carlo, kapacitet, åtgärd) gick från cirka 30 till 13 ms. Kapacitet,
  åtgärd, lossning och lyftinfo räknas med låg prioritet (`useDeferredValue`), så att pallen och HUD:en ritas
  först, och räknas inte om under dragning.
* **Buggfix:** lyftinformationen räknades om vid varje rendering, även under dragning, eftersom den hade en ny
  array som beroende.
* Optimeraren hoppar över osäkerhetsband för kandidater: 29 → 13 ms.

**Spelkänsla och arbetsflöde**
* **Magnet efter pekare:** 12 cm med finger (tidigare 3 cm, under 2 px på iPad), 4 cm med mus.
* **Bästa plats:** tryck på en pall på kajen och välj ★ Bästa plats. Appen prövar kompakta lägen i båda
  orienteringarna och väljer det med störst marginal. Finns ingen tillåten plats sägs det.
* **Dubbeltryck** på en pall roterar den 90°. **Delete/Backspace** lossar markerad pall till kajen.
* Grön kontur när pallen kan släppas, röd vid kollision.
* Verktygsrad för pall på kajen: bästa plats, längst fram, vikt ±50 kg, ta bort.
* 4 nya tester (630 totalt).

## 0.6.0 – 2026-11-28

Spelupplägg – enklare yta, samma djup.

* **Scen:** sidovy och lastplan sitter ihop i en scen, linjerade i samma skala. Sidovyn visar axeltrycken som
  HUD-skyltar vid hjulen, färgade efter status, och karossen sjunker illustrativt med lasten.
* **Lastkaj:** olastade kollin står på en kaj under flaket. Dra upp på flaket för att lasta och tillbaka för att
  lossa. HUD:en räknar om medan du drar. Kajen har knapparna "Till kajen" (N pallar à X kg), "Lasta allt på
  kajen" och "Töm flaket".
* **Uppdragskort:** ett besked (✔ / ! / ✖ / ?), varför (gräns, värde, överskridande, utan dubbletter), en mätare
  för marginalen till närmaste gräns, och åtgärd med ett tryck.
* **HUD-raden** blinkar när en status ändras, och mobilen vibrerar vid ny överlast där det stöds.
* **Detaljer i utfällbara sektioner:** axeltryck i detalj, lossningsförlopp, godslista och snabbåtgärder,
  nyckeltal, alla kontroller och källor, broms och lutning. Läget minns.
* **Fyra flikar:** Lasta, Planer, Fordon & vägning (kalibreringen ingår), Info.
* Dragning hanteras av hela ritytan, så att pekaren inte tappas mellan kaj och flak.

## 0.5.0 – 2026-11-28

CMO123 är standardfordon.

* **CMO123 (Volvo FM 62TR 6×2, 2021)** har lagts till och är nu standardfordon. Registeruppgifterna är
  verifierade (fram 9 000 kg, boggi 19 000 kg, dubbelmontage och vägvänlig fjädring, vilket ger 19 t boggi och
  28 t brutto på BK1). Tomvikt per axel är härledd ur användarens två vägningar 2026-11-26. EAO533 finns kvar.
* **Lastberoende boggifördelning på hela boggilasten** ("total"-basis): lösaren fördelar nu hela grupplasten
  efter tabellen, med en självbalanserande restterm så att uppmätt tomvikt återskapas exakt. Tidigare delades
  bara tillskottet.
* **Vägning av hel axelgrupp** i kalibreringen (t.ex. boggin på en våg). De två vägningarna av CMO123 finns
  inlagda för jämförelse.
* **Åtgärdsförslag:** när lasten inte kan flyttas föreslås hur mycket av bakersta raden som ska lämnas kvar
  (CMO123, 18 pallar: 591 kg).
* Tjänstevikt (register) och modellens tomvikt (summan av axlarna) hålls isär och får skilja sig åt.
* Osäkerhetsband för tabellmodellen (förskjutning ± osäkerhet).
* Engångsbyte till CMO123 som standardfordon. Sparade scenarier påverkas inte.
* 6 nya tester (626 totalt).

## 0.4.0 – 2026-11-28

Verifierade fordonsuppgifter och åtgärdsförslag.

* **EAO533:** vikter, tekniska gränser (framaxel **8 000 kg**, bakboggi 19 000 kg), axelavstånd, mått och
  kopplingsvikter är verifierade mot Transportstyrelsen (kontrollerade av användaren 2026-11-27). Scanias
  modellvärden A2 11 500 kg och A3 7 500 kg är markerade som preliminära gränser. Chassinummer, påbyggnad och
  drivlina är tillagda.
* **Konsekvens:** pallarna mot framstammen ger 1 296 kg teknisk överlast på framaxeln. Simulatorn visar detta
  tydligt.
* **Åtgärdsförslag:** visar hur långt hela lasten måste eller kan flyttas (t.ex. 59–112 cm bakåt), rekommenderar
  läget med störst marginal och flyttar lasten med ett tryck. Det visar också vad som krävs om framstammen sitter
  längre fram än antaget, och föreslår avlastning när bruttovikten är problemet.
* **Systematisk osäkerhet:** felet i framstammens läge flyttar hela lasten i Monte Carlo-analysen (tidigare
  hanterades bara oberoende fel per kolli).
* Axeltrycksraden visar den gräns som gäller (lägsta av juridisk och känd teknisk), till exempel "av 8 t (tekn.)",
  och "Teknisk överlast".
* Lossningsförloppet rapporterar även teknisk överlast.
* Optimeraren visar bara planer utan överlast när sådana finns. Den hittar till exempel planen med den ensamma
  pallen mot framstammen (A1 7 648 kg).
* Kontrolltabellen visar källan för tekniska gränser och flaggar gränser som inte kommer från registret.
* **Profilrevision och migrering:** sparade fordonsprofiler från äldre versioner ersätts av den nya inbyggda
  profilen. Egna inmatningar och uppmätta värden följer med, utom där registret nu har en verifierad uppgift. Ett
  meddelande visas när det sker.
* 14 nya tester (620 totalt).

## 0.3.0 – 2026-11-28

Planering inför och under körning.

* **Ledig lastkapacitet längs flaket:** ett diagram under vyn ovanifrån visar hur många kg till som ryms på varje
  position och vilken gräns som begränsar där (zoner). Värdet för vald pall visas i diagrammet, och alla värden
  finns i en tabellvy. Den linjära gränsen verifieras mot det fullständiga regelverket med intervallhalvering.
* **Lossningsförlopp:** axeltryck, boggi och brutto efter varje stopp, varning om överlast mitt i rundan, och
  besked om när stödaxeln kan lyftas lagligt. Stoppnummer visas på pallarna och ställs in i verktygsraden.
* **Snabbåtgärder:** fyll flaket med N pallar (längs- eller tvärgående, med kontroll av högsta antal), samma vikt
  på alla, fördela totalvikt från följesedeln, numrera stopp rad för rad bakifrån.
* **Rättelse:** bruttoviktens osäkerhetsband är nu ett 95 %-intervall (±592 kg i grundscenariot) i stället för
  linjärt summerat värsta fall (±1 134 kg). Det är konsekvent med axlarnas band.
* Radpackningen är flyttad till `src/cargo/packing.ts` och används av både optimeraren och snabbfyllningen.
* 16 nya tester med handberäknade värden (606 totalt).

## 0.2.0 – 2026-11-27

Gränssnittet är anpassat för iPad och pekskärm.

* **Axeltrycksrad som alltid syns:** A1, A2, A3, boggi och brutto mot gräns, med färg och stapel. Den ligger kvar
  överst när du rullar och uppdateras medan du drar.
* **Statusfältet säger vad som avgör statusen,** till exempel "Bruttovikt 24 785 kg av 25 000 kg (marginal 215 kg,
  men osäkerhetsbandet når 25 919 kg)". Det säger också vilka tekniska uppgifter som saknas.
* **Verktygsrad för vald pall** direkt under vyn ovanifrån: finjustering i 1, 5 eller 10 cm, vikt ±50 kg, rotera,
  kopiera, lossa och ta bort (med bekräftelse).
* **Positionsvisning under dragning** (cm från framstam och vänster vägg). Den visar också kollision innan du
  släpper.
* **Tangentbord:** piltangenter flyttar 1 cm (Shift: 10 cm), Esc avmarkerar.
* Rotation som kolliderar provar samma mittpunkt, därefter närmaste lediga plats.
* Två kolumner från 960 px bredd (iPad i liggläge) och kompaktare topprad.
* Inbyggda dialogrutor (prompt, confirm, alert) är ersatta med fält och knappar i sidan.
* `npm run build:single` bygger hela appen som en enda HTML-fil.

## 0.1.1 – 2026-11-27

Viktreglerna är verifierade mot primärkällan.

* Regeldata är verifierade mot Trafikförordning (1998:1276) i lydelse t.o.m. SFS 2026:1052 (riksdagen.se).
  Ett utdrag är sparat i `docs/sources/`.
* **Rättelse:** treaxligt motorfordon i BK1 får 28 t med villkor (tidigare felaktigt 26 t).
* **Rättelse:** villkorets alternativ 2 kräver dubbelmonterade hjul *och* att ingen axel överstiger 9,5 t
  (tidigare räckte drivaxel ≤ 9,5 t). Det var en för generös tolkning.
* Fullständiga bruttoviktstabeller för bilaga 1–4, BK3-formeln över 22 m och släpvagnstabellen (förberedd).
* Kompletterade boggi- och trippelaxelvärden (BK2/BK3 1,0–1,3 m, alla trippelintervall).
* Gräns efter axelantal per bärighetsklass: bilaga 1 och 2 har sådana gränser, bilaga 3 och 4 har inte det.
  Med upplyft axel räknas konservativt bara axlarna i marken.
* Nytt test som jämför varje tabellrad med den sparade författningstexten.
* EAO533: "Scania R-Series, lastbil, tvåhjulsdrift" bekräftat via car.info.

## 0.1.0 – 2026-11-27

Första versionen.

* Fysikmotor: statisk jämvikt för stel enhet, gruppmodell med fast eller lastberoende boggifördelning
  (fixpunktsiteration), elastisk modell med aktiv mängd, upplyft axel och lastöverföring, lateral fördelning,
  kvasistatiska fall (lutning/acceleration, förberett), validering av indata och flaggning av fysikaliskt orimliga
  fall.
* Osäkerhetsanalys: ytterlägen för boggiandel och Monte Carlo med fast frö.
* Svenska viktregler: axel-, boggi- och trippelaxeltryck, bruttoviktstabell (delvis) och gräns per axelantal för
  BK1–BK4. Varje regel har källa och verifieringsstatus. Tre-värd logik för villkor. Juridiska och tekniska gränser
  hålls isär.
* Fordonsdatabas: schema med proveniens per fält. EAO533 med preliminära data. Förberedda registreringsnummer:
  CMO123, EJM75C, TUN52A, RJW454, DNL393, AFG089.
* Gods: palltyper (EUR, FIN, industri, halv-, kvartspall), kollin, rotation, stapling, kollisionskontroll i 3D.
* Lastoptimering med fyra målprofiler och för- och nackdelar för varje plan.
* Kalibrering: mätningar, jämförelse, viktade parameterförslag och tillförlitlighetsgrad.
* Gränssnitt: dark mode, vy ovanifrån och sidovy (skalenliga), dra-och-släpp med mus och pekskärm, axeltrycksmätare
  med osäkerhetsband, ångra/gör om, spara och öppna scenarier, PWA.
