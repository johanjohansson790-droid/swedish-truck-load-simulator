# Versionshistorik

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
