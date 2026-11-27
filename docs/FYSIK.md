# Fysikmodell

Fysikmotorn (`src/physics/`) är fristående från gränssnitt, fordonsdatabas och regelverk. Den arbetar i SI-enheter
(kg, m, N) och omvandlar till kg/ton/mm först i presentationen.

## Koordinatsystem

| Axel | Riktning | Nollpunkt |
|---|---|---|
| x | positiv **bakåt** | framaxelns (A1) centrum |
| y | positiv åt **vänster** (förarsidan) | fordonets centrumlinje |
| z | positiv uppåt | marken |

Lastutrymmets koordinater (u, v, w) mäts från framstammen, vänster innervägg och golvet:
`x = framstam + u`, `y = B/2 − v`, `z = golvhöjd + w`.

Varje last omvandlas till en punktkraft `F = m · g` (g = 9,80665 m/s²) i kollits tyngdpunkt.

## Jämviktsvillkor

För en stel fordonsenhet med axelreaktioner Rᵢ på xᵢ och laster Fⱼ på xⱼ:

```
(1) Kraftjämvikt:   Σ Rᵢ = Σ Fⱼ = W
(2) Momentjämvikt:  Σ Rᵢ · xᵢ = Σ Fⱼ · xⱼ = M
```

Med två axlar är systemet statiskt bestämt:

```
R_bak  = W · x_G / L        (x_G = M / W, L = axelavstånd)
R_fram = W − R_bak
```

## Treaxligt fordon – statiskt obestämt

Med tre axlar finns tre obekanta men bara två ekvationer. Den inbördes fördelningen i boggin bestäms av fjädringen
(luftbälgstryck, mekanisk balansering, fjäderstyvhet), **inte** av statiken. Motorn kräver därför en explicit,
kalibrerbar fördelningsmodell. Ingen fördelning antas automatiskt.

### Gruppmodell (`kind: 'groups'`)

Axlarna delas i en främre och en bakre stödgrupp. Varje grupp har andelar sₖ (Σ sₖ = 1). Gruppens effektiva
belastningscentrum:

```
x_eff = Σ sₖ · xₖ
```

Med de två effektiva centra är systemet åter bestämt:

```
R_bakgrupp  = (M − W · x_eff,fram) / (x_eff,bak − x_eff,fram)
R_framgrupp = W − R_bakgrupp
Rₖ          = sₖ · R_grupp
```

`x_eff,bak − x_eff,fram` redovisas som **teoretiskt axelavstånd**.

Fördelningsmodeller:

* `fixed`: konstanta andelar.
* `table`: andelar som funktion av gruppens last (linjär interpolation). Det gör systemet olinjärt, så det löses
  med fixpunktsiteration: R → s(R) → R … Efter 20 iterationer används dämpning 0,5. Konvergenskravet är |ΔR| < 10⁻⁶ N
  och en andelsändring < 10⁻¹². Om lösningen inte konvergerar rapporteras ett fel.

Grund för andelarna (`shareBasis`):

* `increment`: andelarna gäller lasttillskottet utöver den uppmätta tomvikten. Tomvikterna per axel används exakt
  som de uppmätts. Det passar fjädring med fast förhållande.
* `total`: andelarna gäller gruppens totala last. Det passar ECU-styrd luftfjädring med tryckreglering.

### Elastisk modell (`kind: 'elastic'`)

Stel ram på linjära fjädrar: Rᵢ = kᵢ (w + θ xᵢ). Med (1)–(2) blir det ett 2×2-system i w och θ. Om en axel skulle
få dragkraft (Rᵢ < 0) tas den bort (aktiv-mängd-metod), och systemet löses om. Modellen fungerar för godtyckligt
antal axlar, till exempel för framtida släpvagnar.

## Tomvikt

Tomviktens tyngdpunkt härleds ur tomvikterna per axel: `x_tom = Σ Tᵢ xᵢ / Σ Tᵢ`. Om lyftkonfigurationen är samma
som vid tomviktsbestämningen används de uppmätta tomvikterna direkt. Annars, till exempel med lyft stödaxel,
fördelas tomvikten om statiskt som en punktlast. Det fungerar eftersom tomvikten innehåller den lyfta axelns egen
massa, som efter lyftet bärs av ramen vid samma x.

## Upplyft stödaxel och lastöverföring

En lyft axel får andelen 0, och resterande andelar normaliseras. För EAO533 flyttas boggins effektiva centrum då
från 5 242 mm till 4 700 mm. Det **avlastar framaxeln** och belastar drivaxeln. `liftTransfer()` och gränssnittet
redovisar ändringen per axel. Summan av ändringarna är noll (testat).

## Lateral fördelning (uppskattning)

För varje axel beräknas sidomomentet `Mᵢ = Σⱼ cᵢⱼ Fⱼ yⱼ`, där cᵢⱼ är lastens influenskoefficient på axeln, alltså
den andel av lasten j som axel i bär. Hjulsidornas laster blir:

```
Vänster = Rᵢ/2 + Mᵢ/sᵢ      Höger = Rᵢ/2 − Mᵢ/sᵢ      (sᵢ = spårvidd)
```

**Antagande:** varje lasts sidomoment tas av axlarna i samma proportion som dess vertikallast. Ramens
vridstyvhet och fjädringens rollstyvhet påverkar den verkliga fördelningen, så värdena är uppskattningar. Om
spårvidden saknas beräknas ingen vänster/höger-fördelning för axeln. Negativ hjullast flaggas som hjullyft.

## Kvasistatiska fall (förberett för dynamik)

Lutning θ och longitudinell acceleration aₓ (bromsning negativ) ger normalkraften `m g cos θ` och en
längskraft `m (g sin θ + aₓ)` på höjden z. Momentet kring marklinjen motsvarar en förskjutning:

```
Δx = z · (g sin θ + aₓ) / (g cos θ)        Δy = −z · a_y / (g cos θ)
```

Tomvikten får samma behandling. Den uppmätta tomviktsfördelningen behålls, och endast lastöverföringen adderas.
Funktionen är **inte validerad** mot verkliga mätningar och påverkar inte laglighetsbedömningen.

## Fysikaliskt orimliga fall

* Negativ axelreaktion (tyngdpunkten bakom bakre stöd, eller framför främre) ger felet `NEGATIVE_REACTION`, och
  resultatet markeras ogiltigt. Ingen laglighetsbedömning görs.
* Negativ hjullast ger felet `WHEEL_LIFT`.
* Ogiltiga indata (NaN, negativa massor, andelar ≠ 1, okända axlar, lyft av icke lyftbar axel) ger
  `PhysicsInputError`. Inga tysta standardvärden används.

## Osäkerhet

`src/analysis.ts` beräknar ett osäkerhetsband per axel på två sätt:

1. Boggiandelens ytterlägen (± `shareUncertainty`), deterministiskt.
2. Monte Carlo (200 stickprov, frö 20141, likformiga fördelningar): tomvikt per axel ± proveniensens osäkerhet,
   axelpositioner ± 10 mm, lastmassor ± 2 %, lastpositioner ± 30 mm. Från stickproven används 2,5- och
   97,5-percentilerna.

Bandet är enveloppen av båda. Regelkontrollen markerar "nära gräns" om bandets övre kant passerar gränsen.
