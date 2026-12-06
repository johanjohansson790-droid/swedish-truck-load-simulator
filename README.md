# Swedish Truck Load Simulator

[![CI](https://github.com/johanjohansson790-droid/swedish-truck-load-simulator/actions/workflows/ci.yml/badge.svg)](https://github.com/johanjohansson790-droid/swedish-truck-load-simulator/actions/workflows/ci.yml)

Ett 3D-spel och planeringsverktyg för lastplanering, viktfördelning och axeltryck på svenska tunga lastbilar.
Version **2.15.0** (*"Kopplat Hel-ekipage Lossningsförlopp, Lastsäkrings-jämförare & Full A4-Lastdiagram-paritet"*) knyter ihop *Lossning*- och *Lastsäkring*-flikarna till full hel-ekipageparitet: kopplat **hel-ekipage lossningsförlopp** (`src/trainUnloading.ts`) räknar om stödlast `S`, kingpin-kaskad `U`, drivaxelandel `%` och laglighet per stopp över hela fordonståget (Bil + Släp och 16,5–34,5 m HCT) med gemensam 3D-stoppförhandsgranskning, 1-klicks **`Numrera hela ekipaget bakifrån`** och full redovisning i A4-lastbladet (avsnitt 4) och `.txt`-rapporten; ny **lastsäkrings-jämförare** (`src/physics/securingAdvisor.ts` i utbruten `SecuringPanel.tsx`) visar *"Så kan du minska antalet band"* med 1-klicks **`Använd`** (och hel-ekipage bandöversikt); och A4-lastbladets avsnitt 5 ritar nu kompakta **Lastdiagram** (`.ps-cap-chart`) även för släp och varje lastbar HCT-enhet (`S1`/`L1`/`S2`). Detta bygger vidare på v2.14.0:s **Interaktiva Lastdiagram (Lastkapacitetskurva i SVG), Hel-ekipage Dynamik för 64–74 t fordonståg & Snabbjämförelse (Före / Efter)**, v2.13.0:s **HCT-/Släp-paritet, Hel-ekipage Lastsäkring i A4/Rapport & Termo-/Plan 2-Optimerare**, v2.12.0:s **Smarta Hel-ekipagefördelare (Auto-split Bil + Släp / HCT), Fraktsedel-/CSV-import & Egna godsmallar**, v2.11.0:s **egna påhängsvagnar & B-dubbel link-trailers** (`SemiSideProfileSvg` & hybrid-proveniens), v2.10.0:s **redigerbara dragstångssläp, 2D-släpritning, smarta släp-/HCT-optimerare och 1-klicks Åkeribackup**, v2.9.0:s **egna dragstångssläpbyggare** (`2-axlig centralaxelkärra`, `4-axligt 2+2 fullsläp`, `5-axligt 2+3 BK4-fullsläp` med UNECE R55 dragögla), v2.8.0:s **HCT-lastblad, Vågprotokoll 2.0 och dragbils-vändskiva**, v2.7.0:s **fordonsprofilbyggare** (`4×2`, `6×2/6×2*4`, `6×4` skåpbil/dragbil) samt v2.4.0–v2.6.0:s **62–68 % färre rutt-draw-calls på alla fyra svenska 3D-rutter**, **nordiskt ruttljud & underlagsfeedback**, **65 % färre live WebGL draw calls vid lastkajen (`734 → 259 DC`)**, **81,4 % färre i den samlade kaj-scengrafen (`1 535 → 286 DC`)**, **live planspegel-reglage**, **passiv FPS- & GPU-prestandamätare** (0 % GPU i viloläge) och **omedelbara enhets- och fordonsbyten på återanvänd WebGL-kontext**. Appen finns för **Windows** (Electron 45, mus/musratt, tangentbord samt USB-ratt/handkontroll, t.ex. Ryzen 7 5800H + RTX 3070) och **iPad Pro / surfplatta** (PWA med pekskärm, t.ex. iPad Pro 13" M5), byggt på **Vite 8 (Rolldown)** och **Vitest 5**. Utöver detta ingår **Frakttavla** (6 svenska kontrakt med ETA-tidsfönster, max G-gräns, 2-zons kyl/frys, stålcoils 8 §, IBC-skvalp, 25,25 m BK4 & 34,5 m HCT samt åkerirykte), **Flotta & Verkstad** (däckmönsterdjup som slits och kopplas direkt till NASA TN D-2056 vattenplaning, bromsbeläggsslitage som skonas med VEB+, valbart drivmedel **Diesel / HVO100 / LNG / Bio-LNG**, verkstadstjänster och ekipageköp), **digital 3-kanals SVG-färdskrivare & Eco-Coach (0–100)** i **Transportrapport 3.0**, **fyra svenska 3D-rutter** (**Norrlands Timmer- & Gruvled** 4,2 km med 1,4 km packad grusväg `μ = 0,55` & `±8,5 %`, *Från kaj till kund* 3,4 km, *Vinterfjället* 3,8 km och *E4 Fjärrexpressen* 4,5 km), **dynamiska väderfronter**, **LGF-traktor (30 km/h)**, **tjälskott**, **animerad 3D-kundtruck + live axeltrycks-diff vid Stopp 1**, **Polisens vågsedel-banner**, **8 förarcertifikat** samt **32 uppdrag** — allt ovanpå Pacejka-däckfysik, full HCT-broms-/sidvindsfysik, utvändig 4-punkts hyttfjädring, Landsväg 2.0, isolerat PBR-renderingslager (`src/rendering/`), `cameraConfig.ts`, `driverControls.ts`, `LDM`/A4-lastblad (`Ctrl+P`) och körbar 3D-motviktstruck (`Y`).

* Lastbilen står backad mot en lastkaj, och en pallyft kör pallarna in bakifrån. Lasten måste därför byggas
  framifrån och bakåt.
* Varje uppdrag avslutas med kontrollvägning på en axelvåg. Vid överlast räknas överlastavgiften ut enligt lag
  (1972:435) – nu även för **fordonståg enligt 4 §** i Regler-fliken.
* **Provkör bilen – solo, med 2-axlig skåpkärra (40+ t), som 24 m / ~56 t 4-axligt fullsläp eller som 25,25 m / ~64 t BK4 5-axligt fjärrtåg – på en komplett provbana** (P) med 4-DOF
  realtidsfysik + **2-DOF vertikal fjädring & ISO 8608 vägprofiler (`Väg A/B/C`)** (3D-tröghetstensor, 2:a ordningens
  krängningspendel, däckens lastkänslighet, **dynamisk vattenplaning NASA TN D-2056** med `Däck 10/2 mm` och 1-nods
  däcktermik, **realtidspunktering enkelhjul fram vs. dubbelmontage bak (`VF/HF/VB/HB`)** med asymmetriskt girmoment, spindelbultsdrag och
  panikbromsförstärkning, motstyrning vid sladd, 12-stegs automat/manuell I-Shift-växellåda `Q`/`Z`/`M` med varvtalsberoende
  motorvridmomentskurva ur fordonets registrerade märkeffekt, 2-krets
  tryckluftsbromssystem + 2-lednings DUOMATIC-släpbroms med valbar EBS/fördröjd ventil, **interaktiv Volvo-modulerad släpsträckbroms (`H`)** och katastrofbroms `< 4,5 bar`,
  termisk bromsfading med oberoende glödande bromsskivor på bil och släp, elektroniska stödsystem **ESC/RSP/ASR/ABS** (`E`),
  **Split-μ & mekanisk diffspärr** (`G`), **sidvind & stormbyar** `0 / 14 / 21 m/s`, körbar backlutning `0 % / +8 % / +10 % / −8 %` och live stödaxelväxling `L`),
  **tvåvägskopplad lastfysik** (glidning, sid- och framåttippning, ändlig klämkraft, diagonalsurrning och fallande travat gods),
  **Housner-vätskeskvalp i delvis fyllda IBC-tankar** (med synligt skvalpande blå vätska och genomsikt med `X`) samt
  **kopplingsbara typsläp med live lastfördelning (`Mitt / Fram / Bak / Hög TP`)** (2-axlig centralaxelkärra 12 t / 18 t,
  4-axligt 32 t 24 m fullsläp samt 5-axligt 38 t 25,25 m BK4-fullsläp med 3-axlig trippelboggi, synliga 3D-pallar
  och X-ray i släpskåpet, axelgruppslaster i HUD:en, äkta bakåtförstärkning RWA, 2-leds inskärning, kopplingskraft i
  dragstången och knäckvarning – nu även matade med släpets **verkliga lastade kollin från Kajport B**!). På gården finns **12 snabbstartsbanor**
  med automatisk bedömningsmotor och sparade personbästa för ISO-älgtest, 0–80 m bromsprov, R 16 m kurvcirkel, 5-portars slalom,
  **Backficka B2**, **Isbroms Split-μ**, **Vattenplaning 6 mm**, **24 m Rondell & Svepprov**, **Backprov +8 % (80 m)**,
  **Punkteringsprov 70 km/h**, **Hallandsåsen −8 % (200 m)** och **Släpbackning Kajport B** (`Släpficka B3`),
  1:a-persons hyttinteriör med animerad ratt, live 3D-instrumentkluster, animerade vindrutetorkare, 4-punkts
  hyttfjädring och live-backspegel, fysiska vägbulor, fällbara koner och steglös touch-ratt på iPad.
* Det finns **trettiotvå uppdrag** med poäng och stjärnor, inklusive v2.3.0-uppdragen **Norrlands skogsled: 64 t grusbacke (#31)** och **Bräcklig kyla på Vinterfjället (#32)**, v2.2.0-uppdragen **Vinterfjället: Snöbacke ±9 % (#29)** och **E4 Högbron: 34,5 m / 74 t i sidvind (#30)**, v2.0.0-uppdragen **Distributionsrundan: Kaj till kund (#25)**, **BK2-bron i regnet (#26)**, **Nordisk kombination 26,4 m (64 t) (#27)** och **E4 Fjärrexpressen 34,5 m / 74 t (#28)** samt tidigare *Säkrad last*, *Vinterbacken*, *Framaxelfällan*, *Stålcoilen från SSAB*, *Fjärrtåget Göteborg–Luleå* och *Kundlossning med motviktstruck*.
  En instruktör i uppdragsrutan visar nästa steg. Fritt läge har alla planeringsverktyg inklusive flakmeter (`LDM`),
  utskrivbart grafiskt **A4-lastblad (`Ctrl+P` / PDF)**, körbar 3D-motviktstruck/el-pallyft (`Y`), tröghets-, ramvridnings-,
  vattenplanings-, däckpunkterings-, 2-DOF fjädrings-/ISO 8608-, UNECE R13 bilaga 10 bromskompatibilitets-, sidvinds-,
  skvalp-, ekipage- (RWA/2-leds inskärning) och krängningspendelanalys, live-förhandsgranskning av lossningsstopp i 3D,
  exporterbart svenskt beräkningsbesked (`.txt`) och kombinationskontroll för fordonståg enligt TrF 4 kap. 13 § och UNECE R55
  (D/Dc/V).
* Lastsäkringen räknas enligt TSFS 2017:25: förstängning, friktion enligt bilaga 1, **klossning/stålvagga för rullande cylindriskt gods (8 §)**, väggarnas och surrningspunkternas
  hållfasthet (15 § / EN 12640 / EN 12642), formsluten kapacitet samt överfallssurrning, grimma och diagonalsurrning /
  direktsurrning enligt EN 12195-1 (med gröna 3D-kryssband). Gods mot en låst mellanvägg prövas mot väggens egen
  kapacitet, och gods på Plan 2 mot väggens övre del (riktlinjerna avsnitt 6.3); bygger kapaciteten på ett uppskattat
  typvärde blir resultatet "kan inte fastställas". Väglag (torrt, vått, snö, is) styr grepp, stoppsträcka,
  bromsvärme, kurvgräns och vädret i scenen.
* Fritt läge har sedan v1.2–v1.4 också ett **chassi- och axellabb** (flytta axlar och axelgrupper på bil och släp),
  **påbyggnad** (bomplan/Plan 2, låsbar 2-zons mellanvägg, ECAS-kajnivellering), **VBG-koppling på gården** och en
  **drivlinemeny** med motor-, växellåds- och bakaxelexperiment. Alla experiment märks som ej registervärden och
  används aldrig i uppdragen.
* Standardfordonet är **CMO123** (Volvo FM 62TR 6×2). **EAO533** (Scania R520 6×2*4) samt typdragbilen **TYP6X4** (6×4 tandem med skjutbar vändskiva – *antaget typfordon, ej registrerat*) finns också. Sedan v2.7.0 kan du bygga, duplicera och hantera egna fordonsprofiler (`4×2`, `6×2/6×2*4`, `6×4` skåp/flak eller `6×4` dragbil) direkt i **Fordonsinfo → Axlar, Boggi & Redigering**, och sedan v2.9.0 även skapa, duplicera, exportera/importera (JSON) och tillkoppla **egna registrerade släpprofiler** (`2-axlig centralaxelkärra`, `4-axligt 2+2 fullsläp`, `5-axligt 2+3 BK4-fullsläp`) under **Fordonsinfo → Släpprofiler** eller direkt via TopBar-menyn *Släp*.

> ⚠️ Simulatorn ersätter **inte** vägning eller kontroll av tillåtna vikter. Registeruppgifterna för CMO123 och
> EAO533 är kontrollerade mot Transportstyrelsen, men boggins fördelning och flera mått är uppskattade eller antagna
> (se docs/FORDON_CMO123.md och docs/FORDON_EAO533.md). Viktreglerna är
> verifierade mot Trafikförordningen (1998:1276) i lydelse t.o.m. SFS 2026:1052 och definitionerna av boggi och
> trippelaxel mot lag (2001:559) om vägtrafikdefinitioner. Se [docs/REGLER.md](docs/REGLER.md).

## Spela på Windows

Ladda ned från **Releases** (eller från senaste körningen av arbetsflödet *Windows-app* under Actions):

* `Lastsimulator-<version>-portabel.exe`: dubbelklicka, ingen installation.
* `Lastsimulator-<version>-installation.exe`: installerar med genväg på skrivbordet och i Start-menyn.

Programmet är inte kodsignerat. Windows SmartScreen kan därför visa "Windows skyddade datorn". Välj
**Mer information → Kör ändå**. Allt körs lokalt utan nät. Sparade scenarier och resultat ligger i
`%APPDATA%\Lastsimulator`. Se [docs/WINDOWS.md](docs/WINDOWS.md).

Det går också att öppna `dist-single/lastsimulator.html` direkt i Edge eller Chrome (bygg med `npm run build:single`).

## Spela på iPad Pro / surfplatta (PWA)

1. Öppna GitHub Pages-sidan (`https://johanjohansson790-droid.github.io/swedish-truck-load-simulator/`) i **Safari** på iPaden.
2. Tryck på **Dela → Lägg till på hemskärmen** för att installera spelet i helskärm med offline-stöd.
3. Under *Hjälp → Inställningar* kan du slå på **Ultra** på iPad Pro med M-chip. I provkörningen visas multitouch-pedaler för gas, broms, VEB+, växel och styrning automatiskt vid pekskärm (och fysiskt tangentbord / Magic Keyboard stöds parallellt).

## Utveckla

Krav: Node.js ≥ 22 och Git.

```bash
git clone https://github.com/johanjohansson790-droid/swedish-truck-load-simulator.git
cd swedish-truck-load-simulator
npm install
npm run dev        # utvecklingsserver, http://localhost:5173
npm test           # alla automatiska tester
npm run build       # produktionsbygge i dist/ (PWA, fungerar offline)
npm run build:core  # motoroberoende DOM-fri kärna i dist-core/ för UE 5.5
npm run export:ue5  # bygger kärnan + exporterar fordon/rutter/golden vectors för UE 5.5
npm run preview     # servera dist/ lokalt
```

Bygget i `dist/` är statiska filer som kan publiceras var som helst, till exempel på GitHub Pages eller Netlify.
För en undersökväg sätter du `STLS_BASE=/sökväg/` vid bygget. Appen kan installeras som PWA ("Lägg till på
hemskärmen" på Android eller iPad) och fungerar sedan utan nät.

## Användning

Spelet visar lastbilen backad mot en lastkaj i 3D. Kajen ligger i flakhöjd. När du släpper en pall i skåpet kör en
pallyft in den genom bakdörrarna, och den kan bara komma fram där vägen är fri. Lasta därför framifrån och bakåt.

* **Mus:** dra en pall med vänster knapp. Släpp den på flaket eller tillbaka på kajen. Dubbelklick roterar pallen.
  Vänster knapp i tomrum roterar kameran, höger knapp panorerar och hjulet zoomar.
* **Tangentbord:**

  | Tangent | Funktion |
  | --- | --- |
  | 1–4 | Kameravinkel vid kaj: översikt, från kajen (in i skåpet), sida, ovanifrån |
  | 0 / Home | Centrera och anpassa kameran (vid kaj, i Provkörning och i Truckläge; dubbelklick centrerar i körvy) |
  | Q / E | Rotera kameran |
  | Dra / mushjul (kör- & truckläge) | Fri kamerarotation (inkl. huvudvridning i Hyttvy & Sidoruta) och zoom |
  | T | Underhängd bakgavellyft vid kajen: infälld → kajhöjd → marknivå |
  | Piltangenter | Finjustera vald pall |
  | R | Rotera vald pall |
  | Delete | Lossa vald pall |
  | Tab | Välj nästa pall på kajen |
  | F / B | Ställ pallen längst fram / på bästa plats |
  | Enter | Kör iväg till vågen (hoppa till resultatet under vägningen) |
  | Ctrl+Z / Ctrl+Y | Ångra / gör om |
  | D | Visa eller dölj detaljpanelen (flikar: Status, Axlar, Säkring, Dynamik, Lossning, Gods, Regler) |
  | L | Visa lastsäkring i 3D |
  | P / C / X / H | Provkörning / byt körkamera / genomsikt i bilens och släpets skåp / släpsträckbroms (med släp) |
  | F1 | Hjälp och inställningar (grafiknivå Ultra/Hög/Medel/Låg) |
  | F11 | Helskärm |
  | Esc | Meny |

* **Medan du drar en pall** färgas golvet. Grönt betyder att pallens mitt kan stå där utan att någon känd gräns
  överskrids, rött att den inte kan det. Lila betyder att det inte kan fastställas.
* **Den orange kulan** är lastens tyngdpunkt. **Siffrorna vid hjulen** är axeltrycken mot styrande gräns.
  Vikten står på varje pall. Flakets sviktning är överdriven för att synas och är inte beräknad.
* **Uppdrag:** trettiotvå uppdrag med en följesedel och mål, till exempel att lasta allt, ha minsta marginal, kunna lossa
  varje stopp utan att flytta annat gods (bakifrån, eller från vänster sida med truck), säkra last enligt TSFS 2017:25,
  starta i vinterbacke eller uppfylla BK2.
  * Tryck **Kör iväg** när du är klar. Bilen kör till **axelvågen**, och vid överlast underkänns uppdraget med
    överlastavgift enligt lag (1972:435).
  * **Risk vid vägning** visar hur troligt det är att vågen visar överlast, givet osäkerheten i fordonsdata.
  * Poängen räknas från marginal, tid och antal drag. Hjälp, som ★ Bästa plats eller ett åtgärdsförslag, kostar
    poäng.
  * Uppdragen använder alltid den inbyggda fordonsprofilen. Se [docs/SPEL_3D.md](docs/SPEL_3D.md).
* **Fritt läge** har allt från planeringsverktyget:
  * egna pallar och vikter på kajen
  * lastning: pallyft bakifrån, bak + öppningsbar sida, eller fri placering
  * **Till vågen** (simulerad kontrollvägning)
  * Planer (optimering)
  * Fordon & vägning (kalibrering och egna profiler)
  * spara, öppna, exportera och importera
  * lossningsförlopp
  * stödaxel och bärighetsklass
  * detaljpanelen med alla kontroller och källor

### Färger

Grön betyder inom gräns. Gul betyder nära gräns, eller att gränsen kan överskridas inom osäkerheten. Röd betyder
överskriden. Lila betyder att lagligheten inte kan fastställas eftersom uppgifter saknas.

## Arkitektur

```
src/
  physics/       Fysikmotor (ren TS, SI-enheter): statisk lösare, osäkerhet, lastsäkring, surrning, väglag/energi, styrgeometri/svepbredd och provkörning
  regulations/   Svenska viktregler: se-data.ts (data + källor), evaluate.ts (enskilt fordon), combination.ts (4 kap. 13 § + D/Dc/V)
  vehicles/      Fordonsdatabas: schema, profiler (profiles/EAO533.ts), adapter → fysik, register
  cargo/         Godsmodell, palltyper, kollisionskontroll, scenarier
  optimizer/     Lastplaneringsalgoritm
  game/          Uppdrag, poäng, åtkomstregler (access.ts), kontrollvägning (weighing.ts), rutter/kontrakt/flotta/telemetri och provkörningsspecifikation (testDriveBuilder.ts) – ren logik, testad
  calibration/   Mätningar, jämförelse, parameterförslag
  analysis.ts    Kopplar gods → fysik → osäkerhet → regler (enda kopplingspunkten)
  state/         Reducer med ångra/gör om, lagring
  rendering/     Isolerat PBR- och post-processinglager (GraphicsConfig, LightingRig, PostProcessingPipeline, MaterialLibrary, AsphaltMaterial)
  ui/            React-HUD, komponenter (TopBar, AppModals m.fl.) och hooks (useVehicleStore, useScenarioPersistence, useKeyboardShortcuts);
                 ui/three/: Scene3D.tsx (persistent WebGL-motor & kajvy), dockRig.ts, perfMonitor.ts, dockPointerController.ts, forkliftController.ts,
                 driveSessionController.ts (+ driveSessionInput/Camera/Sync/Route/Visuals), DriveHudOverlay.tsx, useDriveControlsState.ts,
                 models.ts (barrel → modelUtils, truckModel, trailerModels, cargoModels, yardModel), textures.ts
tests/           Vitest: fysik, regler, gods, optimering, kalibrering, tillstånd, uppdrag
desktop/         Windows-app (Electron) som laddar enfilsbygget
docs/            FYSIK.md, REGLER.md, FORDON_EAO533.md, TESTRESULTAT.md
```

Beroenden går i en riktning: `ui → analysis → {physics, regulations, vehicles, cargo}`. Fysikmotorn importerar
ingenting från övriga moduler. För att lägga till ett fordon (till exempel CMO123) skapar du en ny fil i
`src/vehicles/profiles/` och registrerar den i `registry.ts`, eller importerar profilen som JSON i gränssnittet.
Fysikmotorn behöver inte ändras.

Teknik:

* React 18 och TypeScript (strict) för HUD och menyer.
* three.js för 3D-scenen.
* Vite 8 bygger. vite-plugin-pwa ger offlinestöd i webbversionen.
* Vitest 5 kör testerna och ESLint kontrollerar React-hooks.
* Electron 45 paketerar Windows-appen. Arbetsflödet `.github/workflows/windows.yml` bygger den på `windows-latest`.

## Dokumentation

* [docs/FYSIK.md](docs/FYSIK.md): samtliga formler, antaganden och begränsningar
* [docs/REGLER.md](docs/REGLER.md): implementerade regler, källor och verifieringsstatus
* [docs/FORDON_CMO123.md](docs/FORDON_CMO123.md): CMO123, vägningar, härledning och antaganden
* [docs/FORDON_EAO533.md](docs/FORDON_EAO533.md): fordonsparametrar, proveniens och mätplan
* [docs/SPEL_3D.md](docs/SPEL_3D.md): spelet, uppdragen, poängen och planen framåt
* [docs/WINDOWS.md](docs/WINDOWS.md): Windows-appen, installation och bygge
* [docs/TESTRESULTAT.md](docs/TESTRESULTAT.md): testöversikt
* [CHANGELOG.md](CHANGELOG.md): versionshistorik
