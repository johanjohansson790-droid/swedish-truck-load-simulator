# Granskning av hela repot

Datum: 2026-12-04 · Version som granskades: 2.3.0

Granskningen är gjord genom att läsa koden och genom egna testkörningar utanför repot. Inget i projektet ändrades under granskningen.

## Det här fungerar

- Typkontrollen ger 0 fel och alla 1 241 tester går igenom.
- Både webbygget och enfilsbygget för Windows-appen fungerar.
- Gränsvärdena i bilaga 1–4, 13 §, definitionerna i lag (2001:559) och avgiftstabellen i lag (1972:435) stämmer rad för rad mot källtexterna i `docs/sources/`.
- Lastsäkringens g-tal och karossklasserna L/XL (EN 12642) stämmer.
- 3D-vyn städar upp efter sig, och appen gör inga nätverksanrop.

## Hög prioritet – ger fel resultat eller bryter mot projektets egna regler

**1. Uppdrag kan klaras fast lagligheten inte kan fastställas**

- `src/game/missions.ts:1139–1143` (HCT) och `:1165` (bil + släp) godkänner allt som inte är `over`, alltså även `indeterminate`.
- `src/trailerUnit.ts:959–960` anger ESC och EBS som okända, så TSFS 2025:17 7 § och 9 § kan aldrig fastställas. Ändå bockas målet "HCT-fordonståg lagligt" av i m27, m28 och m30.
- Okända tekniska gränser godkänns också (`missions.ts:1137, 1163`). För typdragbilen är det ett medvetet undantag (`:1111–1113`) som ägaren bör bekräfta.
- Förslag: kräv `ok` eller `near`, som målet för bilen redan gör (`:1114`).

**2. Polisens kontroll i ruttläget är mildare än spelarens egna inställningar**

- `src/game/route.ts:1428, 1566, 1655` godkänner `indeterminate`. Samtidigt visar `src/ui/three/Scene3D.tsx:4619` "GODKÄND ✓ – lagliga axeltryck och säkrad last!" och `route.ts:2093` "laglig hela vägen".
- Lastsäkringskontrollen antar sågat trä (friktion 0,45, kräver intyg) och kaross XL (`route.ts:1398–1399, 1483–1484`). Spelarens egna val skickas aldrig med (`Scene3D.tsx:4591–4614`), och de är som standard friktion 0,2 och okänd kaross (`src/ui/App.tsx:274–275`).
- Följd: rutt, kontrakt och karriär (intäkt, bonus, rykte) godkänns på antaganden som är gynnsammare än spelarens val.

**3. Kontrollvägningen i HCT-uppdragen väger bara dragbilen**

- `src/ui/App.tsx:1359–1363` tar inte med kingpinlasten, och dolly och påhängsvagnar vägs aldrig.
- I m28 och m30 har dragbilen ingen egen last, så det är en tom dragbil som vägs. Vägningen kan alltså aldrig underkänna.
- Totalvikten som visas (`:1375–1378`) gäller också bara dragbilen.

**4. Uppdragsstatusen räknas inte om när påhängsvagnarna lastas**

- I `src/ui/App.tsx:576–608` saknas `hctAnalysis` och `hctUnitItemsRaw` i beroendelistan (`:608`), trots att statusen beräknas från dem. Felet kom med v2.0.0 (e5e3805).
- Följd: målen för S1 och S2 uppdateras inte. Det är troligt att m28 och m30 inte går att avsluta förrän något annat ändras. En gammal status kan också godkännas efter att lasten ändrats.
- Hittat genom att läsa koden, inte bekräftat genom körning i webbläsare.
- Förslag: lägg till beroendena och kör ESLint med regeln `react-hooks/exhaustive-deps`. Koden har redan kommentarer för den regeln, men ESLint är inte installerat.

**5. TSFS 2025:17 12 § tillämpas på alla fordonståg över 25,25 m – kräver ägarens beslut**

- `src/regulations/hct.ts:736–771` kräver två drivaxlar och minst 310 kW över 64 t för alla HCT-typer.
- Enligt 4 § i den sparade källtexten (`docs/sources/tsfs_2025_17_hct_utdrag_2026-12-02.txt`, rad 41–47) gäller 5–11 §§ alla typer, 12–23 §§ A-dubbel och 43–46 §§ nordisk kombination. Rubriken till 12 § står visserligen före A-dubbelavsnittet, så det finns visst tolkningsutrymme.
- Samma tolkning finns i testerna (`tests/hct-regulations-source.test.ts:114`, `tests/fifth-wheel-and-multi-articulation.test.ts:161, 191`), i m27:s text (`src/game/missions.ts:797, 799`) och i förvalens anteckningar (`src/physics/multiArticulation.ts:223, 234`).

## Medel

6. **Dragöglan räknas som en axel i bruttoviktsavgiften för släpkärror** (`src/game/weighing.ts:186`). En testkörning gav "axel 1 av 3" för en tvåaxlig kärra. Eftersom 3 § drar av 500 kg per axel blir avgiften för låg.
7. **Bil + släp i uppdragen får grundavgiften två gånger och tågvikten prövas aldrig enligt 4 §** (`src/game/weighing.ts:427–463`). En testkörning gav 12 000 kr mot 10 000 kr. Ruttkontrollen räknar rätt (`src/game/route.ts:1638`), så samma ekipage får två olika avgifter.
8. **BK1: släpets bruttovikt i ekipagekontrollen får den högre av de två tabellerna** (`src/regulations/combination.ts:145–151`, används på `:230–241`). Enligt bilaga 1 gäller släpvagnstabellen för släp på minst 6,6 m, så 10,0 m ska ge 38 t, inte 40 t. Släpets egen kontroll räknar rätt, men meddelandena säger emot varandra och avgiftsunderlaget i ruttkontrollen (`route.ts:1634–1635`) kan bli för lågt.
9. **Släpkärrans bruttovikt räknas med stödlasten** (`src/regulations/evaluate.ts:252–253`, `combination.ts:235`). Lag (2001:559) räknar bara det som fordonets egna hjul för över till vägen, och koden gör så för påhängsvagnar men inte för släpkärror. Bedömningen blir för sträng. Det är en tolkningsfråga.
10. **Ett ogiltigt scenario ger vit skärm.** Importen kontrollerar bara schemaversionen och att kollilistan finns (`src/ui/App.tsx:2405–2407`). Det sparade fria scenariot läses utan kontroll vid start (`:219–222`), och appen saknar felgräns (ErrorBoundary). Ett okänt HCT-förval kraschar på `:493`. Om ett sådant scenario hamnar i det sparade läget, till exempel efter ett id-byte i en ny version, kraschar appen vid varje start.
11. **Inbyggda fordonsprofiler fryses hos användaren.** Alla profiler sparas, även de inbyggda som inte ändrats (`src/ui/App.tsx:166, 2880–2883`), och en sparad kopia behålls om dess revisionsnummer inte är lägre (`src/vehicles/registry.ts:85`). En rättelse når bara ut om någon höjer `revision`, och inget test fångar om det glöms.

## Låg

12. GitHub Pages publicerar utan att köra testerna (`.github/workflows/pages.yml`).
13. `ci.yml` saknar lint och behörighetsinställning, och enfilsbygget testas bara i `windows.yml`.
14. `windows.yml` har skrivbehörighet vid varje push till main, fast det bara behövs vid taggar. Release-steget är inte låst till en viss commit.
15. `npm audit` visar 4 måttliga sårbarheter, alla i byggverktygen (vite-plugin-pwa → workbox-build → glob/minimatch). De följer inte med i appen.
16. iPad: hemskärmsikonen (`index.html:13`) är en SVG men iOS kräver PNG, och `user-scalable=no` (`index.html:5`) stänger av zoom.
17. Electron: `desktop/main.cjs:43–48` tillåter navigering till alla lokala filer. Om man släpper en fil på fönstret ersätts spelet av filen.
18. Märkningen "regler verifierade" (`src/regulations/evaluate.ts:397–399`) hoppar över kontroller som saknar källa och kan därför visas fast regeldata saknas.
19. Tillägget för alternativt bränsle i bilaga 1 (+1 t, eller +2 t för utsläppsfri drift) finns inte i `src/regulations/se-data.ts:229–234`.
20. Inaktuell dokumentation:
    - `README.md:128` säger 24 nivåer, men det finns 32 uppdrag.
    - `README.md:184` säger Electron 33 och `HANDOFF.md:156–157` nämner Electron 33, vitest 2 och vite 5.
    - `docs/TESTRESULTAT.md` anger Node 26 medan CI kör Node 22.
21. `src/ui/three/Scene3D.tsx` (9 359 rader) och `src/ui/App.tsx` (3 139 rader) är svåra att granska, vilket gör fel som nr 4 lättare att missa.
22. Död kod: `extraTrainOverKg` i `src/game/route.ts:1355, 1376–1388` används inte.

## Inte kontrollerat

- Windows-appen och iPad har inte körts.
- Fysikmotorn är bara granskad med stickprov.
- Radnumren gäller version 2.3.0 och kan flytta sig vid senare ändringar.

## Åtgärdat i v2.3.1 (2026-12-04)

| Punkt | Status | Åtgärd / beslut |
| --- | --- | --- |
| 1 | Åtgärdad | `missionState` kräver nu strikt `ok`/`near` (aldrig `indeterminate`) för HCT och ekipage; `m27`, `m28`, `m30` och HCT-kontrakt anger sina spelpremisser (`hctPremises`) i följesedeln. Undantaget för okända tekniska gränser på typfordon bekräftat av ägaren. |
| 2 | Åtgärdad | `evaluateRouteInspection` / `evaluateFlyingInspection` använder spelarens egna säkringsval (standard försiktigt μ 0,2 & okänd kaross) och returnerar aldrig `passed` på `indeterminate`. |
| 3 | Åtgärdad | Ny `weighHctCombination` väger dragbil med kaskadberäknad kingpinlast `U`, dolly och påhängsvagnar samt visar full tågbruttovikt och samlad lag (1972:435) 2–5 §§-avgift. |
| 4 | Åtgärdad | `hctAnalysis` och `hctUnitItemsRaw` tillagda i `mState`; ESLint med `react-hooks/exhaustive-deps` (`error`) installerat och övriga hook-varningar i `App.tsx`, `LiveStrip.tsx`, `RouteHud.tsx` och `Scene3D.tsx` åtgärdade. |
| 5 | Beslutad | Ägarbeslut 2026-12-04: behåll den konservativa tolkningen att TSFS 2025:17 12 § gäller alla HCT > 25,25 m över 64 t (inkl. nordisk kombination); tolkningsutrymmet (4 § vs rubrik) dokumenterat i `hct.ts`, `docs/REGLER.md` och `HANDOFF.md`. |
| 6 | Åtgärdad | `overloadFee` räknar enbart verkliga hjulaxlar (`!a.coupling && !lifted`) i 3 §-avdraget. |
| 7 | Åtgärdad | `mergeWeighings` och nya `weighEkipage` tar ut grundavgiften (2 000 kr) en enda gång och prövar hela tågvikten enligt 4 § via `fullTrainOverloadFee`. |
| 8 | Åtgärdad | Ny `trailerGrossTableLimit` använder bilaga 1:s släpvagnstabell direkt (≥ 6,6 m → max 38 t) i `comb.legal.trailerGross`. |
| 9 | Åtgärdad | Ägarbeslut 2026-12-04: släpkärrans juridiska bruttovikt på väg räknas enbart på egna hjulaxlar (exkl. stödlast `S`) i `evaluate.ts` och `combination.ts` enligt lag (2001:559) 2 §. |
| 10 | Åtgärdad | `sanitizeScenario` validerar inlästa och importerade scenarier (inkl. okänt `hctPresetId` och trasiga kollin) och ny React `ErrorBoundary` hindrar vit skärm. |
| 11 | Åtgärdad | Oförändrade inbyggda fordonsprofiler sparas inte (`filterStorableVehicles`) och gamla oförändrade kopior rensas vid start (`resolveStoredVehicles`). |
| 12–14 | Åtgärdade | `pages.yml` kör typkontroll, lint och tester före publicering; `ci.yml` har `contents: read`, lint och `build:single`; `windows.yml` begränsar `contents: write` till separat tagg-release-jobb låst till commit-SHA för `action-gh-release`. |
| 15 | Dokumenterad | `vite-plugin-pwa@2.0.0` och `workbox-build@7.4.1` ligger på senaste version; de 4 måttliga sårbarheterna (`glob`/`minimatch`) gäller endast byggverktygen (ej med i appen) och inväntar uppströmsuppdatering. |
| 16 | Åtgärdad | PNG-ikoner (`apple-touch-icon.png` 180×180, `icon-192.png`, `icon-512.png`) tillagda och `maximum-scale=1, user-scalable=no` borttagna ur `index.html`. |
| 17 | Åtgärdad | `desktop/main.cjs` tillåter enbart navigering till appens egen `index.html`. |
| 18 | Åtgärdad | `areLegalRulesVerified` kräver primärkälla på samtliga juridiska kontroller. |
| 19 | Åtgärdad | Tillägg för alternativt bränsle (+1 t) och utsläppsfri drift (+2 t) enligt bilaga 1 (a, c, e) och bilaga 2 (a) implementerat i `se-data.ts`/`evaluate.ts` och verifierat mot källtexten. |
| 20 | Åtgärdad | `README.md`, `HANDOFF.md` och `docs/TESTRESULTAT.md` uppdaterade (32 uppdrag, Electron 45, Vite 8, Vitest 5, Node 22). |
| 21 | Åtgärdad i v2.4.0 | `Scene3D.tsx` (9 369 → 2 384 rader) och `App.tsx` (3 227 → 2 285 rader) uppdelade i fokuserade delmoduler (`dockRig.ts`, `perfMonitor.ts`, `sceneTypes.ts`, `sceneHelpers.ts`, `dockPointerController.ts`, `forkliftController.ts`, `DriveHudOverlay.tsx`, `useDriveControlsState.ts`, `driveSessionVisuals.ts`, `driveSessionController.ts`, `src/game/testDriveBuilder.ts`, `useVehicleStore.ts`, `useScenarioPersistence.ts`, `useKeyboardShortcuts.ts`, `TopBar.tsx`, `AppModals.tsx`). |
| 22 | Åtgärdad | Död kod (`extraTrainOverKg` i `src/game/route.ts`) borttagen. |
