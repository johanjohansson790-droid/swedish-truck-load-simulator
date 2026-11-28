# Spelet: 3D, uppdrag och poäng

Lastsimulatorn är ett 3D-spel ovanpå samma fysikmotor och regelverk som planeringsverktyget. Grafiken räknar aldrig
själv: allt som visas kommer från `analyze()`. Samma krav gäller som för resten av appen:

* Uppgifterna är verifierade, beräknade, uppskattade eller okända.
* Saknade uppgifter ger "kan inte fastställas".
* Spelet ersätter inte vägning.

Spelet är ett eget koncept med egen grafik. Det bygger inte på något befintligt spel.

## Läget i dag (v0.9)

**Bara 3D.** 2D-vyerna (sidovy, vy ovanifrån och kapacitetsdiagram) är borttagna. Scenen fyller fönstret och
HUD:en ligger ovanpå:

* raden med axeltryck högst upp
* uppdragsrutan till vänster
* detaljpanelen till höger, som döljs med D
* verktygsraden nederst

**Scenen:**

* Lastbilen är en egen modell med hytt, chassi, flak med framgavel, hjul med dubbelmontage där fordonet har det,
  och stänkskärmar.
* Lastkajen ligger i flakhöjd med kantlist och bryggplåtar. Ett lager står i bakgrunden.
* Varje pall har trälast, gods och vikt på ovansidan. Godset blir mörkare ju tyngre det är. Lossningsstopp visas
  som färgad rand.

**Dra och släpp:** med mus eller finger. Magneten är 4 cm med mus och 12 cm med finger.

**Kapacitetszoner:** när en pall lyfts färgas golvet längs flaket.

* Grönt betyder att pallens mitt kan stå där utan att någon känd gräns överskrids.
* Rött betyder att den inte kan det.
* Lila betyder att det inte kan fastställas.

Underlaget är `capacityProfile()`, samma som det tidigare kapacitetsdiagrammet.

**Tyngdpunkt:** lastens tyngdpunkt visas som en orange kula med lodlinje. Den syns genom pallarna.

**Axeltryck vid hjulen** med statusfärg. Upplyft stödaxel visas lyft.

**Fjädring:** flaket sjunker mjukt med lasten. Det är en *visuell* överdrift och ingen beräknad fjädringsväg.

**Kamera:**

* Snett, sida, bakifrån och ovanifrån (1–4), med mjuka övergångar.
* Q/E roterar och +/− zoomar.
* Med musen: orbit, panorering och zoom.

**Ljud:** syntetiserade effekter för placering, fel, avfärd och klarat uppdrag. Ljudet kan stängas av.

**Windows-app:** se [WINDOWS.md](WINDOWS.md).

## Uppdrag

Alla uppdrag använder den inbyggda profilen för CMO123, inte användarens redigerade profil, så att alla spelar på
samma villkor. Varje uppdrag är kontrollerat lösbart i `tests/missions.test.ts`: en giltig lösning finns bland
optimerarens kandidater.

| # | Uppdrag | Svårighet | Gods | Mål |
| --- | --- | --- | --- | --- |
| 1 | Första lasset | Lätt | 8 × 600 kg | Allt lastat, ingen överlast |
| 2 | Stödaxeln uppe | Lätt | 6 × 500 kg, A3 låst upplyft | Allt lastat, ingen överlast |
| 3 | Tungt och lätt | Medel | 6 × 1 100 + 8 × 300 kg | Allt lastat, minst 8 % marginal till varje gräns |
| 4 | Två stopp | Medel | 6 + 6 × 800 kg med stopp 1/2 | Stopp 1 bakom stopp 2, laglig efter varje stopp |
| 5 | Fullt flak | Svår | 6 × 1 100 + 12 × 500 kg (18 pallar) | Allt lastat, ingen överlast (bara ordningen avgör) |
| 6 | Bärighetsklass 2 | Svår | 6 × 900 + 8 × 450 kg, BK2 | Minst 8 000 kg lastat, ingen överlast |

"Ingen överlast" betyder alla tre punkterna nedan:

* Den juridiska statusen är OK eller nära gräns.
* Ingen känd teknisk gräns är överskriden.
* Inga kollisioner.

**Kan inte fastställas ger aldrig godkänt.**

## Poäng

Uppdraget lämnas in med **Kör iväg** (Enter). Är något mål inte uppfyllt sägs vilket. Är allt uppfyllt kör
lastbilen iväg och resultatet visas.

| Del | Poäng |
| --- | --- |
| Klarat | 500 |
| Marginal till närmaste gräns | 30 per procentenhet, högst 300 |
| Tid | 200 inom referenstiden, sedan linjärt ned till 0 vid tre gånger referenstiden |
| Drag över referens | −10 per drag, högst −150 |
| Hjälp (★ Bästa plats, åtgärdsförslag) | −100 per gång |

* Stjärnor: 1 för klarat, 2 från 750 p och 3 från 900 p.
* Klockan står still när en meny är öppen.
* Bästa resultat sparas per uppdrag.
* Formeln finns i `src/game/missions.ts` och är testad mot handräknade värden.

## Plan framåt

| Steg | Innehåll |
| --- | --- |
| Truck | Kör en gaffeltruck på kajen. Pallen följer gafflarna, och släppet kontrolleras på samma sätt som i dag. |
| Introduktion | Guidad första nivå om axeltryck, boggi, stödaxel och BK-klass. |
| Körning | Kort körsträcka med inbromsning och kurva. Visar lastförskjutning och lastsäkring med fysikmotorns kvasistatiska fall. |
| Karriär | Fler fordon med verifierad profil, och egna fordon via kalibrering mot vägning. |
| Fler uppdrag | Blandat gods (kollin, halvpallar), EAO533, BK3/BK4, flera stopp. |

**Principer:**

* Spelregler får aldrig göra fysiken mildare.
* Uppskattade värden visas som uppskattade även i spelet.
* All spellogik ligger i rena TypeScript-moduler med tester, inte i 3D-koden.
