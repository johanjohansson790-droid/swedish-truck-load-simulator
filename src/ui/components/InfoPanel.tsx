export function InfoPanel() {
  return (
    <div className="col">
      <div className="panel">
        <h2>Viktigt</h2>
        <div className="notice err">
          Simulatorn är ett hjälpmedel för lastplanering. Den ersätter inte vägning eller föraren/transportörens ansvar att
          kontrollera tillåtna vikter. Ett resultat "inom gränserna" är aldrig en garanti för att fordonet är lagligt lastat.
        </div>
        <ul className="small">
          <li>
            <strong>Fordonsuppgifter för EAO533</strong> är preliminära (från användarens specifikation) och har inte kunnat
            verifieras mot vägtrafikregistret i version 0.1.0. Tomvikterna per axel är utvecklingsvärden, inte mätningar.
          </li>
          <li>
            <strong>Boggins fördelning</strong> mellan drivaxel och stödaxel kan inte bestämmas med statisk jämvikt. Simulatorn
            använder en kalibrerbar modell (startvärde 60/40 av lasttillskottet, ±8 procentenheter) och visar resultatet som ett
            osäkerhetsband. Kalibrera med axelvåg.
          </li>
          <li>
            <strong>Regeldata</strong> (axel-, boggi- och bruttoviktsgränser) har hämtats ur Transportstyrelsens sammanställningar
            via sekundära källor och är markerade "sekundärkälla – verifiera". Där uppgift saknas visas "kan inte fastställas".
          </li>
          <li>
            Lokala begränsningar (vägskyltar, broar, tjälskador, dispenser) och lastsäkringskrav ingår inte.
          </li>
        </ul>
      </div>
      <div className="panel">
        <h2>Statusfärger</h2>
        <ul className="small">
          <li>
            <span className="chip ok">Inom gräns</span> marginal ≥ 3 % och hela osäkerhetsbandet inom gränsen.
          </li>
          <li>
            <span className="chip near">Nära gräns</span> marginal &lt; 3 % eller osäkerhetsbandet når över gränsen.
          </li>
          <li>
            <span className="chip over">Överskriden</span> beräknat värde över gränsen.
          </li>
          <li>
            <span className="chip indeterminate">Kan inte fastställas</span> gräns eller villkor (t.ex. tvillingmontage/luftfjädring,
            tekniskt axeltryck) saknas.
          </li>
        </ul>
      </div>
      <div className="panel">
        <h2>Källor</h2>
        <ul className="small">
          <li>Trafikförordningen (1998:1276) 4 kap. 12–17 §§ och bilagor (bruttoviktstabeller).</li>
          <li>
            Transportstyrelsen:{' '}
            <a href="https://www.transportstyrelsen.se/sv/vagtrafik/yrkestrafik/gods-och-buss/matt-och-vikt/viktbestammelser/tillatet-axel-boggi-och-trippelaxeltryck/" target="_blank" rel="noreferrer">
              Tillåtet axel-, boggi- och trippelaxeltryck
            </a>
            ,{' '}
            <a href="https://www.transportstyrelsen.se/sv/vagtrafik/Yrkestrafik/Gods-och-buss/Matt-och-vikt/viktbestammelser/Bruttoviktstabeller/" target="_blank" rel="noreferrer">
              Bruttoviktstabeller
            </a>
          </li>
          <li>
            "Lasta lagligt – Vikt- och dimensionsbestämmelser för tunga fordon" (uppl. 2025):{' '}
            <a href="https://www.trafiktillstand.se/wp-content/uploads/2025/04/lasta-lagligt.pdf" target="_blank" rel="noreferrer">
              PDF
            </a>
          </li>
          <li>Fullständig dokumentation: docs/ i projektets repository (FYSIK.md, REGLER.md, FORDON_EAO533.md).</li>
        </ul>
      </div>
    </div>
  );
}
