# Swedish Truck Load Simulator

[![CI](https://github.com/johanjohansson790-droid/swedish-truck-load-simulator/actions/workflows/ci.yml/badge.svg)](https://github.com/johanjohansson790-droid/swedish-truck-load-simulator/actions/workflows/ci.yml)

Ett 3D-spel och planeringsverktyg för lastplanering, viktfördelning och axeltryck på svenska tunga lastbilar.
Version **0.9.0** är helt i 3D och gjord för Windows-PC med mus och tangentbord. Den har sex uppdrag med poäng och
stjärnor, och ett fritt läge med alla planeringsverktyg. Standardfordonet är **CMO123** (Volvo FM 62TR 6×2).
EAO533 (Scania R520 6×2*4) finns också.

> ⚠️ Simulatorn ersätter **inte** vägning eller kontroll av tillåtna vikter. Registeruppgifterna för CMO123 och
> EAO533 är kontrollerade mot Transportstyrelsen, men boggins fördelning och flera mått är uppskattade eller antagna
> (se docs/FORDON_CMO123.md och docs/FORDON_EAO533.md). Viktreglerna är
> verifierade mot Trafikförordningen (1998:1276) i lydelse t.o.m. SFS 2026:1052. Se [docs/REGLER.md](docs/REGLER.md).

## Spela på Windows

Ladda ned från **Releases** (eller från senaste körningen av arbetsflödet *Windows-app* under Actions):

* `Lastsimulator-0.9.0-portabel.exe`: dubbelklicka, ingen installation.
* `Lastsimulator-0.9.0-installation.exe`: installerar med genväg på skrivbordet och i Start-menyn.

Programmet är inte kodsignerat. Windows SmartScreen kan därför visa "Windows skyddade datorn". Välj
**Mer information → Kör ändå**. Allt körs lokalt utan nät. Sparade scenarier och resultat ligger i
`%APPDATA%\Lastsimulator`. Se [docs/WINDOWS.md](docs/WINDOWS.md).

Det går också att öppna `dist-single/lastsimulator.html` direkt i Edge eller Chrome (bygg med `npm run build:single`).

## Utveckla

Krav: Node.js ≥ 20 och Git.

```bash
git clone https://github.com/johanjohansson790-droid/swedish-truck-load-simulator.git
cd swedish-truck-load-simulator
npm install
npm run dev        # utvecklingsserver, http://localhost:5173
npm test           # alla automatiska tester
npm run build      # produktionsbygge i dist/ (PWA, fungerar offline)
npm run preview    # servera dist/ lokalt
```

Bygget i `dist/` är statiska filer som kan publiceras var som helst, till exempel på GitHub Pages eller Netlify.
För en undersökväg sätter du `STLS_BASE=/sökväg/` vid bygget. Appen kan installeras som PWA ("Lägg till på
hemskärmen" på Android eller iPad) och fungerar sedan utan nät.

## Användning

Spelet visar lastbilen vid en lastkaj i 3D. Kajen ligger i flakhöjd, så pallarna flyttas vågrätt mellan kaj och flak.

* **Mus:** dra en pall med vänster knapp. Släpp den på flaket eller tillbaka på kajen. Dubbelklick roterar pallen.
  Vänster knapp i tomrum roterar kameran, höger knapp panorerar och hjulet zoomar.
* **Tangentbord:**

  | Tangent | Funktion |
  | --- | --- |
  | 1–4 | Kameravinkel |
  | Q / E | Rotera kameran |
  | Piltangenter | Finjustera vald pall |
  | R | Rotera vald pall |
  | Delete | Lossa vald pall |
  | Tab | Välj nästa pall på kajen |
  | F / B | Ställ pallen längst fram / på bästa plats |
  | Enter | Kör iväg |
  | Ctrl+Z / Ctrl+Y | Ångra / gör om |
  | D | Visa eller dölj detaljpanelen |
  | F1 | Hjälp |
  | F11 | Helskärm |
  | Esc | Meny |

* **Medan du drar en pall** färgas golvet. Grönt betyder att pallens mitt kan stå där utan att någon känd gräns
  överskrids, rött att den inte kan det. Lila betyder att det inte kan fastställas.
* **Den orange kulan** är lastens tyngdpunkt. **Siffrorna vid hjulen** är axeltrycken mot styrande gräns.
  Vikten står på varje pall. Flakets sviktning är överdriven för att synas och är inte beräknad.
* **Uppdrag:** sex nivåer med en följesedel och mål, till exempel att lasta allt, ha minsta marginal, följa
  lossningsordningen eller uppfylla BK2. Tryck **Kör iväg** när du är klar. Poängen räknas från marginal, tid och
  antal drag. Hjälp, som ★ Bästa plats eller ett åtgärdsförslag, kostar poäng. Uppdragen använder alltid den
  inbyggda fordonsprofilen. Se [docs/SPEL_3D.md](docs/SPEL_3D.md).
* **Fritt läge** har allt från planeringsverktyget:
  * egna pallar och vikter på kajen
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
  physics/       Fysikmotor (ren TS, SI-enheter): solver, typer, enheter, Monte Carlo
  regulations/   Svenska viktregler: se-data.ts (data + källor), evaluate.ts (logik)
  vehicles/      Fordonsdatabas: schema, profiler (profiles/EAO533.ts), adapter → fysik, register
  cargo/         Godsmodell, palltyper, kollisionskontroll, scenarier
  optimizer/     Lastplaneringsalgoritm
  game/          Uppdrag, mål och poäng (ren logik, testad)
  calibration/   Mätningar, jämförelse, parameterförslag
  analysis.ts    Kopplar gods → fysik → osäkerhet → regler (enda kopplingspunkten)
  state/         Reducer med ångra/gör om, lagring
  ui/            React-HUD och menyer; ui/three/Scene3D.tsx är 3D-scenen (three.js)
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
* Vite bygger. vite-plugin-pwa ger offlinestöd i webbversionen.
* Vitest kör testerna.
* Electron 33 paketerar Windows-appen. Arbetsflödet `.github/workflows/windows.yml` bygger den på `windows-latest`.

## Dokumentation

* [docs/FYSIK.md](docs/FYSIK.md): samtliga formler, antaganden och begränsningar
* [docs/REGLER.md](docs/REGLER.md): implementerade regler, källor och verifieringsstatus
* [docs/FORDON_CMO123.md](docs/FORDON_CMO123.md): CMO123, vägningar, härledning och antaganden
* [docs/FORDON_EAO533.md](docs/FORDON_EAO533.md): fordonsparametrar, proveniens och mätplan
* [docs/SPEL_3D.md](docs/SPEL_3D.md): spelet, uppdragen, poängen och planen framåt
* [docs/WINDOWS.md](docs/WINDOWS.md): Windows-appen, installation och bygge
* [docs/TESTRESULTAT.md](docs/TESTRESULTAT.md): testöversikt
* [CHANGELOG.md](CHANGELOG.md): versionshistorik
