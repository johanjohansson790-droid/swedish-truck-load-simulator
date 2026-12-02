# Körfysikgranskning & Åtgärdsrapport (R1 & R2)

**Datum:** 2026-12-01  
**Gäller kodbas:** Lastsimulator (`src/physics/`, `src/ui/`, `tests/`)  
**Syfte:** Dokumenterad genomgång (R1) av spelets körfysik, tippkänslighet, elektroniska stödsystem (RSP/ESC), släpkoppling och förarreglage samt genomförda åtgärder (R2) och fysikaliska referenskriterier.

---

## 1. Sammanfattning av granskningen (R1)

Före R2-åtgärderna välte lastbilen och tillkopplade släpvagnar alldeles för lätt i provkörningen — även när lastbilen var **tom** eller körde normala svängar och filbyten på torr asfalt. Genomgången mot källkod, handräkning och direkta körprober identifierade **fem samverkande grundorsaker**:

| # | Grundorsak | Var i koden (före R2) | Uppmätt symptom före R2 |
|---|---|---|---|
| **1** | **Externt `0,46 g / 0,41 g`-tak som ögonblicklig dödsgräns** | `src/ui/App.tsx:888-895, 914-917` + `src/physics/drive.ts:1504-1507` | `rolloverEstimate` från `CMO123.ts` (vars lastfall uttryckligen är okänt) matades in i `stepDrive` som `Math.min(rigid, 0,46 g)`. Även **tom CMO123** ($SSF = 0{,}915\text{ g}$) välte omedelbart vid `0,46 g` och **`0,6°` krängning**! |
| **2** | **Ögonblicklig 4-DOF-vältning från dämpningsöversläng (`c_φ·φ̇`)** | `src/physics/drive.ts:1248, 1488, 1507` + `src/physics/inertia.ts:34-44` | Låg krängdämpning (`ζ_φ ≈ 0,14–0,16`) gav ~64 % översläng och en stor transient dämparspik `c_φ·φ̇`, och så fort `|k_φ·φ + c_φ·φ̇ + m·a_y·z_r| / mRestore >= 1,0` klipptes körningen som `tipped = true` redan vid `2,2°–4,5°` krängning (även på `EAO533` som saknar `rolloverEstimate`). Dessutom skapade `split` fantomvikt `> N_axel` på ytterhjulet vid hjullyft. |
| **3** | **RSP-avstängningsbugg (`ay0 = v * r`) & låg RSP-kapacitet** | `src/physics/drive.ts:861, 870-893, 1333, 1384-1397` | `ay0 = v * s.yawRate` saknade `dv_y/dt`. När ratten rätades ut i `70 km/h` sjönk `v·r` till `0,27 g` trots att verklig `a_y` var `0,45 g` → RSP slog av, bromsarna släppte tvärt och `a_y` spikade till `0,54 g` rakt fram (`steer = 0°`) med vältning som följd. |
| **4** | **Saknad `full_trailer`-dragkrokskoppling & mjuka släpchassin** | `src/physics/trailer.ts:158, 185, 215, 245, 907, 1148, 1173, 1181` | För `full32`/`full38` satte `hitchLatMass_kg` dragstångstermen till `0` (`isFull ? 0 : ...`), saknade 2-kropps vändkransrotation (`ψ₂` → `ψ₁`) och underdrev bakre boggi-sidokraften (`mRearEff * cRear / lw`). I 24 m-rondellen vid `|ψ₁| ≥ 25°` uppstod en **±242 kN** oscillation (`1,47 g`) eller obefogad inåt-snedvridning. Släpen hade även `~12,4 °/g` krängning, `ζ_φ ≈ 0,12` och `0,24 rad` tak så `box18` välte vid `0,36 g / 5,3°` i `50 km/h` älgtest. |
| **5** | **Överstyva däck (`c₀ = 12,5/14,5`) & överkänslig landsvägsstyrning** | `src/physics/inertia.ts:49-52`, `driverControls.ts:186-263`, `drive.ts:63` | `c₀ = 12,5–14,5 rad⁻¹` (personbilsnivå i stället för `~6–8,5 rad⁻¹` för 22,5"-lastbilsdäck), `steerRate = 1,05 rad/s` (`60 °/s`) och `16°–23°` tillåtet hjulutslag i `50–90 km/h` (motsvarande `1,5–3,5 g` kinematiskt; `40°` utan fartbegränsning på USB-ratt) skapade våldsamma `a_y`-ryck på minsta tangenttryckning. |

---

## 2. Fysikalisk bedömningsgrund (Referenskriterier)

Bedömningen mot verklig tunglastbilsfysik (6×2 luftfjädrad skåpbil och 18–38 t släp) utgår från följande oberoende referenskriterier (UMTRI / Gillespie / SAE J670 / SAE J2179 / WABCO RSC):

1. **Static Stability Factor ($SSF = T_{\text{eff}} / (2 h_G)$) och fjädringsreduktion:**
   - **Tom `CMO123`** ($13\,340\text{ kg}, h_G = 1{,}00\text{ m}$): $SSF \approx 0{,}915\text{ g}$ (`stability.ts`). På torr asfalt ($\mu = 0{,}80$) är friktionsgränsen lägre än tippgränsen — bilen ska därför sladda/understyra snarare än välta.
   - **Normallastad `CMO123`** ($24\text{–}26{,}3\text{ t}, h_G \approx 1{,}38\text{–}1{,}50\text{ m}$): $SSF \approx 0{,}58\text{–}0{,}67\text{ g}$, normal körning `0,25–0,38 g` utan hjullyft eller vältning.
   - **Topptung last** ($h_G \approx 1{,}75\text{–}1{,}95\text{ m}$): $SSF \approx 0{,}48\text{–}0{,}55\text{ g}$; vid ihållande hög sidacceleration med `ESC AV` måste fysiskt hjullyft följt av vältning fortfarande inträffa.
2. **Krängningsgradient & dämpning:** Europeisk luftfjädrad 6×2 skåpbil har $R_\phi \approx 4{,}0\text{–}7{,}0^\circ/\text{g}$, $f_\phi \approx 0{,}85\text{–}1{,}30\text{ Hz}$ och dämpkvot $\zeta_\phi \approx 0{,}25\text{–}0{,}40$ (motsvarande ~`0,25–0,38` på tunga släp).
3. **Däckets kurvstyvhet ($C_\alpha / F_z$):** Tungt 22,5"-radialdäck ligger kring `6,0–8,5 rad⁻¹` vid märkeffektlast.
4. **Fysiskt vältningsförlopp i tidsdomänen:** Första hjullyft (`wheelLift`) sker när ett inre hjul når `0 kg` (ytterhjulet bär högst hela axeltrycket $N_{\text{axel}}$). Fullbordad vältning (`tipped`) inträffar först efter fullt innerhjulslyft när chassit accelererar förbi en fysiskt meningsfull kritisk rollvinkel kring ytterhjulslinjen (`~12°–19°`), aldrig på 5 ms av en enskild dämparspik vid `0,6°–4°`.
5. **Styrgeometri & hastighetsauktoritet:** Full `40°` lågfartsstyrning bevaras upp till `~24 km/h` (lastkaj, backfickor, 24 m-rondell), medan landsvägsfart (`70–90 km/h`) begränsas mjukt till `~8°–10°` (även för USB-ratt och musratt), eftersom `0,35 g` i `80 km/h` endast kräver `~2,1°` hjulvinkel.

---

## 3. Genomförda åtgärder (R2) och dataproveniens

* **Ingen påhittad fordonsdata (`GEMINI.md`):** Samtliga verifierade och uppmätta värden i `CMO123.ts` och `EAO533.ts` är helt orörda. `CMO123.dynamics.rolloverEstimate` (`0,46 g / 0,41 g`) finns kvar i profilen samt i den försiktiga statiska analysen (`curveLimit` och Dynamikfliken), men har frikopplats från 4-DOF-realtidsfysiken i `src/ui/App.tsx` (`buildTestDriveData`), där lastfallet och 3D-tyngdpunkten är exakt kända.
* **Bevarad laglighets- och stabilitetsmodell:** `src/physics/stability.ts` (`rolloverThreshold`, `torsionalRolloverThreshold`) och alla regelmoduler är oförändrade och helt separerade från 4-DOF-körningen.
* **Fysisk 4-DOF-vältning & dämpning (`src/physics/drive.ts`, `src/physics/inertia.ts`):**
  * `CHASSIS_MODEL.tyre` sänkt till `c0 = 8,8` (enkel) och `10,2` (tvilling) → `C_α/F_z ≈ 6,7–8,0 rad⁻¹`.
  * `CHASSIS_MODEL.rollDamping_NmsPerRad` höjd till `{ front: 36_000, drive: 84_000, tag: 32_000 }` → `ζ_φ ≈ 0,29–0,32` (med bevarad `rollStiffness_NmPerRad` `1,68 MNm/rad`).
  * `computeWheelLoads` bevarar exakt axellast `left_kg + right_kg = N` vid hjullyft (`clamp(raw, 0, n)`), och `dynRollRatio` exkluderar dämparspiken `c_φ·φ̇`.
  * Efter fullt innerhjulslyft mättas markens återställande reaktion kring ytterhjulslinjen (`mRestore·cos φ − m·g·z_r·sin φ`, med `zRoll·sin φ` rent separerat från `sign(mGroundElastic)` så extrem motstyrning under fullt hjullyft bevarar sant gravitationstecken), så chassit tippar fysiskt vid övermoment och flaggar `tipped = true` först vid kritisk tippvinkel (`~12°–19°`) eller ihållande utåtkrängning förbi balansfasen. Analytiska *Gren B* (utan `chassis`) är oförändrad.
* **RSP/ESC med sann $a_y$, farthysteres, överstyrningsfokus & Trailer-RSP (`src/physics/drive.ts`, `src/ui/three/Scene3D.tsx`):**
  * `DriveState` sparar föregående stegs verkliga sidoacceleration `ay` (inkl. `dv_y/dt`) och `rspActive` för jämn hysteres i både krängningshot (`till ≥ 0,68 / 5,4° / släp ≥ 0,72`, `från < 0,48 / 3,4°`) och hastighet (`till vid v > 4,0 m/s`, hålls aktiv ned till `v > 1,2 m/s` med mjuk avrampning `1,2–2,2 m/s` så RSP aldrig slår av abrupt vid `4,0 m/s` med `40°` rattutslag och skapar en `0,68 g`-vältspik vid `14 km/h`).
  * `ESC`-girmomentet (`mEsc`) stabiliserar överstyrning (`|r| > |rRef|`), sladd/motstyrning (`r · rRef < 0`) och RSP-kurvöppning, utan att styra in dragbilen hårdare vid naturlig däckrelaxation/understyrning i undanmanöverns ingång (`|r| ≤ |rRef|`) – så `ESC PÅ` inte driver upp transient `a_y` eller släpkrängning på tungt släp (`box18`) i `55 km/h` älgtest.
  * Ökad RSP-broms- och girmomentkapacitet samt återkoppling av släpets `rollRatio` via `externalRollThreat` i `Scene3D.tsx` (och `0,65` släpbromstryck vid aktiv RSP).
* **2-leds `full_trailer`-koppling, låst dolly & släpchassi (`src/physics/trailer.ts`):**
  * Rättad 2-kropps Newtonsk kraftöverföring (`mDollySelf = 6 %`, `mBoxFull = 94 %`, exakt ramrotation `ψ₂ → ψ₁`) så ingen sidokraft tappas eller snedbelastar dragbilen i rondell, samt exakt analytisk Jacobian `hitchLatMass_kg` i alla ledvinklar `ψ₁, ψ₂` för `full32` och `full38`.
  * När pneumatisk vändkransspärr (`dollyLocked`) är aktiv (hysteres: aktiveras vid `|v| < 3,95 m/s`, `|ψ₂| ≤ 15°`, hålls kvar upp till `|v| < 4,55 m/s`, `|ψ₂| ≤ 18°` och övergår mjukt via `0,25 s` S-kurveblandning `dollyLockBlend` utan att ändra ventilindikatorn `dollyLockedActive`) integreras den låsta grenen (`_L`: dolly + skåpvagn som en sammanhållen stel 1-ledsenhet kring dragkroken med `I_H,locked`, `fyD + fyR`) och den olåsta grenen (`_U`: tvåledad dolly + skåp) **100 % åtskilt** ända fram till sammanvägningen av färdiga krafter, `ayT`, `hitchLatMass_kg` och `mAxFeedback` (konvex kombination så `hitchLatMass_kg` aldrig kollapsar till `0 kg` med `±136 kN`-oscillation i måttlig kurva förbi `4,55 m/s`).
  * **Mjukt `±70°`-knäckstopp, släppning utan chatter, enkel lågfartsblandning & krypstoppsbroms:** Under de sista `4°` (`66°–70°`) före mekaniskt knäckstopp (`ψ₁` eller `ψ₂`) dämpas enbart inåtgående relativ girhastighet progressivt (direkt mot `geoPen` i kinematiskt läge `< 1,0 m/s`), medan tröghets-/massakopplingen (`pen1`/`pen2`/`penC`) viktas mjukt med `smoothstep(-0,12, 0, closeRate)` i stället för hård `closeRate > 0`-grind så motstyrning eller rattcentrering aldrig utlöser `28 kN/steg` bang-bang-chatter. Lågfartsblandningen `[1,0; 2,4) m/s` för sidokrafterna `fyDolly` och `fyT` (både låst/olåst fullsläp och centralaxelkärra) utförs **exakt en gång** efter knäckstoppsklampningen så `jk: true → false` aldrig ger ett `18 kN` `w²`-längdhopp. Vid `±70°` klampas den effektiva vinkelaccelerationen i `ayT` och `aTtLatD` till `trk.yawAcc` (resp. `rDDot` vid `ψ₂`-stopp) tillsammans med konsistent `kDolly`/`kRear`-Jacobian. För att helt eliminera `−g''(x)·x`-fantomspikar (`−71,2 kN` / `−113,2 kN/steg`) över olinjär `softClampLat`-mättnad (`0,54–0,60·m·g`) och `±hitchLatLim` (`0,65·m·g`) utvärderas `hitchLongForce_N`:s sidkraftsprojektion direkt vid `trk.ax = 0` (`∂hitchLongForce_N/∂ax ≈ 0` i både omättad och mättad domän) och `hitchLatForceNonInertial_N` direkt vid `aHl = 0` (`∂hitchLatForceNonInertial_N/∂ay ≈ 0`), medan `hitchLatMass_kg` kombinerar `softClampLat.deriv`-skalad analytisk derivata vid `|aHl| → 0` med exakt kraftbevarande sekantmassa `(satNoHl − satActual) / aHl` för `|aHl| ≥ 0,12 m/s²`. Dessutom rampar rullmotståndet mjukt inom `|vTLong| < 0,15 m/s` medan ansatt släpbroms övergår i statisk hållkraft mot retardationströghet/lutning/vind, vilket eliminerar tidigare `0,63 g` fantom-`a_y` vid `9,7 km/h` (`box18`), `42 kN`-hopp vid `dollyLocked` jackknife (`full38`) och `77 kN`-stoppbromsspik vid `v < 0,05 m/s`.
  * Första ordningens EBS-tryckramp (`τ = 0,075 s`) på `brakeInput` även när `usePneumatics = false`, så RSP-bromsomsättning inte skapar abrupta steg-hopp i dragkrokskraft på `full38`.
  * Rättad `mUnsprung` (`axleLoad_kg` i stället för `spec.mass_kg` på centralaxelkärror), axeltrycksbevarande hjulklämning och rent separerat `zRoll·sin(roll)`-tecken i `rollSuspRestore`.
  * Höjd krängstyvhet och dämpning på `box12`, `box18`, `full32` och `full38` (`~5,1–7,8 °/g`, `ζ_φ ≈ 0,26–0,28`) samt fysisk post-lyft-tippmekanik (`~12°–17°`).
* **Realistisk tunglastbilsstyrning (`src/physics/driverControls.ts`, `src/physics/drive.ts`):**
  * `computeSpeedSteerAuthority` ger fortsatt full `40°` vinkel upp till `~24 km/h` (inkl. 24 m-rondell och kaj) men begränsar mjukt ned till `~8,0°` vid `85–90 km/h` (`~9,6°–10°` vid `70 km/h`).
  * Samma hastighetsadaptiva styrgeometri tillämpas nu även för USB-ratt och musratt, `DRIVE_TEST.steerRate` justeras till `0,72 rad/s` och digital `baseRate` till `1,05` (`counterBoost = 1,55`).

---

## 4. Verifieringsresultat (Acceptanstestmatris T1–T10)

Samtliga tester i `tests/driving-rollover-realism.test.ts` samt hela den befintliga testsviten verifierades efter sista ändringen (se exakta körresultat i `docs/TESTRESULTAT.md`).
