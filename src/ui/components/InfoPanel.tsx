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
            <strong>Fordonsuppgifter (CMO123 &amp; EAO533):</strong> vikter, tekniska gränser, kopplingsdata, axelavstånd och
            mått är hämtade från Transportstyrelsen (2026-11-27/28). För CMO123 (Volvo FH 460 LNG 6×2) finns även vågmätta
            axellaster och lastberoende boggikurva; för EAO533 (Scania G 370 B6x2*4NA) saknas uppmätta tomvikter per axel.
            Uppgifter som inte verifierats märks med tydlig status och visas som osäkerhetsband eller "kan inte fastställas".
          </li>
          <li>
            <strong>Boggins fördelning</strong> mellan drivaxel och stödaxel kan inte bestämmas med statisk jämvikt. Simulatorn
            använder kalibrerbara boggimodeller (fast fördelning eller lastberoende kurva) och redovisar osäkerhetsband.
            Kalibrera mot axelvåg under <em>Verktyg → Fordon, vägning och kalibrering</em>.
          </li>
          <li>
            <strong>Regeldata</strong> (axel-, boggi-, trippelaxeltryck, bruttoviktstabeller bilaga 1–4 och fordonståg enligt
            4 kap. 13 §) är verifierade mot Trafikförordningen (1998:1276) i lydelse t.o.m. SFS 2026:1052. Kopplingsberäkningar
            (D/Dc/V) följer UNECE R55. Där villkor saknas visas "kan inte fastställas".
          </li>
          <li>
            <strong>Lastsäkring</strong> beräknas enligt TSFS 2017:25 (0,8 g framåt, 0,5 g bakåt och i sidled, friktionstabell
            bilaga 1, samt 8 § klossning/vagga för rullande cylindriskt gods), EN 12642 (kod L/XL) och EN 12195-1
            (överfallssurrning, grimma, diagonalsurrning och spärrbalkar).
          </li>
          <li>
            <strong>Ekipagelastning &amp; typsläp (Kajport B):</strong> de lastbara typsläpen (12 t/18 t centralaxelsläp,
            32 t/38 t BK4 fullsläp) är <em>antagna typsläp</em> (ej registrerade fordonsprofiler). Flakmeter (LDM) och
            EUR-pallplatser är planeringsmått som inte påverkar laglighetsbedömningen.
          </li>
          <li>
            <strong>Kontrollvägningen i spelet</strong> är ett stickprov inom fordonsdatans osäkerhet (samma modell som
            osäkerhetsbanden). Överlastavgiften räknas enligt lag (1972:435) om överlastavgift, lydelse t.o.m. SFS 2024:1090
            (inklusive 4 § för fordonståg): 1 000 kg avdrag per axel (2 000 kg boggi; 500 kg per axel vid bruttovikt),
            grundbelopp 2 000 kr och 400–1 000 kr per 100 kg. Böter ingår inte.
          </li>
          <li>
            Lokala begränsningar (vägskyltar, broar, tjälskador, dispenser) ingår inte.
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
          <li>Fullständig dokumentation: docs/ i projektets repository (FYSIK.md, REGLER.md, FORDON_CMO123.md, FORDON_EAO533.md, SPEL_3D.md).</li>
        </ul>
      </div>
    </div>
  );
}
