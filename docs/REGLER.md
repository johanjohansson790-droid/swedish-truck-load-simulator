# Svenska viktregler i simulatorn

Data finns i `src/regulations/se-data.ts` och logiken i `src/regulations/evaluate.ts`.

## Verifieringsstatus (v0.1.0)

Byggmiljön hade **ingen nätverksåtkomst** till transportstyrelsen.se, riksdagen.se, lagen.nu eller
bodybuilder.scania.com. Regelvärdena kommer därför från sökmotorutdrag av Transportstyrelsens sidor och från
branschsammanställningen "Lasta lagligt" (uppl. 2025). Alla regelrader har status **`secondary`**, och gränssnittet
visar "sekundärkälla – verifiera". Rader som inte gick att belägga är **utelämnade**. Simulatorn redovisar då
"kan inte fastställas" i stället för att gissa.

**Åtgärd:** stäm av varje rad mot Trafikförordningen (1998:1276) 4 kap. 12–17 §§ och bilagorna. Ändra sedan
`verification` till `primary`.

## Implementerade gränser

### Axeltryck (TrF 4 kap. 12 §)

| | BK1 | BK2 | BK3 | BK4 |
|---|---|---|---|---|
| Ej drivande axel | 10 t | 10 t | 8 t | 10 t |
| Drivande axel | 11,5 t | 10 t | 8 t | 11,5 t |

### Boggitryck (avstånd mellan axlarna d)

| d | BK1 | BK2 | BK3 | BK4 |
|---|---|---|---|---|
| < 1,0 m | 11,5 | 11,5 | 11,5 | 11,5 |
| 1,0 – < 1,3 m | 16 | *saknas* | *saknas* | 16 |
| 1,3 – < 1,8 m | 18 (19\*) | 16 | 12 | 18 (19\*) |
| ≥ 1,8 m | 20 | 16 | 12 | 20 |

\*19 t gäller om drivaxeln har dubbelmonterade hjul och luftfjädring (eller likvärdig fjädring), eller om
axeltrycket på ingen drivaxel överstiger 9,5 t.

### Trippelaxeltryck

| d (yttre axlar) | BK1 | BK2 | BK3 | BK4 |
|---|---|---|---|---|
| < 2,6 m | 21 | 20 | *saknas* | *saknas* |
| 2,6 – < 4,4 m | 24 | 22 | 13 | 24 |

### Bruttovikt – tabell (avstånd första–sista axel)

Endast belagda rader är med: BK1 4,7–5,2 m: 26 t, 5,4–5,6 m: 28 t, 5,6–5,8 m: 29 t, **6,0–6,2 m: 31 t**,
6,2–8,25 m: 32 t. BK2 6,0–6,2 m: 24,20 t. För BK3 finns inga rader. BK4 saknar egen tabell och använder därför
BK1-tabellen som konservativ undre gräns (markerad `derived`).

### Bruttovikt – motorfordon efter antal axlar

* Tre axlar: 25 t (26 t\*)
* Fyra eller fler axlar: 31 t (32 t\*)

\*samma villkor som ovan.

## Tre-värd logik för villkor

Villkoret för förhöjd gräns utvärderas som *sant*, *falskt* eller *okänt*. Om dubbelmontage eller luftfjädring är
okänt och drivaxeln väger över 9,5 t är villkoret okänt. Ett värde mellan grundgränsen och den förhöjda gränsen ger
då status **"kan inte fastställas"**. Det godkänns aldrig felaktigt.

## Juridiskt vs tekniskt

* **Juridiskt:** gränserna ovan för vald bärighetsklass.
* **Tekniskt:** fordonets tekniskt tillåtna axel-, grupp- och totalvikt från profilen
  (registreringsbevis/typintyg). Okänd teknisk gräns ger "kan inte fastställas".
* **Vägledande:** styraxellast ≥ 20 % och drivaxellast ≥ 25 % av bruttovikten. Påverkar inte laglighetsstatusen.

## Statusregler

| Status | Villkor |
|---|---|
| Inom gräns | marginal ≥ 3 % av gränsen och hela osäkerhetsbandet ≤ gräns |
| Nära gräns | marginal < 3 % eller bandets övre kant > gräns |
| Överskriden | nominellt värde > gräns |
| Kan inte fastställas | gräns, villkor eller fysikalisk giltighet saknas |

Totalstatusen är den sämsta delstatusen. Ordningen från bäst till sämst är ok, nära, kan inte fastställas,
överskriden.

## Inte implementerat

Fordonståg och kopplingsberäkningar, BK4-tabellen, lokala trafikföreskrifter, dispenser, tillfälliga
begränsningar (tjäle), krav på däckens bärförmåga och lastsäkring.
