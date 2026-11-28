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
            <strong>Fordonsuppgifter för EAO533:</strong> vikter, tekniska gränser (framaxel 8 000 kg, bakboggi 19 000 kg),
            axelavstånd och mått är kontrollerade mot Transportstyrelsen (2026-11-27). Gränserna per bakaxel (11 500 / 7 500
            kg) är Scanias modellvärden. Tomvikterna per axel och avståndet framaxel → framstam är <em>inte</em> uppmätta.
          </li>
          <li>
            <strong>Boggins fördelning</strong> mellan drivaxel och stödaxel kan inte bestämmas med statisk jämvikt. Simulatorn
            använder en kalibrerbar modell (startvärde 60/40 av lasttillskottet, ±8 procentenheter) och visar resultatet som ett
            osäkerhetsband. Kalibrera med axelvåg.
          </li>
          <li>
            <strong>Regeldata</strong> (axel-, boggi-, trippelaxeltryck och bruttoviktstabeller bilaga 1–4) är verifierade mot
            Trafikförordningen (1998:1276) i lydelse t.o.m. SFS 2026:1052, hämtad 2026-11-27. Där uppgift om fordonet saknas
            (t.ex. dubbelmontage/luftfjädring) visas "kan inte fastställas".
          </li>
          <li>
            <strong>Kontrollvägningen i spelet</strong> är ett stickprov inom fordonsdatans osäkerhet (samma modell som
            osäkerhetsbanden). Överlastavgiften räknas enligt lag (1972:435) om överlastavgift, lydelse t.o.m. SFS 2024:1090:
            1 000 kg avdrag per axel (2 000 kg för boggi), grundbelopp 2 000 kr och 400–1 000 kr per 100 kg. Böter ingår inte.
          </li>
          <li>
            Lokala begränsningar (vägskyltar, broar, tjälskador, dispenser) ingår inte. Lastsäkring (minst 0,8 g framåt,
            0,5 g bakåt och åt sidorna enligt TSFS 2017:25) beräknas inte ännu.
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
          <li>
            <a href="https://www.riksdagen.se/sv/dokument-och-lagar/dokument/svensk-forfattningssamling/trafikforordning-19981276_sfs-1998-1276/" target="_blank" rel="noreferrer">
              Trafikförordning (1998:1276)
            </a>{' '}
            4 kap. 12 § och bilaga 1–4, lydelse t.o.m. SFS 2026:1052 (primärkälla).
          </li>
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
