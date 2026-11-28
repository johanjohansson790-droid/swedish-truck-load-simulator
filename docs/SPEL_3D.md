# 3D-läget och spelplanen

Lastsimulatorn håller på att bli ett interaktivt 3D-spel. Spelet byggs ovanpå samma fysikmotor och regelverk
som planeringsverktyget, och grafiken räknar aldrig själv: allt som visas kommer från `analyze()`. Därför gäller
samma krav som för resten av appen. Uppgifterna är verifierade, beräknade, uppskattade eller okända, och när
data saknas visas "kan inte fastställas". Spelet ersätter inte vägning.

Spelet är ett eget koncept med egen grafik. Det bygger inte på något befintligt spel.

## Läget i dag (v0.8)

* **3D-vy** (three.js) som alternativ till 2D. Välj med knappen **2D/3D** i scenraden. Valet sparas.
  3D-koden laddas först när den används, så 2D-läget startar lika snabbt som förut.
* Lastbil (hytt, chassi, flak, hjul) och en lastkaj bredvid flaket. Pallarna ritas i rätt mått och höjd.
* **Dra och släpp** med mus eller finger, från kajen till flaket och tillbaka. Magnet och kollisionskontroll är
  desamma som i 2D: grönt spöke betyder att pallen kan släppas, rött betyder att den inte kan det.
  Dubbeltryck roterar.
* **Axeltryck vid hjulen** med färg efter status. Upplyft stödaxel visas lyft.
* **Fjädring:** flaket sjunker med lasten, fram och bak var för sig. Det är en *visuell* överdrift av
  axeltrycket och ingen beräknad fjädringsväg.
* **Kameror:** snett, sida, bak, ovanifrån. Orbit, zoom och panorering med mus eller två fingrar.

## Spelplan

| Steg | Innehåll | Fysik/regler |
| --- | --- | --- |
| 1. Uppdrag | Nivåer med följesedel, BK-klass och lossningsstopp. Mål: klara alla gränser med minsta marginal X. | Oförändrade, `evaluate()` avgör |
| 2. Poäng | Poäng för marginal till närmaste gräns, tid, antal flyttar och lossningsordning. Okänd laglighet ger aldrig poäng. | Marginal från `fastEvaluate` |
| 3. Truck | Styr en gaffeltruck på kajen och lyft pallar på flaket. Pallen följer gafflarna; släppet går genom samma `canPlace`. | Kollision som i dag |
| 4. Introduktion | Guidad första nivå: axeltryck, boggi, stödaxel, BK-klass. | – |
| 5. Körning | Kort körsträcka med inbromsning och kurva som visar lastförskjutning och lastsäkring. | Kvasistatiska fall finns i fysikmotorn |
| 6. Karriär | Fler fordon med verifierad profil (CMO123, EAO533 …), egna fordon via kalibrering mot vägning. | Fordonsdatabasen |

Principer:

* Spelregler får aldrig göra fysiken mildare. Svårighetsgraden styrs av uppdragen och inte av räknemodellen.
* Uppskattade värden visas som uppskattade även i spelet, till exempel boggiandelen för CMO123.
* All logik (poäng, uppdrag) läggs i rena TypeScript-moduler med tester, inte i 3D-koden.

## Teknik

* `src/ui/three/Scene3D.tsx`: scen, kamera, pekhantering, etiketter. Koordinater: three-X = fordonets x [m]
  bakåt från framaxeln, Y = höjd, Z = v − bredd/2. Kajen ligger på +Z.
* Pekhantering: raycast mot pallar och kaj, dragplan på flakhöjd. OrbitControls stängs av medan en pall dras.
* Enkelfilsbygget (`npm run build:single`) bäddar in 3D-koden i samma HTML-fil.
