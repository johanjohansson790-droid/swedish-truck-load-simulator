# Lastsimulator för Windows

## Installera och starta

Det finns två varianter. Båda finns under **Releases** i GitHub-repot eller som artefakt från senaste körningen
av arbetsflödet *Windows-app* (Actions → Windows-app → Artifacts).

| Fil | Användning |
| --- | --- |
| `Lastsimulator-<version>-portabel.exe` | Dubbelklicka, ingen installation. Passar på USB-minne. |
| `Lastsimulator-<version>-installation.exe` | Installerar för din användare med genväg på skrivbordet och i Start-menyn. Avinstallera via Inställningar → Appar. |

**SmartScreen:** programmet är inte kodsignerat, så Windows kan visa "Windows skyddade datorn". Välj
**Mer information → Kör ändå**. Kodsignering kräver ett köpt certifikat och kan läggas till senare.

**Krav:**

* Windows 10 eller 11 (64-bit).
* Grafikkort med WebGL-stöd. Alla vanliga integrerade och separata grafikkort de senaste tio åren fungerar.
  Om 3D-vyn inte startar, uppdatera grafikdrivrutinen.

**Data:** inga nätverksanrop görs. Sparade scenarier, egna fordonsprofiler, vägningar och uppdragsresultat sparas i
`%APPDATA%\Lastsimulator`. Om mappen tas bort återställs appen.

**Menyraden** visas med Alt-tangenten. Arkiv → Avsluta. Visa → Helskärm, textstorlek och Ladda om.

## Bygga själv

Arbetsflödet `.github/workflows/windows.yml` körs på `windows-latest` vid varje push till `main` och vid taggar `v*`
(som också skapar en release). Det gör följande:

1. `npm ci` och `npm test` i huvudprojektet.
2. `npm run desktop:prepare` bygger enfilsversionen (`dist-single/lastsimulator.html`) och kopierar den till
   `desktop/app/index.html`.
3. `npm ci` och `npm run dist:win` i `desktop/` bygger med electron-builder.

Lokalt på Windows:

```bash
npm ci
npm run desktop:prepare
cd desktop
npm ci
npm start          # provkör i ett fönster
npm run dist:win   # bygger .exe-filerna i desktop/release/
```

På Linux kan den portabla varianten byggas om ikoninbäddningen hoppas över:

```bash
npx electron-builder --win portable --x64 -c.win.signAndEditExecutable=false
```

Installationsprogrammet (NSIS) kräver Wine på Linux. På Windows behövs inget extra.

## Teknik

* `desktop/main.cjs` öppnar ett fönster (maximerat, minst 1100×680) och laddar `app/index.html`.
* Webbsidan körs i en sandlåda: `contextIsolation`, `sandbox` och ingen Node-integration.
* Länkar till webben öppnas i standardwebbläsaren.
* Bara en instans kan köras åt gången.
* Spelkoden är densamma som i webbversionen. Fysik och regler skiljer sig inte mellan versionerna.
