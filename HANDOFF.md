# Överlämning – Lastsimulator (v2.16.4, 2026-12-06)

Det här dokumentet är till den AI eller utvecklare som tar över, just nu Gemini. Det samlar beslut och arbetssätt
som inte syns i koden. Läs också `README.md`, `CHANGELOG.md` och `docs/`.

## Vad projektet är

* Ett **Windows-spel i 3D** för lastplanering, axeltryck, kontrollvägning, lastsäkring, provkörning, **fyra svenska 3D-rutter** (*Från kaj till kund* 3,4 km, *Vinterfjället* 3,8 km, *E4 Fjärrexpressen* 4,5 km och *Norrlands Timmer- & Gruvled* 4,2 km) med väghändelser, väderfronter, 2D-minikarta, **Frakttavla**, **Flotta & Verkstad** (däckslitage in i NASA TN D-2056 vattenplaning + HVO100/Bio-LNG) och **digital färdskrivare / Eco-Coach** med svenska tunga lastbilar och 34,5 m / 74 t HCT-fordonståg.
* Spelet bygger på en verklig fysikmotor och verifierade svenska regler.
* Sedan **v2.16.0–v2.16.4** fungerar detta repo även som **enda sanningskälla (`@stls/core` + `ue5Bridge.ts`)** för den separata Windows-exklusiva **Unreal Engine 5.8**-versionen i det privata systerrepot `swedish-truck-load-simulator-ue5` (via `src/engine/`, `npm run build:core` och `npm run export:ue5`).
* Standardfordonet är **CMO123**: en Volvo FM 6×2 med lyftbar stödaxel och isolerat skåp med öppningsbar
  vänstersida. **EAO533** (Scania R520 6×2*4) samt antagen typdragbil **TYP6X4** (6×4 tandem med skjutbar vändskiva för semitrailer/HCT, uttryckligen `estimated` – ej registrerat fordon) finns också. Sedan v2.7.0–v2.15.0 kan användaren även skapa, redigera, duplicera och radera egna fordonsprofiler (`4×2`, `6×2/6×2*4`, `6×4` skåpbil eller `6×4` dragbil), **egna dragstångssläp** (`2-axlig centralaxelkärra`, `4-axligt 2+2 fullsläp`, `5-axligt 2+3 BK4-fullsläp` med live 2D-sidoprofil och UNECE R55 dragögla `D`/`Dc`/`V`/`S`), **egna påhängsvagnar & B-dubbel-links** (`3-axlig 13,6 m`, `2-axlig ~10,5 m city-semi`, `3-axlig 7,8 m B-dubbel-link` med live 2D-sidoprofil, TrF 4 kap. 17/17 f § & TSFS 2025:17-kontroller och ärlig hybrid-proveniens) via registreringsbevis-guider med strikt proveniens, **automatiskt fördela gods över hela ekipaget (Bil + Släp / HCT S1 + S2 / L1 + S2)** med kopplingskaskad bakifrån och framåt samt stöd för **2-zons termovägg och dubbeldäck (Plan 2)**, se interaktivt **Lastdiagram (lastkapacitetskurva i SVG)** och **Snabbjämförelse (Före / Efter)** direkt i *Axlar*-fliken, följa **kopplat hel-ekipage lossningsförlopp** (inkl. `S`/`U`, drivaxelandel och gemensam 3D-stoppförhandsgranskning), använda **lastsäkrings-jämföraren** (*"Så kan du minska antalet band"* med 1-klicks `Använd` och hel-ekipage bandöversikt), analysera **hel-ekipagedynamik för 64–74 t fordonståg** (inkl. 2-axlig dolly `D1`, totalt vägslitage ESAL och släp-skvalp), **importera/exportera fraktsedlar (CSV & direkt Excel-inklistring inkl. `Enhet`-rundresa)**, spara och **redigera egna återanvändbara godsmallar** (i kajväljaren och **1-klicks Åkeribackup** Windows ↔ iPad), logga och exportera/importera vågprotokoll (`groupReadings`) samt skriva ut kompletta grafiska A4-lastblad (med kompakta lastdiagram för dragbil, släp och HCT-enheter) och `.txt`-beräkningsbesked med **hel-ekipage lastsäkring (TSFS 2017:25) och hel-ekipage lossningsförlopp**.
* **Målmaskiner** är dels en bärbar Windows-dator med AMD Ryzen 7 5800H och NVIDIA RTX 3070 Laptop GPU (även målmiljö för det separata UE 5.8-repot), dels
  ägarens **iPad Pro 13" (M5)** via PWA / Safari (återaktiverat med fullt multitouch-stöd och GitHub Pages i v0.27 på
  ägarens begäran).
* Ägaren skriver på svenska. Svara, dokumentera och skriv commit-meddelanden på svenska.

## Teknik

| Del | Teknik |
| --- | --- |
| Gränssnitt | React 18, TypeScript (strict), **Vite 8.4** (Rolldown, modulär `codeSplitting` för PWA + singelfil för Electron), modulär UI-struktur (`App.tsx`, `TopBar.tsx`, `AppModals.tsx`, `SecuringPanel.tsx`, `LoadCapacityChart.tsx`, `LoadComparisonCard.tsx`, `UnloadingPanel.tsx`, `VehicleBuilderForm.tsx`, `TrailerBuilderForm.tsx`, `SemiBuilderForm.tsx`, `TrailerProfilesPanel.tsx`, `TrailerSideProfileSvg.tsx`, `SemiSideProfileSvg.tsx`, `OptimizerPanel.tsx`, `TrainOptimizerView.tsx`, `OrderImportModal.tsx`, `CargoPresetsBar.tsx`, `PrintLoadSheet.tsx`, `CalibrationPanel.tsx`, `useVehicleStore.ts`, `useScenarioPersistence.ts`, `useKeyboardShortcuts.ts`) |
| 3D & PBR-rendering | three.js 0.170, `postprocessing` 6.39 & `n8ao` 2.1: `src/rendering/` (`GraphicsConfig`, `LightingRig`, `PostProcessingPipeline`, `MaterialLibrary`, `AsphaltMaterial`, `SceneController`) samt `src/ui/three/` (`Scene3D.tsx` med persistent WebGL-motor, `dockRig.ts`, `perfMonitor.ts`, `dockPointerController.ts`, `forkliftController.ts`, `driveSessionController.ts` + `driveSessionInput/Camera/Sync/Route/Visuals.ts`, `DriveHudOverlay.tsx`, `useDriveControlsState.ts`, `cameraConfig.ts`, `models.ts` barrel → `modelUtils/truckModel/trailerModels/cargoModels/yardModel.ts` + `roadMesh.ts` med `InstancedMesh` + `mergeStaticMeshes`, `trafficMesh.ts`, `textures.ts`) |
| Fysik, regler & UE5-kärna | Rena TS-moduler i `src/physics`, `src/regulations`, `src/vehicles`, `src/cargo`, `src/optimizer`, `src/state`, `src/calibration`, `src/game`, `src/engine/` (`protocol.ts`, `headlessSession.ts`, `index.ts` → `dist-core/stls-core.{js,cjs}` + `ue5-fixtures/`), `src/ui/ue5Bridge.ts`, `src/analysis.ts`, `src/capacity.ts`, `src/comparison.ts`, `src/trainUnloading.ts`, `src/trailerUnit.ts`, `src/report.ts` |
| Tester & Lint | **Vitest 5.1**: `npm test`, **1 362 tester (72 testfiler)**, alla gröna i v2.16.3; **ESLint 10** (`eslint-plugin-react-hooks`, `npm run lint`) |
| Windows-app | **Electron 45.5** + **electron-builder 26.18** i `desktop/`, byggs av GitHub Actions `.github/workflows/windows.yml` (Node 24 actions; portabel `.exe` + installation; separat `release`-jobb enbart vid `v*`-tagg) |
| UE 5.8 Windows | Separat privat systerrepo `swedish-truck-load-simulator-ue5` (UE 5.8, DX12, inbyggd Chromium V8 120 Hz + valfri Puerts, `StlsSimPlugin`, 4 svenska 3D-rutter, realtidsljud/MetaSounds, Niagara-väder, gaffeltruck & ratt-FFB), synkas med `npm run export:ue5` / `Scripts/sync-core.ps1` |
| iPad / PWA | `vite-plugin-pwa 2.0`, PNG-hemskärmsikoner (`180/192/512 px`), `.github/workflows/pages.yml` (Node 24 actions) kör typkontroll, lint och tester före GitHub Pages-publicering (live: <https://johanjohansson790-droid.github.io/swedish-truck-load-simulator/>). Vid tillfälligt `503` i `deploy-pages`: kör om jobbet. |
| CI | `.github/workflows/ci.yml` kör typkontroll, ESLint, tester, webb- och enfilsbygge (`permissions: contents: read`, Node ≥ 22, Node 24-actions `checkout@v6`/`setup-node@v6`/`upload-artifact@v6`/`download-artifact@v7`) |

**Kommandon:**

* `npm ci`
* `npx tsc --noEmit`
* `npm run lint`
* `npm test`
* `npm run build`
* `npm run build:single` bygger den fristående HTML-filen som Windows-appen laddar.
* `npm run build:core` bygger den motoroberoende DOM-fria kärnan `dist-core/stls-core.{js,cjs}` för Unreal Engine 5.5.
* `npm run export:ue5` bygger kärnan, kör V8-röktest utan DOM och exporterar `dist-core/ue5-fixtures/{vehicles,routes,golden-vectors}.json`.
* `npm run desktop:prepare`

## Regler som alltid gäller (ägarens krav)

1. **Hitta aldrig på fordonsdata.** Varje uppgift i en fordonsprofil har ett ursprung i `provenance`: verified,
   measured, calculated, preliminary, estimated eller unknown. Håll isär dem i både kod och gränssnitt.
2. **"Kan inte fastställas" i stället för ett falskt godkännande.** Saknas en uppgift ska resultatet vara okänt
   (null), aldrig ett optimistiskt standardvärde. Ett uppdrag kan aldrig klaras på något som inte kan fastställas.
3. **Spelet ersätter inte vägning.** Spelregler får aldrig göra fysiken mildare.
4. **Lagregler och standardformler ska ha en primärkälla.**
   * Källan sparas i `docs/sources/` och siffrorna jämförs med texten i tester, till exempel
     `tests/regulations-source.test.ts` och `tests/securing-source.test.ts`.
   * Verifierade källor hittills:
     * trafikförordningen 4 kap. 11–14 §§ (BK1–BK4 viktregler) samt **4 kap. 15–17 f §§ (längd 24 / 25,25 / 34,5 m, lastlängd, bredd, vändcirkel)**
     * **TSFS 2025:17** (1–46 §§ + Bilaga 1, ikraft 2025-04-15), **TSFS 2026:74** (11 § skyltning från 2026-07-14) samt **TSFS 2018:40** (konsoliderad t.o.m. TSFS 2023:44, fordonståg > 64 t och ≤ 25,25 m), sparade ordagrant från Transportstyrelsens PDF:er i `docs/sources/` och testade i `tests/hct-regulations-source.test.ts`
     * lag (2001:559) om vägtrafikdefinitioner 2 § (boggi < 2 m, trippelaxel < 5 m, bruttovikt på väg), testad i
       `tests/regulations-source.test.ts`
     * lag (1972:435) om överlastavgift med förarbeten
     * TSFS 2017:25 om lastsäkring
     * EU:s riktlinjer för bästa praxis för lastsäkring (2014), med formlerna ur EN 12195-1 och EN 12642
5. **Testa mot handräkning.** Varje ny formel får tester med handräknade värden, gärna mot källans egna
   räkneexempel.
6. **Spellogik och fysik ska ligga i rena TS-moduler med tester**, inte i 3D-koden. 3D-scenen visar bara det
   analysen räknat fram.
7. **Före varje commit** ska `npx tsc --noEmit`, `npm run lint` och `npm test` vara gröna. Uppdatera `CHANGELOG.md`,
   `docs/TESTRESULTAT.md` och berörda dokument, och höj versionen på tre ställen: `package.json`,
   `desktop/package.json` och `VERSION` i `src/ui/App.tsx`.
8. **Ingen release eller tagg** utan att ägaren uttryckligen ber om det.

## Beslut som bara finns i chatthistoriken

* **Ägarbeslut från helhetsgranskningen (2026-12-04, v2.3.1 — se `docs/GRANSKNING.md`):**
  * **TSFS 2025:17 12 §:** Behåll den konservativa tolkningen att 12 § (≥ 2 drivaxlar & ≥ 310 kW över 64 t) gäller alla HCT-fordonståg > 25,25 m (inkl. nordisk kombination), och dokumentera tolkningsutrymmet (4 § vs rubriken före A-dubbelavsnittet och ordalydelsen *"lastbilen"*) i kod och `docs/REGLER.md`.
  * **Släpkärrans juridiska bruttovikt (lag 2001:559 2 §):** Räknas enbart på släpkärrans egna hjulaxlar (exkl. stödlast `S` på dragkroken), på samma sätt som påhängsvagnar (exkl. kingpin `U`).
  * **Uppdrag med obestämd laglighet & typfordon:** Alla juridiska/HCT-/kombinationsmål i uppdragen kräver nu strikt `ok`/`near` (aldrig `indeterminate`); HCT-uppdragen (`m27`, `m28`, `m30`) och HCT-kontraktet anger uttryckliga utrustningspremisser (`hctPremises`) i följesedeln. Det befintliga undantaget att okända *tekniska* axel-/totalviktsgränser på typfordon (`TYP6X4`, typsläp, `CMO123` A2/A3) inte blockerar uppdrag är bekräftat av ägaren.
* **iPad Pro 13" (M5) + Windows-app.** Från v0.19 till v0.26 var webbversionen pausad till förmån för Windows-appen;
  i v0.27 bad ägaren om stöd för sin iPad Pro 13" (M5) med multitouch-reglage i provkörningen och automatisk
  GitHub Pages-publicering (PWA). Både Windows-appen och iPad/PWA underhålls nu.
* **Grafikkortet.**
  * Ultra är standard när ett eget grafikkort hittas.
  * `desktop/main.cjs` ber om det kraftfulla kortet med växeln `force_high_performance_gpu`. Den har inte provats på
    riktig hårdvara.
  * Hjälp → Inställningar visar vilket kort som används och hur man byter i Windows (`src/ui/three/gpu.ts`,
    `GpuNotice.tsx`).
  * **Ägaren har inte rapporterat** hur v0.19 fungerar på laptopen. Fråga efter bildfrekvens på Ultra och vilket
    grafikkort inställningarna visar.
* **CMO123:s dynamikdata är ägarens egna beräkningar.** De är granskade två gånger men inte verifierade för just
  denna bil. Se `docs/FORDON_CMO123.md`, avsnittet om dynamikdata, och profilrevision 3 i
  `src/vehicles/profiles/CMO123.ts`.
  * Hjälpbromsen är **VEB+**, enligt ägaren.
  * Effekten 327 kW vid 2 100 varv och 357 kW vid 2 300 varv är **härledd** ur ägarens farter: 66 och 72 km/h i 8 %
    nedförsbacke med 25 t. Grundvärdet är 2 100 varv, eftersom det är det försiktiga valet.
  * Den externa tippgränsen är 0,46 g (spann 0,34–0,57) med stödaxeln nere och 0,41 g (spann 0,34–0,54) med den
    lyft. Med stödaxeln lyft lyfter första hjulet vid 0,40 g och krängningen blir 10,7°. Lastfallet bakom
    beräkningen är okänt, så värdet används som tak: kurvgränserna räknar med det lägsta av det och appens stela
    gräns.
  * **Avgörs först av registreringsbevis del 1 eller Volvos utrustningslista för chassinumret:**
    * motorvarianten. Volvo har också G13 VGT, som har en annan motorbroms.
    * växellådan. Att bilen är registrerad för 65 t tågvikt tyder på ATO2612.
    * släpets vikt, som saknas helt.
* **Uppdragens förutsättningar är spelpremisser**, inte uppgifter om bilen, och står uttryckligen i följesedeln:
  * *Säkrad last* antar att skåpet är EN 12642 kod L, att banden har STF 500 daN och att friktionen är μ 0,2.
  * *Vinterbacken* antar packad snö.
  * *HCT-uppdragen (`m27`, `m28`, `m30`)* antar ESC (7 §), EBS (9 §), koppling enligt TSFS 2019:127 samt (vid behov) temperaturkontrollerat skåp.
* Ägaren har nämnt "fem frågor" från en annan källa som aldrig visades här. Fråga om de fortfarande är aktuella.
* En tidigare PR (#1, bromsljus och bromsstart vid axelvågen) är granskad och sammanslagen.

## Antaganden och kända förenklingar

Alla är märkta i koden:

* **Vägbanans friktion** är uppskattad: 0,8 torr asfalt, 0,5 våt, 0,25 packad snö och 0,1 is.
* **Reaktionstiden** är 1,0 s och uppskattad.
* **Bromsningen** räknas med ideala bromsar, μ·g med ABS. Bromsfördelningen per axel är okänd för CMO123.
* **Tippgränsen** i appen gäller en stel bil och är därför en övre gräns. En lastberoende tippgräns med krängning
  finns i koden, men krängstyvheten och krängaxelns höjd saknas.
* **Provkörningen** (`src/physics/drive.ts`, `src/physics/inertia.ts`, `src/physics/cargoDynamics.ts`, `src/physics/slosh.ts`, `src/physics/trailer.ts`, `src/physics/pneumatics.ts`, `src/physics/wind.ts`, `src/physics/tyres.ts`, `src/physics/suspension.ts`):
  * 4-DOF realtidsmodell + 2-DOF vertikal fjädring per axel (2-DOF däck/gir + 2:a ordningens krängnings- och
    nigningspendel, ISO 8608 vägprofiler A/B/C & kontinuerliga vägbulor med Eisenmann/OECD DIVINE vägslitage,
    radialdäcksfjädring, pneumatiskt eftersprång, NASA TN D-2056 vattenplaning & 1-nods däcktermik, **realtidsfysik för
    däckpunktering** enkelhjul fram vs. dubbelmontage bak (`VF/HF/VB/HB`) med spindelbultsdrag och panikbromsförstärkning, Split-μ
    vänster/höger med EBS GMA och mekanisk diffspärr ≤ 30 km/h, 12-stegs automat/manuell växellåda med varvtalsberoende
    motorvridmomentskurva ur registrerad `power_kW`, 2-krets pneumatiskt tryckluftsbromssystem + 2-lednings DUOMATIC-släpbroms
    med svälltid, **Volvo-modulerad släpsträckbroms (`H`)**, UNECE R13 bilaga 10 kompatibilitet och katastrof-/fjäderbroms `< 4,5 bar`, termisk bromsfading med
    oberoende glödande 3D-bromsskivor och 3D-rökpartiklar på bil och släp, ESC/RSP/ASR/ABS, körbar väglutning, aerodynamisk sidvind &
    stormbyar, kopplingsbar 2-axlig centralaxelkärra samt 4-axligt 24 m (`full32`) och 5-axligt 25,25 m BK4 (`full38`)
    vändskivesläp med live lastfördelning (`Mitt / Fram / Bak / Hög TP`), axelgruppslaster, RWA och 2-leds inskärning,
    tvåvägs lastfysik med framåttippning/klämkraft/diagonalsurrning/fall i skåpet och Housner-vätskeskvalp
    för IBC-tankar). Använder uppskattade chassi-, däck-, punkterings-, fjädrings-, pneumatik-, ramvridnings- och aerodynamikparametrar
    (UMTRI/NHTSA/Gillespie/ETRTO/NASA TN D-2056/ISO 8608/UNECE R13/SAE J1252), helt separerade från laglighetskontrollen. Utan
    `chassis` faller `stepDrive` tillbaka på enkel kinematisk cykelmodell. Se [docs/KORFYSIK_GRANSKNING.md](docs/KORFYSIK_GRANSKNING.md) för genomförd körfysikgranskning (R1 & R2): separat hjullyft och fysisk post-lyft-vältning, frikoppling av externt `0,46 g`-tak i 4-DOF, RSP-hysteres med sann $a_y$, 2-kropps `full_trailer`-koppling och hastighetsadaptiv landsvägsstyrning (~`8°–10°` i `70–90 km/h`, `40°` i låg fart).
  * Drivaxelns grepp räknas med lastöverföring k·a_x från fysikmotorn och friktionscirkeln.
  * Största hjulvinkeln i krypfart är antagen till 40° (hastighetsadaptivt begränsad i landsvägsfart) och luftmotståndet till C_d 0,6.
* **Boggins fördelning** under last är ett antagande för CMO123 (75/25 tom, 60,5/39,5 vid 19 t).
* **Påbyggnad (v1.3.0, utbyggd i v1.4.1–v1.5.0)** bygger på uppskattade typvärden (`status: 'estimated'`): bomplanets 34 kg per bompar och
  1 800 kg per sektion (`src/cargo/doubleDeck.ts`) samt mellanväggens 65 kg och 800 daN (`src/cargo/thermoWall.ts`).
  * Sedan v1.4.1 prövas gods som förstängs mot en låst mellanvägg mot väggens egen kapacitet, inte mot framstammens
    eller bakdörrarnas EN 12642-krav. Sedan v1.5.0 kan användaren ange väggens *märkta låskapacitet (daN)* i
    `BodyEquipPanel` – då kan last mot väggen godkännas skarpt; utan angivet värde blir last under typvärdet 800 daN
    fortsatt "kan inte fastställas" och över typvärdet "klarar inte" (`BarrierLoad` i `src/physics/securing.ts`).
  * Gods på Plan 2 prövas dessutom mot väggens övre del, andelen (H − h)/H enligt riktlinjerna avsnitt 6.3. Både
    CMO123 och EAO533 saknar invändig höjd, så den kontrollen blir "kan inte fastställas" tills höjden är känd.
* **Drivlinan (v1.4.0, förfinad i v1.5.0, `src/physics/powertrain.ts`)** använder typvärden när profilen saknar
  vridmoment, växellådsmodell eller bakaxelutväxling. De märks `estimated`. För fordon med tillåten tågvikt `≥ 60 t`
  utan angiven växellåda (t.ex. CMO123 med 65 t) väljs sedan v1.5.0 12-stegs överväxellåda (`ATO2612`-typ, 11:an 1,00,
  12:an 0,80, typisk slutväxel `3,08:1`), medan lättare solofordon får 12-stegs direktväxel (`2,64:1`).
* **Kamerasystemet (v1.5.0, `src/ui/three/cameraConfig.ts`)** styr persistenta kamerainställningar (`stls.camera.v1`),
  fordons- och fönsteranpassad kajinramning, fri musrotation/zoom i Provkörning och Truckläge samt en överlappsfri
  PIP-layout för dubbla backspeglar, back-/VBG-kamera och Motor-HUD.

## Förslag på nästa steg

1. **Speglingar i våt asfalt och is** har sedan v2.5.0 ett live av/på-reglage i **Hjälp → Inställningar** (sparat i `stls.wetReflections.v1`, 0 ms utan WebGL-omstart) så man kan mäta den exakta FPS-kostnaden direkt på RTX 3070-laptopen och iPad Pro M5 tillsammans med FPS-/GPU-mätaren.
2. **Lastberoende tippgräns.** Ägaren behöver då ta fram krängvinkel per g, krängaxelns höjd och lastfallet från den
   externa beräkningen. Fälten och formeln (`rolloverWithRoll`) finns redan.
3. **Verifierade inbyggda släp- & semitrailerprofiler.** Regelkontrollen för fordonståg enligt 4 kap. 13 § (1–2 st inkl. bilaga 1
   släpvagnstabell), UNECE R55 D/Dc/V, stödlastens hävstångsverkan på dragbilens axlar (`src/regulations/combination.ts`,
   `src/analysis.ts`) samt 1-leds 3D-centralaxelkärror, 2-leds 24–25,25 m vändskivesläp (`full32`, `full38`) och 1–3-ledade HCT-ekipage finns från v0.25–v2.0, och sedan **v2.9.0–v2.11.0** kan användaren skapa, redigera, duplicera, exportera/importera (JSON + Åkeribackup) och tillkoppla både **egna registrerade dragstångssläp** (`src/vehicles/trailerBuilder.ts`) och **egna påhängsvagnar / B-dubbel-links** (`src/vehicles/semiBuilder.ts`) med live 2D-sidoprofiler och 100 % strikt proveniens. Endast inbyggda verifierade släp-/semitrailerprofiler ur Transportstyrelsens register återstår när registerdata bekräftas.
4. **Prestanda på målmaskinerna.** Den inbyggda passiva FPS-/GPU-prestandamätaren (Hjälp → Inställningar) med 1-klicks nedväxling vid `< 30 FPS`, live planspegel-reglage samt 3D draw-call-optimeringen i v2.5.0–v2.6.0 (~81 % färre draw calls i kaj-scengrafen och 62–68 % färre draw calls på samtliga 4 svenska 3D-rutter) är klara för direkt verifiering på RTX 3070-laptopen och iPad Pro M5.
5. **Fler fordon** med verifierade profiler (användaren kan sedan v2.7.0 själv bygga och spara egna 4×2-, 6×2/6×2*4-, 6×4- och dragbilsprofiler ur registreringsbevis del 1 via `+ Nytt fordon` i Fordonsinfo och vågkalibrera dem; inbyggda verifierade filer för t.ex. `EJM75C`, `TUN52A` m.fl. läggs till när registerdata bekräftats).
6. **Beroendeunderhåll (från `docs/GRANSKNING.md` punkt 15):**
   * Punkt 21 (`Scene3D.tsx`, `App.tsx`, `models.ts` och `driveSessionController.ts`) är helt åtgärdad i v2.4.0–v2.5.0.
   * `npm audit` rapporterar 4 måttliga byggverktygs-sårbarheter i `glob`/`minimatch` via `vite-plugin-pwa@2.0.0` → `workbox-build@7.4.1` (båda på senaste utgåva; följer inte med i den byggda appen). Uppdatera när `workbox-build` släpper en ny version.

## Var saker finns

| Område | Filer |
| --- | --- |
| Axeltryck, jämvikt, lastdiagram, lossning & snabbjämförelse | `src/physics/solver.ts`, `src/analysis.ts`, `src/capacity.ts`, `src/comparison.ts`, `src/unloading.ts`, `src/trainUnloading.ts`, `src/trailerUnit.ts`, `src/ui/components/LoadCapacityChart.tsx`, `src/ui/components/LoadComparisonCard.tsx`, `src/ui/components/UnloadingPanel.tsx` |
| Flakmeter (LDM), A4-lastblad & HCT-besked | `src/cargo/ldm.ts`, `src/ui/components/PrintLoadSheet.tsx`, `src/report.ts` |
| Svenska viktregler | `src/regulations/` (`se-data.ts`, `evaluate.ts`, `combination.ts`, `hct.ts`) |
| Lastsäkring, surrning, jämförare & rullande gods | `src/physics/securing.ts`, `src/physics/securingAdvisor.ts`, `src/physics/lashing.ts`, `src/physics/rolling.ts`, `src/ui/components/SecuringPanel.tsx` |
| Körbar truck vid lastkaj | `src/physics/forklift.ts`, `src/ui/three/forkliftController.ts` |
| Väglag, backe, kurva, motorbroms & hel-ekipagedynamik | `src/physics/road.ts`, `src/physics/dynamicsSummary.ts` |
| Tippgräns, inbromsning, kombinerade hjullaster | `src/physics/stability.ts` |
| Provkörning & rutt-3D | `src/physics/drive.ts`, `src/game/testDriveBuilder.ts`, `src/ui/three/driveSessionController.ts`, `driveSessionInput.ts`, `driveSessionCamera.ts`, `driveSessionSync.ts`, `driveSessionRoute.ts`, `driveSessionVisuals.ts`, `DriveHudOverlay.tsx`, `useDriveControlsState.ts` |
| 3D-motor, modeller, WebGL-återanvändning & FPS/GPU-mätare | `src/ui/three/Scene3D.tsx`, `dockRig.ts`, `perfMonitor.ts`, `dockPointerController.ts`, `sceneTypes.ts`, `sceneHelpers.ts`, `models.ts` (barrel → `modelUtils.ts`, `truckModel.ts`, `trailerModels.ts`, `cargoModels.ts`, `yardModel.ts`) |
| Uppdrag, poäng, instruktör | `src/game/missions.ts` (32 uppdrag) |
| Sverigerutter, väghändelser, frakttavla, flotta & färdskrivare | `src/game/route.ts`, `src/game/routeEvents.ts`, `src/game/contracts.ts`, `src/game/fleet.ts`, `src/game/telemetry.ts`, `src/game/career.ts`, `src/ui/components/CareerModal.tsx`, `src/ui/components/RouteHud.tsx` |
| Vägning, överlastavgift & vågkalibrering | `src/game/weighing.ts`, `src/calibration/calibration.ts`, `src/ui/components/CalibrationPanel.tsx` |
| Fordons-, släp- & påhängsvagnsprofiler, 2D-ritning och Åkeribackup | `src/vehicles/` (`builder.ts`, `trailerBuilder.ts`, `semiBuilder.ts`, `registry.ts`, `adapter.ts`, `profiles/`), `src/state/fleetBackup.ts`, `src/ui/hooks/useVehicleStore.ts`, `src/ui/components/VehicleBuilderForm.tsx`, `src/ui/components/VehiclePanel.tsx`, `src/ui/components/TrailerBuilderForm.tsx`, `src/ui/components/SemiBuilderForm.tsx`, `src/ui/components/TrailerProfilesPanel.tsx`, `src/ui/components/TrailerSideProfileSvg.tsx`, `src/ui/components/SemiSideProfileSvg.tsx` |
| Lastplansoptimerare (enhet & hel-ekipage Auto-split) | `src/optimizer/optimize.ts`, `src/optimizer/trainOptimizer.ts`, `src/ui/components/OptimizerPanel.tsx`, `src/ui/components/TrainOptimizerView.tsx` |
| Fraktsedel-/CSV-import & egna godsmallar | `src/cargo/orderImport.ts`, `src/cargo/cargoPresets.ts`, `src/ui/components/OrderImportModal.tsx`, `src/ui/components/CargoPresetsBar.tsx`, `src/ui/components/DockBar.tsx`, `src/ui/components/CargoPanel.tsx` |
| Chassi- och axellabb | `src/vehicles/chassisLab.ts`, `src/ui/components/AxleLabPanel.tsx` |
| Påbyggnad (bomplan, mellanvägg, ECAS) | `src/cargo/doubleDeck.ts`, `src/cargo/thermoWall.ts`, `src/physics/dockLeveling.ts`, `src/ui/components/BodyEquipPanel.tsx` |
| VBG-koppling, boggipress, släpaxellyft | `src/physics/couplingDock.ts`, `src/physics/tractionAssist.ts` |
| Drivlina och fordonsmeny | `src/physics/powertrain.ts`, `src/ui/components/AdvancedVehicleModal.tsx`, `src/ui/components/PowertrainHud.tsx` |
| Uppgifters ursprung i gränssnittet | `src/vehicles/provenance.ts` (saknad källa = "okänd", aldrig "verifierad") |
| Gränssnitt & hooks | `src/ui/App.tsx`, `src/ui/components/` (`TopBar.tsx`, `AppModals.tsx`, `OrderImportModal.tsx`, `TrainOptimizerView.tsx`, `CargoPresetsBar.tsx`, `VehicleBuilderForm.tsx`, `TrailerBuilderForm.tsx`, `SemiBuilderForm.tsx`, `TrailerProfilesPanel.tsx` m.fl.), `src/ui/hooks/` (`useVehicleStore.ts`, `useScenarioPersistence.ts`, `useKeyboardShortcuts.ts`) |
