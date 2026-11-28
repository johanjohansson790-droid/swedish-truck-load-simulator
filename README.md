# Swedish Truck Load Simulator

[![CI](https://github.com/johanjohansson790-droid/swedish-truck-load-simulator/actions/workflows/ci.yml/badge.svg)](https://github.com/johanjohansson790-droid/swedish-truck-load-simulator/actions/workflows/ci.yml)

Detta är ett professionellt hjälpmedel för lastplanering, viktfördelning och axeltrycksberäkning för svenska tunga
lastbilar. Version **0.8.0** har standardfordonet **CMO123** (Volvo FM 62TR 6×2) med 18 EUR-pallar, och även EAO533 (Scania R520 6×2*4).

> ⚠️ Simulatorn ersätter **inte** vägning eller kontroll av tillåtna vikter. Registeruppgifterna för CMO123 och
> EAO533 är kontrollerade mot Transportstyrelsen, men boggins fördelning och flera mått är uppskattade eller antagna
> (se docs/FORDON_CMO123.md och docs/FORDON_EAO533.md). Viktreglerna är
> verifierade mot Trafikförordningen (1998:1276) i lydelse t.o.m. SFS 2026:1052. Se [docs/REGLER.md](docs/REGLER.md).

## Starta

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

1. **Lasta:** dra pallar från **lastkajen** upp på flaket, och tillbaka för att lossa. Sidovyn visar axeltrycken vid
   hjulen och uppdragskortet ger beskedet (✔ / ! / ✖) och en åtgärd. Detaljer finns i de utfällbara sektionerna.
   Tryck på en pall på kajen och välj **★ Bästa plats** så placeras den där marginalen blir störst.
   **Dubbeltryck** roterar en pall, och **Delete** lossar den markerade pallen.
   Knappen **2D/3D** byter till en **3D-vy** med samma dra-och-släpp, axeltryck vid hjulen och flera
   kameravinklar. Se [docs/SPEL_3D.md](docs/SPEL_3D.md).
   Raden överst visar alltid axeltryck, boggitryck och bruttovikt mot gräns. Dra pallar i vyn
   ovanifrån med mus eller finger. Markera en pall för att finjustera den med pilknappar (1, 5 eller 10 cm) eller
   piltangenter (Shift ger 10 cm), ändra vikten ±50 kg, rotera, kopiera, lossa eller ta bort den. Positionen fästs på 1 cm, och en magnet på
   3 cm drar pallen mot väggar och grannar. Om placeringen ger kollision eller hamnar utanför flaket ångras den.
   Markera en pall för att ändra vikt, mått, tyngdpunktshöjd eller position i cm, rotera den 90° (knapp eller
   tangenten R), lasta och lossa den, eller kopiera och ta bort den. Axeltryck, tyngdpunkter, gränser och marginaler
   uppdateras medan du drar.
   Under vyn visas **ledig lastkapacitet längs flaket**: hur många kg till som ryms på varje position och vilken
   gräns som begränsar. Tryck eller dra i diagrammet för att läsa av, eller öppna tabellvyn.
   Under **Gods → Snabbåtgärder** kan du fylla flaket med N pallar, sätta samma vikt på alla, fördela totalvikten
   från följesedeln eller numrera lossningsstopp. **Lossningsförlopp** visar axeltrycken efter varje stopp.
   Om en gräns överskrids visar **Status** ett åtgärdsförslag ("flytta hela lasten 59–112 cm bakåt") med en knapp
   som gör det. Det går att ångra.
2. **Stödaxel:** knappen "A3 nedsänkt/upplyft" i toppraden. Under axeltrycken visas hur mycket last som flyttas
   vid lyft.
3. **Bärighetsklass:** BK1–BK4 i toppraden.
4. **Ångra/gör om:** knapparna eller Ctrl+Z / Ctrl+Y. **Spara/Öppna:** scenarier sparas i webbläsaren och kan
   exporteras och importeras som JSON.
5. **Optimering:** beräknar alternativa lastplaner och förklarar för- och nackdelar. "Använd denna plan" går att
   ångra.
6. **Kalibrering:** mata in vågmätningar (tom eller med aktuell last). Fliken visar avvikelse i kg och %,
   föreslår tomvikter och boggiandel, och uppdaterar profilen när du godkänner förslaget.
7. **Fordon:** redigera parametrar som tekniska axeltryck, dubbelmontage/luftfjädring och mått, se varje uppgifts
   ursprung, och exportera eller importera profiler.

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
  calibration/   Mätningar, jämförelse, parameterförslag
  analysis.ts    Kopplar gods → fysik → osäkerhet → regler (enda kopplingspunkten)
  state/         Reducer med ångra/gör om, lagring
  ui/            React + SVG
tests/           Vitest: fysik, regler, gods, optimering, kalibrering, tillstånd
docs/            FYSIK.md, REGLER.md, FORDON_EAO533.md, TESTRESULTAT.md
```

Beroenden går i en riktning: `ui → analysis → {physics, regulations, vehicles, cargo}`. Fysikmotorn importerar
ingenting från övriga moduler. För att lägga till ett fordon (till exempel CMO123) skapar du en ny fil i
`src/vehicles/profiles/` och registrerar den i `registry.ts`, eller importerar profilen som JSON i gränssnittet.
Fysikmotorn behöver inte ändras.

Val av teknik: React 18 + TypeScript (strict) + SVG för skalenliga, pekvänliga vyer och three.js för 3D-läget (laddas vid behov). Vite bygger och
vite-plugin-pwa (Workbox) ger offlinestöd. Vitest kör testerna.

## Dokumentation

* [docs/FYSIK.md](docs/FYSIK.md): samtliga formler, antaganden och begränsningar
* [docs/REGLER.md](docs/REGLER.md): implementerade regler, källor och verifieringsstatus
* [docs/FORDON_CMO123.md](docs/FORDON_CMO123.md): CMO123, vägningar, härledning och antaganden
* [docs/FORDON_EAO533.md](docs/FORDON_EAO533.md): fordonsparametrar, proveniens och mätplan
* [docs/SPEL_3D.md](docs/SPEL_3D.md): 3D-läget och spelplanen
* [docs/TESTRESULTAT.md](docs/TESTRESULTAT.md): testöversikt
* [CHANGELOG.md](CHANGELOG.md): versionshistorik
