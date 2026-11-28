# Versionshistorik

## 0.3.0 – 2026-11-28

Planering inför och under körning.

* **Ledig lastkapacitet längs flaket:** ett diagram under vyn ovanifrån visar hur många kg till som ryms på varje
  position och vilken gräns som begränsar där (zoner). Värdet för vald pall visas i diagrammet, och alla värden
  finns i en tabellvy. Den linjära gränsen verifieras mot det fullständiga regelverket med intervallhalvering.
* **Lossningsförlopp:** axeltryck, boggi och brutto efter varje stopp, varning om överlast mitt i rundan, och
  besked om när stödaxeln kan lyftas lagligt. Stoppnummer visas på pallarna och ställs in i verktygsraden.
* **Snabbåtgärder:** fyll flaket med N pallar (längs- eller tvärgående, med kontroll av högsta antal), samma vikt
  på alla, fördela totalvikt från följesedeln, numrera stopp rad för rad bakifrån.
* **Rättelse:** bruttoviktens osäkerhetsband är nu ett 95 %-intervall (±592 kg i grundscenariot) i stället för
  linjärt summerat värsta fall (±1 134 kg). Det är konsekvent med axlarnas band.
* Radpackningen är flyttad till `src/cargo/packing.ts` och används av både optimeraren och snabbfyllningen.
* 16 nya tester med handberäknade värden (606 totalt).

## 0.2.0 – 2026-11-27

Gränssnittet är anpassat för iPad och pekskärm.

* **Axeltrycksrad som alltid syns:** A1, A2, A3, boggi och brutto mot gräns, med färg och stapel. Den ligger kvar
  överst när du rullar och uppdateras medan du drar.
* **Statusfältet säger vad som avgör statusen,** till exempel "Bruttovikt 24 785 kg av 25 000 kg (marginal 215 kg,
  men osäkerhetsbandet når 25 919 kg)". Det säger också vilka tekniska uppgifter som saknas.
* **Verktygsrad för vald pall** direkt under vyn ovanifrån: finjustering i 1, 5 eller 10 cm, vikt ±50 kg, rotera,
  kopiera, lossa och ta bort (med bekräftelse).
* **Positionsvisning under dragning** (cm från framstam och vänster vägg). Den visar också kollision innan du
  släpper.
* **Tangentbord:** piltangenter flyttar 1 cm (Shift: 10 cm), Esc avmarkerar.
* Rotation som kolliderar provar samma mittpunkt, därefter närmaste lediga plats.
* Två kolumner från 960 px bredd (iPad i liggläge) och kompaktare topprad.
* Inbyggda dialogrutor (prompt, confirm, alert) är ersatta med fält och knappar i sidan.
* `npm run build:single` bygger hela appen som en enda HTML-fil.

## 0.1.1 – 2026-11-27

Viktreglerna är verifierade mot primärkällan.

* Regeldata är verifierade mot Trafikförordning (1998:1276) i lydelse t.o.m. SFS 2026:1052 (riksdagen.se).
  Ett utdrag är sparat i `docs/sources/`.
* **Rättelse:** treaxligt motorfordon i BK1 får 28 t med villkor (tidigare felaktigt 26 t).
* **Rättelse:** villkorets alternativ 2 kräver dubbelmonterade hjul *och* att ingen axel överstiger 9,5 t
  (tidigare räckte drivaxel ≤ 9,5 t). Det var en för generös tolkning.
* Fullständiga bruttoviktstabeller för bilaga 1–4, BK3-formeln över 22 m och släpvagnstabellen (förberedd).
* Kompletterade boggi- och trippelaxelvärden (BK2/BK3 1,0–1,3 m, alla trippelintervall).
* Gräns efter axelantal per bärighetsklass: bilaga 1 och 2 har sådana gränser, bilaga 3 och 4 har inte det.
  Med upplyft axel räknas konservativt bara axlarna i marken.
* Nytt test som jämför varje tabellrad med den sparade författningstexten.
* EAO533: "Scania R-Series, lastbil, tvåhjulsdrift" bekräftat via car.info.

## 0.1.0 – 2026-11-27

Första versionen.

* Fysikmotor: statisk jämvikt för stel enhet, gruppmodell med fast eller lastberoende boggifördelning
  (fixpunktsiteration), elastisk modell med aktiv mängd, upplyft axel och lastöverföring, lateral fördelning,
  kvasistatiska fall (lutning/acceleration, förberett), validering av indata och flaggning av fysikaliskt orimliga
  fall.
* Osäkerhetsanalys: ytterlägen för boggiandel och Monte Carlo med fast frö.
* Svenska viktregler: axel-, boggi- och trippelaxeltryck, bruttoviktstabell (delvis) och gräns per axelantal för
  BK1–BK4. Varje regel har källa och verifieringsstatus. Tre-värd logik för villkor. Juridiska och tekniska gränser
  hålls isär.
* Fordonsdatabas: schema med proveniens per fält. EAO533 med preliminära data. Förberedda registreringsnummer:
  CMO123, EJM75C, TUN52A, RJW454, DNL393, AFG089.
* Gods: palltyper (EUR, FIN, industri, halv-, kvartspall), kollin, rotation, stapling, kollisionskontroll i 3D.
* Lastoptimering med fyra målprofiler och för- och nackdelar för varje plan.
* Kalibrering: mätningar, jämförelse, viktade parameterförslag och tillförlitlighetsgrad.
* Gränssnitt: dark mode, vy ovanifrån och sidovy (skalenliga), dra-och-släpp med mus och pekskärm, axeltrycksmätare
  med osäkerhetsband, ångra/gör om, spara och öppna scenarier, PWA.
