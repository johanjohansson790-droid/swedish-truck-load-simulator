# Versionshistorik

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
