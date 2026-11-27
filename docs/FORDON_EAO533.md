# EAO533 – fordonsuppgifter

Uppslag gjordes 2026-11-27 efter att nätåtkomsten öppnats.

| Källa | Resultat |
|---|---|
| car.info (öppen del) | **Bekräftar:** EAO533 är en **Scania R-Series**, kaross *Lastbil*, *automatisk* växellåda, *tvåhjulsdrift* (en drivande axel, vilket stämmer med 6×2). Övriga uppgifter kräver inloggning. |
| Transportstyrelsen, "Fordonsuppgifter" (fordon-fu-regnr) | Skyddad av reCAPTCHA. Den kringgås inte. **Gör uppslaget själv** (kostnadsfritt) eller använd registreringsbeviset. |
| biluppgifter.se | Cloudflare-kontroll. Kringgås inte. |
| Webbsökning (annonser, Scania) | Inga träffar på registreringsnumret. |

Modell, årsmodell, vikter och mått är fortfarande **preliminära** (användarens specifikation).

| Parameter | Värde | Status | Kommentar |
|---|---|---|---|
| Fabrikat/modell | Scania R520 | delvis verifierad | "Scania R-Series" och lastbil bekräftat av car.info. Motorvarianten R520 är ej verifierad |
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

Värdena är oberoende handräknade och verifierade i `tests/physics.test.ts`.

Bruttovikten 24 785 kg ligger 215 kg under 25 t, som enligt TrF bilaga 1 c gäller för treaxligt motorfordon i BK1.
Gränsen blir **28 t** om drivaxeln har dubbelmonterade hjul och luftfjädring. Det villkoret är okänt för EAO533,
så simulatorn använder 25 t. Tomvikternas osäkerhet (± 300 kg per axel) gör att bandet når över 25 t, och därför
visas "nära gräns". **Att ange dubbelmontage och luftfjädring i fliken Fordon är den viktigaste enskilda
uppgiften:** den kan höja tillåten bruttovikt med 3 t, och boggitrycket från 18 t till 19 t.
