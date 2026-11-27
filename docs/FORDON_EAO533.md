# EAO533 – fordonsuppgifter

**Ingen uppgift har kunnat verifieras** mot Transportstyrelsens vägtrafikregister, Scania eller försäljningsannonser.
Försök gjordes 2026-11-27 via transportstyrelsen.se, fordon-fu-regnr.transportstyrelsen.se, biluppgifter.se,
car.info och bilregistret.ai. Alla blockerades av byggmiljöns nätverkspolicy. En webbsökning på registreringsnumret
gav inga träffar. Samtliga värden kommer därför från användarens preliminära specifikation.

| Parameter | Värde | Status | Kommentar |
|---|---|---|---|
| Fabrikat/modell | Scania R520 | preliminär | |
| Axelkonfiguration | 6×2*4 | preliminär | Kontrollera vilken axel som driver och vilken som lyfts (Scanias \* resp. / skiljer stödaxel före och efter drivaxeln) |
| Årsmodell | 2014 | preliminär | |
| Tjänstevikt | 13 085 kg | preliminär | |
| Totalvikt | 27 000 kg | preliminär | |
| Maxlast | 13 915 kg | beräknad | 27 000 − 13 085 |
| A1–A2 | 4 700 mm | preliminär | |
| A2–A3 | 1 355 mm | preliminär | |
| Bakre överhäng | 2 390 mm | preliminär | |
| Lastutrymmets längd | 7 400 mm | preliminär | |
| Invändig bredd | 2 500 mm | uppskattad | |
| Framaxel → framstam | 1 045 mm | beräknad/uppskattad | = 4 700 + 1 355 + 2 390 − 7 400, förutsätter att lastutrymmet slutar vid fordonets bakkant |
| Tomvikt A1/A2/A3 | 5 800 / 4 371 / 2 914 kg | preliminär | **Utvecklingsvärden, inte mätningar** |
| Boggiandel A2 | 0,60 ± 0,08 | preliminär | Antagande, motsvarar kvoten 4 371/(4 371 + 2 914). Kalibrera |
| Spårvidd A1/A2/A3 | 2 050 / 1 830 / 2 050 mm | uppskattad | Typvärden, används bara för vänster/höger-fördelning |
| Tekniskt axeltryck A1–A3 | – | okänd | Ger "tekniskt: kan inte fastställas" |
| Dubbelmontage/luftfjädring A2 | – | okänd | Avgör 19 t boggi och 26 t brutto |

## Att mäta/verifiera (prioritetsordning)

1. Registreringsbeviset: tekniskt tillåtna axeltryck, totalvikt, axelavstånd, däck.
2. Tomvikt per axel på axelvåg (stödaxeln nedsänkt). Registrera i fliken Kalibrering.
3. Minst två lastade vägningar med känd last och position. De kalibrerar boggiandelen.
4. Fysiskt mått: framaxelns centrum → framstam, invändig bredd, golvhöjd.
5. Drivaxelns hjulmontage och fjädring.

## Första lastscenariot (beräknat med preliminära värden)

13 EUR-pallar à 900 kg, längsgående, 3 i bredd, lastade mot framstammen (rad 5: en pall i mitten).
Lastens tyngdpunkt hamnar 3 675,8 mm bakom A1.

| | A1 | A2 | A3 | Boggi | Brutto |
|---|---|---|---|---|---|
| Stödaxel nere | 9 296 kg | 9 294 kg | 6 196 kg | 15 489 kg | 24 785 kg |
| Stödaxel lyft | 7 510 kg | 17 275 kg | 0 | – | 24 785 kg (**drivaxel överlastad**) |

Värdena är oberoende handräknade och verifierade i `tests/physics.test.ts`. Bruttovikten 24 785 kg ligger
215 kg under gränsen 25 t för treaxligt motorfordon. Tomvikternas osäkerhet (± 300 kg per axel) gör att bandet
når över 25 t. Därför visas status "nära gräns".
