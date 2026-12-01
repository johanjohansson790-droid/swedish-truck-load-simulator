import {
  clampDeckHeight,
  defaultDoubleDeck,
  DOUBLE_DECK_MODEL,
  doubleDeckClearanceUnder,
  doubleDeckSectionLoads,
  sectionCountForLength,
  type DoubleDeckConfig,
} from '../../cargo/doubleDeck';
import {
  clampThermoWallU,
  defaultThermoWall,
  TEMP_ZONES,
  THERMO_WALL_MODEL,
  type ThermoWallConfig,
} from '../../cargo/thermoWall';
import { DEFAULT_FLOOR_HEIGHT_M, cargoSpaceOf } from '../../cargo/scenario';
import type { CargoItem, TempZone } from '../../cargo/types';
import {
  DOCK_LEVEL_MODEL,
  evaluateDockLevel,
  idealEcasOffsetMm,
} from '../../physics/dockLeveling';
import type { VehicleProfile } from '../../vehicles/types';

export interface BodyEquipPanelProps {
  vehicle: VehicleProfile;
  items: CargoItem[];
  unitLabel: string;
  doubleDeck?: DoubleDeckConfig;
  activeDeckLevel: 1 | 2;
  onActiveDeckLevel: (lvl: 1 | 2) => void;
  onDoubleDeckChange: (cfg: DoubleDeckConfig | undefined, replace?: boolean) => void;
  thermoWall?: ThermoWallConfig;
  onThermoWallChange: (cfg: ThermoWallConfig | undefined, replace?: boolean) => void;
  ecasOffset_mm: number;
  onEcasChange: (mm: number, replace?: boolean) => void;
  sideWallOpen: boolean;
  onToggleSideWall: () => void;
  showEcasAndSideWall: boolean;
}

const ZONE_KEYS: TempZone[] = ['frozen', 'chilled', 'ambient', 'heated'];
const nf1 = (x: number) => x.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const nf2 = (x: number) => x.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Kontrollpanel för påbyggnad & kajfunktioner (Fritt läge):
 *  - Dubbla lastplan (bomplan / Plan 2) med sektionsbärighet och bomhöjd
 *  - ECAS luftfjädring vid lastkaj (−90..+110 mm) & öppningsbar 4-bladig viksida (O)
 *  - 2-zons flyttbar isolerad mellanvägg & termolast (Frys / Kyl / Torr / Värme)
 */
export function BodyEquipPanel({
  vehicle,
  items,
  unitLabel,
  doubleDeck,
  activeDeckLevel,
  onActiveDeckLevel,
  onDoubleDeckChange,
  thermoWall,
  onThermoWallChange,
  ecasOffset_mm,
  onEcasChange,
  sideWallOpen,
  onToggleSideWall,
  showEcasAndSideWall,
}: BodyEquipPanelProps) {
  const space = cargoSpaceOf(vehicle);
  const floorH = vehicle.cargoSpace.floorHeight_mm != null ? vehicle.cargoSpace.floorHeight_mm / 1000 : DEFAULT_FLOOR_HEIGHT_M;
  const ddOn = Boolean(doubleDeck?.enabled);
  const twOn = Boolean(thermoWall?.enabled);
  const ddCfg = doubleDeck ?? defaultDoubleDeck(space.length);
  const twCfg = thermoWall ?? defaultThermoWall(space.length);
  const secCount = sectionCountForLength(space.length);
  const secLoads = ddOn ? doubleDeckSectionLoads(items, space.length, ddCfg) : [];
  const loadBySec = new Map(secLoads.map((s) => [s.index, s]));
  const clearUnder = ddOn ? doubleDeckClearanceUnder(ddCfg) : null;
  const clearOver = ddOn && space.height != null ? Math.max(0, space.height - ddCfg.deckHeight_m) : null;
  const dockEval = evaluateDockLevel(floorH, ecasOffset_mm);
  const idealMm = idealEcasOffsetMm(floorH);
  const hasLeftSide = vehicle.bodyAccess?.left === true;

  const toggleDoubleDeck = () => {
    if (ddOn) {
      onDoubleDeckChange({ ...ddCfg, enabled: false }, false);
      onActiveDeckLevel(1);
    } else {
      const fresh = doubleDeck
        ? { ...doubleDeck, enabled: true }
        : { ...defaultDoubleDeck(space.length, true) };
      onDoubleDeckChange(fresh, false);
    }
  };

  const toggleSection = (idx: number) => {
    const has = ddCfg.sections.includes(idx);
    const next = has
      ? ddCfg.sections.filter((k) => k !== idx)
      : [...ddCfg.sections, idx].sort((a, b) => a - b);
    onDoubleDeckChange({ ...ddCfg, enabled: true, sections: next }, false);
  };

  const toggleThermoWall = () => {
    if (twOn) {
      onThermoWallChange({ ...twCfg, enabled: false }, false);
    } else {
      const fresh = thermoWall
        ? { ...thermoWall, enabled: true }
        : { ...defaultThermoWall(space.length), enabled: true };
      onThermoWallChange(fresh, false);
    }
  };

  return (
    <div className="panel body-equip">
      <div className="be-head">
        <h2>Påbyggnad &amp; Kaj ({unitLabel})</h2>
        <span className="small muted">Typvärden</span>
      </div>

      {/* 1. Dubbla lastplan (Bomplan / Plan 2) */}
      <div className="be-card">
        <div className="be-row">
          <div>
            <strong>Dubbla lastplan (Bomplan)</strong>
            <div className="small muted">
              {ddOn
                ? `${ddCfg.sections.length} aktiva sektioner (${ddCfg.sections.length * DOUBLE_DECK_MODEL.beamPairMass_kg} kg)`
                : 'Lastning i två plan med flyttbara aluminiumbommar'}
            </div>
          </div>
          <button type="button" className={`btn small ${ddOn ? 'sel' : ''}`} onClick={toggleDoubleDeck}>
            {ddOn ? 'På' : 'Av'}
          </button>
        </div>

        {ddOn && (
          <div className="be-body">
            <div className="seg" role="radiogroup" aria-label="Aktivt lastplan vid placering">
              <button
                type="button"
                role="radio"
                aria-checked={activeDeckLevel === 1}
                className={`btn small ${activeDeckLevel === 1 ? 'sel' : ''}`}
                onClick={() => onActiveDeckLevel(1)}
              >
                Plan 1 (Golv)
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={activeDeckLevel === 2}
                className={`btn small ${activeDeckLevel === 2 ? 'sel' : ''}`}
                onClick={() => onActiveDeckLevel(2)}
              >
                Plan 2 (Bomplan)
              </button>
            </div>

            <label className="be-slider">
              <div className="be-row small">
                <span>Bomhöjd (Plan 2)</span>
                <strong className="num">{nf2(ddCfg.deckHeight_m)} m</strong>
              </div>
              <input
                type="range"
                min={DOUBLE_DECK_MODEL.minHeight_m}
                max={DOUBLE_DECK_MODEL.maxHeight_m}
                step={0.01}
                value={ddCfg.deckHeight_m}
                onChange={(e) =>
                  onDoubleDeckChange({ ...ddCfg, deckHeight_m: clampDeckHeight(parseFloat(e.target.value)) }, true)
                }
              />
              <div className="small muted num">
                Frihöjd Plan 1: {clearUnder != null ? `${nf2(clearUnder)} m` : '–'}
                {clearOver != null ? ` · Plan 2 upp till tak: ${nf2(clearOver)} m` : ''}
              </div>
            </label>

            <div className="be-sections" aria-label="Bomsektioner">
              {Array.from({ length: secCount }, (_, idx) => {
                const active = ddCfg.sections.includes(idx);
                const sec = loadBySec.get(idx);
                const massKg = sec?.mass_kg ?? 0;
                const limKg = ddCfg.maxSectionLoad_kg ?? DOUBLE_DECK_MODEL.defaultMaxSectionLoad_kg;
                const over = Boolean(sec?.over);
                const pct = Math.min(100, Math.round((massKg / limKg) * 100));
                const col = over ? 'var(--over)' : pct > 80 ? 'var(--near)' : 'var(--ok)';
                return (
                  <button
                    key={idx}
                    type="button"
                    className={`be-sec-btn ${active ? 'on' : ''} ${over ? 'over' : ''}`}
                    onClick={() => toggleSection(idx)}
                    title={`Sektion ${idx + 1}: ${Math.round(massKg)} / ${limKg} kg`}
                  >
                    <span>S{idx + 1}</span>
                    <small className="num">{active ? `${Math.round(massKg)} kg` : 'Av'}</small>
                    {active && <i style={{ width: `${pct}%`, background: col }} />}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* 2. ECAS Kajhöjd & 4-bladig Viksida */}
      {showEcasAndSideWall && (
        <div className="be-card">
          <div className="be-row">
            <div>
              <strong>ECAS Kajhöjd &amp; Viksida</strong>
              <div className="small muted num">
                Flak {nf2(dockEval.effectiveFloor_m)} m (kaj {nf2(DOCK_LEVEL_MODEL.dockHeight_m)} m ·{' '}
                {dockEval.delta_mm >= 0 ? `+${dockEval.delta_mm}` : `${dockEval.delta_mm}`} mm)
              </div>
            </div>
            {hasLeftSide && (
              <button
                type="button"
                className={`btn small ${sideWallOpen ? 'sel' : ''}`}
                onClick={onToggleSideWall}
                title="Öppna/stäng vänster 4-bladig viksida (O)"
              >
                Viksida {sideWallOpen ? 'Öppen' : 'Stängd'} <kbd>O</kbd>
              </button>
            )}
          </div>

          <div className="be-body">
            <label className="be-slider">
              <div className="be-row small">
                <span>Luftfjädring (ECAS)</span>
                <strong className="num">
                  {ecasOffset_mm > 0 ? `+${ecasOffset_mm}` : ecasOffset_mm} mm
                </strong>
              </div>
              <input
                type="range"
                min={DOCK_LEVEL_MODEL.minOffset_mm}
                max={DOCK_LEVEL_MODEL.maxOffset_mm}
                step={5}
                value={ecasOffset_mm}
                onChange={(e) => onEcasChange(parseInt(e.target.value, 10), true)}
              />
            </label>
            <div className="row">
              <button type="button" className="btn small" onClick={() => onEcasChange(idealMm, false)}>
                Auto-nivellera ({idealMm >= 0 ? `+${idealMm}` : idealMm} mm)
              </button>
              <button
                type="button"
                className={`btn small ${ecasOffset_mm === 0 ? 'sel' : ''}`}
                onClick={() => onEcasChange(0, false)}
              >
                Körläge (0 mm)
              </button>
            </div>
            <div
              className={`be-badge small ${dockEval.status === 'level' ? 'ok' : dockEval.status === 'sloped' ? 'warn' : 'bad'}`}
            >
              {dockEval.status === 'level'
                ? `✔ Kajbrygga i nivå (${nf1(Math.abs(dockEval.slopePct))} % · dragkraft ~${Math.round(dockEval.manualPull_N)} N)`
                : dockEval.warning}
            </div>
          </div>
        </div>
      )}

      {/* 3. 2-zons Flyttbar Isolerad Mellanvägg (Termolast) */}
      <div className="be-card">
        <div className="be-row">
          <div>
            <strong>2-zons Mellanvägg (Termo)</strong>
            <div className="small muted">
              {twOn
                ? `${TEMP_ZONES[twCfg.frontZone].short} | ${TEMP_ZONES[twCfg.rearZone].short} · ${THERMO_WALL_MODEL.mass_kg} kg`
                : 'Delar skåpet i två temperaturzoner (+ formbundet stöd)'}
            </div>
          </div>
          <button type="button" className={`btn small ${twOn ? 'sel' : ''}`} onClick={toggleThermoWall}>
            {twOn ? 'På' : 'Av'}
          </button>
        </div>

        {twOn && (
          <div className="be-body">
            <label className="be-slider">
              <div className="be-row small">
                <span>Väggens läge från framstam</span>
                <strong className="num">
                  {nf2(twCfg.u_m)} m (bak {nf2(Math.max(0, space.length - twCfg.u_m))} m)
                </strong>
              </div>
              <input
                type="range"
                min={THERMO_WALL_MODEL.minMargin_m}
                max={Math.max(THERMO_WALL_MODEL.minMargin_m, space.length - THERMO_WALL_MODEL.minMargin_m)}
                step={0.05}
                value={twCfg.u_m}
                onChange={(e) =>
                  onThermoWallChange(
                    { ...twCfg, u_m: clampThermoWallU(parseFloat(e.target.value), space.length) },
                    true,
                  )
                }
              />
            </label>

            <div className="be-zones">
              <label className="field">
                <span>Främre zon (0–{nf2(twCfg.u_m)} m)</span>
                <select
                  value={twCfg.frontZone}
                  onChange={(e) =>
                    onThermoWallChange({ ...twCfg, frontZone: e.target.value as TempZone }, false)
                  }
                >
                  {ZONE_KEYS.map((z) => (
                    <option key={z} value={z}>
                      {TEMP_ZONES[z].label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Bakre zon ({nf2(twCfg.u_m)}–{nf2(space.length)} m)</span>
                <select
                  value={twCfg.rearZone}
                  onChange={(e) =>
                    onThermoWallChange({ ...twCfg, rearZone: e.target.value as TempZone }, false)
                  }
                >
                  {ZONE_KEYS.map((z) => (
                    <option key={z} value={z}>
                      {TEMP_ZONES[z].label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <label className="checkline small">
              <input
                type="checkbox"
                checked={twCfg.lockedInRails}
                onChange={(e) =>
                  onThermoWallChange({ ...twCfg, lockedInRails: e.target.checked }, false)
                }
              />
              <span>Låst i sidoskenor (ger formbundet stöd framåt/bakåt i Lastsäkring)</span>
            </label>

            {twCfg.lockedInRails && (
              <label className="field">
                <span>Märkt låskapacitet (daN, enligt väggens typskylt)</span>
                <input
                  type="number"
                  min={100}
                  max={5000}
                  step={50}
                  placeholder={`okänd (typvärde ${THERMO_WALL_MODEL.blockingCapacity_daN} daN)`}
                  value={twCfg.ratedCapacity_daN ?? ''}
                  onChange={(e) => {
                    const raw = e.target.value.trim();
                    const parsed = raw === '' ? null : Math.max(0, Number(raw));
                    onThermoWallChange(
                      { ...twCfg, ratedCapacity_daN: parsed !== null && Number.isFinite(parsed) && parsed > 0 ? parsed : null },
                      false,
                    );
                  }}
                  aria-label="Mellanväggens märkta kapacitet i daN"
                />
                <span className="small muted">
                  {twCfg.ratedCapacity_daN && twCfg.ratedCapacity_daN > 0
                    ? `Prövas skarpt mot märkt ${twCfg.ratedCapacity_daN.toLocaleString('sv-SE')} daN (kan godkännas i Lastsäkring).`
                    : `Utan märkt uppgift prövas lasten mot uppskattat typvärde (${THERMO_WALL_MODEL.blockingCapacity_daN} daN) och blir "kan inte fastställas" under gräns.`}
                </span>
              </label>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
