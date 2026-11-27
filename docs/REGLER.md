# Svenska viktregler i simulatorn

Data finns i `src/regulations/se-data.ts` och logiken i `src/regulations/evaluate.ts`.

## Källa och verifiering

**Primärkälla:** Trafikförordning (1998:1276) i lydelse **t.o.m. SFS 2026:1052**. Texten hämtades 2026-11-27 från
[riksdagen.se](https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/trafikforordning-19981276_sfs-1998-1276/).
Ett ordagrant utdrag av 4 kap. 11–14 §§ och bilaga 1–4 finns sparat i
[`sources/trafikforordningen_4kap_bilagor_2026-11-27.txt`](sources/trafikforordningen_4kap_bilagor_2026-11-27.txt).

Testet `tests/regulations-source.test.ts` läser den sparade texten och kontrollerar automatiskt att varje rad i
bilaga 1–4 stämmer med regeldatat. Det gäller 46 + 64 + 51 + 56 rader samt släpvagnstabellen.

Alla regler har status `primary`. **När förordningen ändras** ska ett nytt utdrag sparas och regeldatat
uppdateras. Testet larmar om de två inte längre stämmer överens.

### Rättelser mot v0.1.0 (sekundärkällor)

| | v0.1.0 | Gällande (primärkälla) |
|---|---|---|
| Treaxligt motorfordon, BK1, med villkor | 26 t | **28 t** (bilaga 1 d) |
| Villkorets alternativ 2 | drivaxel ≤ 9,5 t | **dubbelmonterade hjul på varje drivaxel *och*** ingen axel > 9,5 t |
| Boggi 1,0–1,3 m BK2/BK3 | saknades | 16 / 12 t |
| Trippelaxel BK3 < 2,6 m, BK4 < 2,6 m, 4,4–4,7 m, ≥ 4,7 m | saknades | 13 t; 21 t; 25/22/13/25 t; 26/22/13/26 t |
| Bruttoviktstabeller | delvis | fullständiga bilaga 1–4 |
| BK4 | BK1-tabellen som ersättning | bilaga 4 (egen tabell) |

## Axeltryck (4 kap. 12 § 1)

| | BK1 | BK2 | BK3 | BK4 |
|---|---|---|---|---|
| Ej drivande axel | 10 t | 10 t | 8 t | 10 t |
| Drivande axel | 11,5 t | 10 t | 8 t | 11,5 t |

## Boggitryck (4 kap. 12 § 2)

| Avstånd mellan axlarna | BK1 | BK2 | BK3 | BK4 |
|---|---|---|---|---|
| < 1,0 m | 11,5 | 11,5 | 11,5 | 11,5 |
| 1,0 – < 1,3 m | 16 | 16 | 12 | 16 |
| 1,3 – < 1,8 m | 18 | 16 | 12 | 18 |
| 1,3 – < 1,8 m med villkor\* | 19 | 16 | 12 | 19 |
| ≥ 1,8 m | 20 | 16 | 12 | 20 |

\*Villkoret: drivaxeln har dubbelmonterade hjul och luftfjädring (eller likvärdig fjädring), **eller**
drivaxlarna har dubbelmonterade hjul och vikten överstiger inte 9,5 t på någon av axlarna. Simulatorn tolkar
"någon av axlarna" som boggins axlar.

## Trippelaxeltryck (4 kap. 12 § 3)

| Avstånd mellan de yttre axlarna | BK1 | BK2 | BK3 | BK4 |
|---|---|---|---|---|
| < 2,6 m | 21 | 20 | 13 | 21 |
| 2,6 – < 4,4 m | 24 | 22 | 13 | 24 |
| 4,4 – < 4,7 m | 25 | 22 | 13 | 25 |
| ≥ 4,7 m | 26 | 22 | 13 | 26 |

## Bruttovikt

* **Tabeller:** bilaga 1 (BK1), 2 (BK2), 3 (BK3) och 4 (BK4) är fullständigt inlagda. För EAO533 är avståndet
  mellan första och sista axel 6,055 m, vilket ger BK1 31 t, BK2 24,2 t, BK3 17,5 t och BK4 31 t. Över 22 m i BK3
  gäller 37,5 t + 0,25 t per 0,2 m. Simulatorn räknar konservativt bara hela 0,2 m-steg.
* **Motordrivet fordon efter antal axlar:**
  * Bilaga 1 (BK1): två axlar 18 t (buss 19,5 t), **tre axlar 25 t, eller 28 t med villkor\*\***, fyra eller
    fler axlar 31 t, eller 32 t med villkor\*\*.
  * Bilaga 2 (BK2): endast två axlar, 18 t (buss 19,5 t).
  * Bilaga 3 och 4 innehåller ingen sådan begränsning. Axel- och boggigränserna begränsar ändå.

\*\*Villkoret: drivaxeln har dubbelmonterade hjul och luftfjädring (eller likvärdig), eller varje drivaxel har
dubbelmonterade hjul och vikten överstiger inte 9,5 t på **någon axel**. Simulatorn tillämpar detta på
fordonets alla axlar.

* **Med upplyft axel** räknar simulatorn konservativt bara axlarna i marken. EAO533 med lyft stödaxel bedöms
  alltså mot gränsen 18 t för tvåaxliga fordon.

## Tre-värd logik

Om tvillingmontage eller luftfjädring är okänt utvärderas villkoret som *okänt*. Ett värde mellan grundgränsen och
den förhöjda gränsen ger då **"kan inte fastställas"**. Det godkänns aldrig felaktigt.

## Juridiskt vs tekniskt

* **Juridiskt:** gränserna ovan.
* **Tekniskt:** fordonets tekniskt tillåtna axel-, grupp- och totalvikt från profilen. Okänd teknisk gräns ger
  "kan inte fastställas".
* **Vägledande:** styraxellast ≥ 20 % och drivaxellast ≥ 25 %. Påverkar inte laglighetsstatusen.

## Statusregler

| Status | Villkor |
|---|---|
| Inom gräns | marginal ≥ 3 % av gränsen och hela osäkerhetsbandet ≤ gräns |
| Nära gräns | marginal < 3 % eller bandets övre kant > gräns |
| Överskriden | nominellt värde > gräns |
| Kan inte fastställas | gräns, villkor eller fysikalisk giltighet saknas |

## Inte implementerat

* 4 kap. 13 § (minsta avstånd mellan fordon i fordonståg) och kombinationskontroll för fordonståg.
* 4 kap. 14 §: undantag för internationell trafik (bland annat 26 t för treaxligt motorfordon).
* Tillägg för alternativa bränslen (högst +1 t, eller +2 t vid utsläppsfri drift).
* Transportstyrelsens föreskrifter om villkor för BK4, lokala trafikföreskrifter, dispenser, tillfälliga
  begränsningar (tjäle), krav på däckens bärförmåga och lastsäkring.
