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

## Målmaskin och grafikkort

Från v0.19 är spelet byggt för Windows. Målmaskinen är en bärbar speldator med **AMD Ryzen 7 5800H och NVIDIA
GeForce RTX 3070 Laptop GPU**.

* **Grafiknivå Ultra** är standard i Windows-appen när ett eget grafikkort hittas:
  * 4× hårdvaru-MSAA på WebGL2 HalfFloat-kompositorn (`PostProcessingPipeline`)
  * texelsnappad skuggkarta 2048 × 2048
  * `n8ao` ambient occlusion i full upplösning (4 denoise-sampel) och selektiv HDR-bloom
  * full anisotrop filtrering (16×)
  * planspegel i våt asfalt och is (valbart av/på live i **Hjälp → Inställningar** utan omstart av 3D-motorn) samt tätare regn och snö
  * hårdvaruoptimerad 3D-geometri med `InstancedMesh` och statisk mesh-batchning (v2.5.0–v2.6.0: 65 % färre live WebGL draw calls vid kajen, 81,4 % färre i den samlade kaj-scengrafen samt 62–68 % färre draw calls på samtliga 4 svenska 3D-rutter)

  Hög, Medel och Låg finns kvar under Hjälp → Inställningar. Där finns även en passiv **FPS- & GPU-prestandamätare** (mäter endast aktiva bildrutor och behåller 0 % GPU-last i viloläge vid lastkajen), en **1-klicksknapp** för att sänka grafiknivå om bildhastigheten ligger ihållande under 30 FPS på Hög/Ultra samt maskinspecifik vägledning för bl.a. RTX 3070 och Apple M-serien (iPad Pro 120 Hz).
* **Två grafikkort:** Ryzen-processorns inbyggda Radeon och RTX-kortet. Appen ber Chromium om det kraftfulla
  kortet (`force_high_performance_gpu`) och WebGL om `high-performance`. Windows kan ändå välja det inbyggda.
  Inställningarna visar vilket kort som används och varnar om det är det inbyggda. Byt då kort så här:
  * Windows Inställningar → System → Skärm → Grafik → Lastsimulator → **Hög prestanda**, eller
  * NVIDIA-kontrollpanelen → Hantera 3D-inställningar → Programinställningar → Lastsimulator → NVIDIA-processor.

  Starta sedan om spelet.
* Kör gärna med nätadaptern ansluten. På batteri begränsar många bärbara datorer grafikkortet.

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

* `desktop/main.cjs` öppnar ett fönster (maximerat, minst 1100×680) i **Electron 45** och laddar `app/index.html` (byggd med **Vite 8** `build:single` och paketerad med **electron-builder 26**).
* Webbsidan körs i en sandlåda: `contextIsolation`, `sandbox` och ingen Node-integration.
* Länkar till webben öppnas i standardwebbläsaren, och navigering till andra lokala filer blockeras så att en släppt fil inte kan ersätta spelet.
* Bara en instans kan köras åt gången.
* Spelkoden är densamma som i webbversionen. Fysik och regler skiljer sig inte mellan versionerna.
