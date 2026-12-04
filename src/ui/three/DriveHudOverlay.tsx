import type { Dispatch, MutableRefObject, ReactNode, RefObject, SetStateAction } from 'react';
import { formatTrackRecord, TRACK_PRESETS, type TrackId, type TrackRecords } from '../../game/drivingTests';
import { DRIVE_TEST, type DriveMode } from '../../physics/drive';
import type { VebStage } from '../../physics/driverControls';
import { FORKLIFT_SPECS, type ForkliftKind } from '../../physics/forklift';
import type { TrailerBrakeMode } from '../../physics/pneumatics';
import { resolvePowertrain } from '../../physics/powertrain';
import { ISO_ROAD_CLASSES, type IsoRoadClass } from '../../physics/suspension';
import type { TrailerAxleLiftMode } from '../../physics/tractionAssist';
import {
  TRAILER_LOAD_PRESETS,
  TRAILER_PRESETS,
  type TrailerLoadPreset,
  type TrailerPresetId,
} from '../../physics/trailer';
import type { BlowoutWheel } from '../../physics/tyres';
import { G } from '../../physics/units';
import { WIND_PRESETS, type WindPresetId } from '../../physics/wind';
import type { VehicleProfile } from '../../vehicles/types';
import { PowertrainHud, type PowertrainHudSample } from '../components/PowertrainHud';
import { RouteHud, type RouteHudSnapshot } from '../components/RouteHud';
import { sfx } from '../sound';
import { computeDriveHudBounds, computePipLayout } from './cameraConfig';
import { fmtKg } from './sceneHelpers';
import {
  DRIVE_CAM_LABEL,
  type DriveCam,
  type DriveHudState,
  type ForkliftHudState,
  type ForkliftTouchState,
  type MirrorMode,
  type TestDriveSpec,
  type TestHudState,
  type TouchDriveState,
  type TouchPressedState,
  type TrajectoryMode,
} from './sceneTypes';

export interface TestDriveHudOverlayProps {
  testDrive: TestDriveSpec;
  testHud: TestHudState;
  vehicle: VehicleProfile;
  viewportSize: { w: number; h: number };
  trackBottomPx: number;
  trackStackRef: RefObject<HTMLDivElement>;
  touchUi: boolean;
  touchPressed: TouchPressedState;
  setTouchPressed: Dispatch<SetStateAction<TouchPressedState>>;
  touchCtrlRef: MutableRefObject<TouchDriveState>;
  analogSteer: number;
  setAnalogSteer: Dispatch<SetStateAction<number>>;
  sliderPtrIdRef: MutableRefObject<number | null>;
  activeTrack: TrackId;
  trackRecords: TrackRecords;
  jumpToTrack: (id: TrackId) => void;
  trailerId: TrailerPresetId;
  selectTrailer: (id: TrailerPresetId) => void;
  triggerCoupleToggle: () => void;
  trailerLoadPreset: TrailerLoadPreset;
  selectTrailerLoadPreset: (preset: TrailerLoadPreset) => void;
  gradePct: number;
  selectGrade: (pct: number) => void;
  windId: WindPresetId;
  selectWind: (id: WindPresetId) => void;
  isoRoadClass: IsoRoadClass;
  selectIsoRoad: (cls: IsoRoadClass) => void;
  treadDepthMm: number;
  selectTreadDepth: (mm: 10 | 2) => void;
  blowoutWheel: BlowoutWheel;
  triggerBlowoutWheel: (w: BlowoutWheel) => void;
  trailerBrakeMode: TrailerBrakeMode;
  selectTrailerBrakeMode: (mode: TrailerBrakeMode) => void;
  escEnabled: boolean;
  toggleEsc: () => void;
  dollyLock: boolean;
  toggleDollyLock: () => void;
  cruiseEnabled: boolean;
  cruiseTargetKmh: number;
  toggleCruise: (currentSpeedKmh?: number) => void;
  adjustCruiseKmh: (delta: number) => void;
  driveMode: DriveMode;
  cycleDriveMode: () => void;
  crawlerGear: boolean;
  toggleCrawlerGear: () => void;
  tractionAssist: boolean;
  toggleTractionAssist: () => void;
  trailerAxleLiftMode: TrailerAxleLiftMode;
  cycleTrailerAxleLift: () => void;
  tagReverseLock: boolean;
  toggleTagReverseLock: () => void;
  driveLabOpen: boolean;
  setDriveLabOpen: Dispatch<SetStateAction<boolean>>;
  chassisLabModified?: boolean;
  renderDriveLab?: (activeTrailerId: TrailerPresetId) => ReactNode;
  driveCam: DriveCam;
  cycleDriveCam: () => void;
  onRecenterDriveCam: () => void;
  onOpenCameraSettings?: () => void;
  mirrorMode: MirrorMode;
  cycleMirrorMode: () => void;
  trajMode: TrajectoryMode;
  cycleTrajMode: () => void;
  vebStage: VebStage;
  cycleVebStage: () => void;
  mouseSteer: boolean;
  toggleMouseSteer: () => void;
  reverseHoldSteer: boolean;
  toggleReverseHoldSteer: () => void;
  xrayBox: boolean;
  toggleXrayBox: () => void;
  manualGear: number | null;
  reverseGearRef: MutableRefObject<1 | 2>;
  shiftManualGear: (delta: -1 | 1) => void;
  toggleManualMode: () => void;
  diffLock: boolean;
  toggleDiffLock: () => void;
  blinkerMode: 'off' | 'left' | 'right' | 'hazard';
  toggleBlinker: (target: 'left' | 'right' | 'hazard') => void;
  highBeam: boolean;
  toggleHighBeam: () => void;
  workLights: boolean;
  toggleWorkLights: () => void;
  engineHudOpen: boolean;
  setEngineHudOpen: Dispatch<SetStateAction<boolean>>;
  ptHistory: PowertrainHudSample[];
  routeHudSnap: RouteHudSnapshot | null;
  onRouteUnloadStop1: () => void;
  onRouteCycleTraffic: () => void;
  onRouteRestart: () => void;
  onDriveEnd?: () => void;
  onOpenCareer?: () => void;
}

export function TestDriveHudOverlay(p: TestDriveHudOverlayProps) {
  const { testDrive, testHud, vehicle, viewportSize, trackBottomPx, touchUi, touchPressed, touchCtrlRef } = p;
  const lim = Math.max(0.5, testHud.liveMu * G);
  const gx = Math.max(-1.05, Math.min(1.05, testHud.ay / lim));
  const gy = Math.max(-1.05, Math.min(1.05, -testHud.ax / lim));
  const dotColor = testHud.gripUsage >= 0.9 || testHud.skidding ? '#f85149' : testHud.gripUsage >= 0.7 ? '#d29922' : '#3fb950';
  const rollR = testHud.liveRolloverAy ? Math.min(1, testHud.liveRolloverAy / lim) * 34 : null;
  const pip = computePipLayout(
    viewportSize.w,
    viewportSize.h,
    touchUi,
    testHud.mirrorVisible,
    testHud.mirrorRightVisible,
    testHud.backupCamVisible,
  );
  const hudBounds = computeDriveHudBounds(viewportSize.h, trackBottomPx, touchUi, pip.ptHudBottomPx);

  const bindHold = (key: keyof TouchPressedState) => ({
    onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* äldre webbläsare */
      }
      touchCtrlRef.current[key] = true;
      p.setTouchPressed((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
    },
    onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => {
      e.preventDefault();
      touchCtrlRef.current[key] = false;
      p.setTouchPressed((prev) => (!prev[key] ? prev : { ...prev, [key]: false }));
    },
    onPointerCancel: () => {
      touchCtrlRef.current[key] = false;
      p.setTouchPressed((prev) => (!prev[key] ? prev : { ...prev, [key]: false }));
    },
    onLostPointerCapture: () => {
      touchCtrlRef.current[key] = false;
      p.setTouchPressed((prev) => (!prev[key] ? prev : { ...prev, [key]: false }));
    },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });

  const rpmPct = Math.max(0, Math.min(100, ((testHud.rpm - 600) / 1800) * 100));
  const rpmCol =
    testHud.rpm >= 2150
      ? '#f85149'
      : testHud.rpm >= 1800
        ? '#d29922'
        : testHud.rpm >= 950 && testHud.rpm <= 1450
          ? '#3fb950'
          : '#58a6ff';
  const brkCol = testHud.brakeTemp_C >= 320 ? '#f85149' : testHud.brakeTemp_C >= 220 ? '#d29922' : '#3fb950';
  const wheelColor = (kg: number, halfRef: number) =>
    kg <= 10 ? '#f85149' : kg < halfRef * 0.35 ? '#d29922' : kg > halfRef * 1.45 ? '#f85149' : '#3fb950';
  const wl = testHud.wheelLoads;
  const isTandem6x4 = !wl.tag && vehicle.axles.filter((a) => a.driven).length >= 2;
  const a2Left_kg = isTandem6x4 ? wl.drive.left_kg / 2 : wl.drive.left_kg;
  const a2Right_kg = isTandem6x4 ? wl.drive.right_kg / 2 : wl.drive.right_kg;
  const a3Left_kg = wl.tag ? wl.tag.left_kg : isTandem6x4 ? wl.drive.left_kg / 2 : 0;
  const a3Right_kg = wl.tag ? wl.tag.right_kg : isTandem6x4 ? wl.drive.right_kg / 2 : 0;
  const fRef = Math.max(1000, (wl.front.left_kg + wl.front.right_kg) / 2);
  const dRef = Math.max(1000, (a2Left_kg + a2Right_kg) / 2);
  const tRef = wl.tag ? Math.max(800, (wl.tag.left_kg + wl.tag.right_kg) / 2) : isTandem6x4 ? dRef : 1000;
  const t1k = (kg: number) => (kg <= 10 ? '0,0' : (kg / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
  const activePreset = TRACK_PRESETS.find((pr) => pr.id === p.activeTrack);
  const blowoutLbl =
    testHud.blowout === 'FL'
      ? 'VF'
      : testHud.blowout === 'FR'
        ? 'HF'
        : testHud.blowout === 'RL'
          ? 'VB'
          : testHud.blowout === 'RR'
            ? 'HB'
            : '';

  return (
    <>
      <div
        ref={p.trackStackRef}
        className={`track-stack ${touchUi ? 'touch-stack' : ''}`}
        style={testDrive.routeMode ? { display: 'none' } : undefined}
      >
        <div className={`track-bar ${touchUi ? 'touch-bar' : ''}`} role="region" aria-label="Provbana och körhjälpmedel">
          <div className="tb-group" role="group" aria-label="Snabbstart provmoment">
            {TRACK_PRESETS.map((pr) => {
              const rec = pr.id !== 'dock' ? p.trackRecords[pr.id] : undefined;
              return (
                <button
                  key={pr.id}
                  type="button"
                  className={`btn ghost small ${p.activeTrack === pr.id ? 'sel' : ''}`}
                  onClick={() => p.jumpToTrack(pr.id)}
                  title={rec ? `${pr.hint} (Personbästa: ${rec.headline})` : pr.hint}
                >
                  {pr.short}
                  {rec && <span className="tb-rec"> {formatTrackRecord(pr.id as Exclude<TrackId, 'dock'>, rec.value)}</span>}
                </button>
              );
            })}
          </div>
          <div className="tb-sep" />
          <div className="tb-group" role="group" aria-label="Typsläp (kärra / 24–25,25 m fullsläp)">
            {(
              [
                { id: 'none', lbl: 'Solo' },
                { id: 'box12', lbl: 'Släp 12 t' },
                { id: 'box18', lbl: 'Släp 18 t' },
                { id: 'full32', lbl: 'Fullsläp 32 t' },
                { id: 'full38', lbl: 'BK4 38 t' },
              ] as { id: TrailerPresetId; lbl: string }[]
            ).map((tr) => (
              <button
                key={tr.id}
                type="button"
                className={`btn ghost small ${p.trailerId === tr.id ? 'sel' : ''}`}
                onClick={() => p.selectTrailer(tr.id)}
                title={
                  tr.id === 'none'
                    ? 'Ensam lastbil utan släp'
                    : `${TRAILER_PRESETS[tr.id].note} – testa inskärning, bakåtförstärkning (RWA) och tungt ekipage!`
                }
              >
                {tr.lbl}
              </button>
            ))}
            {(p.trailerId !== 'none' || testHud.parkedTrailerLabel) && (
              <button
                type="button"
                className={`btn ghost small ${testHud.couplingAlign?.canLatch ? 'sel' : ''}`}
                onClick={p.triggerCoupleToggle}
                title={
                  p.trailerId !== 'none'
                    ? 'Koppla loss släpet fysiskt här på gården (sänker stödben & lägger hjulklossar, kräver låg fart) – tangent T'
                    : 'Backa mot släpets dragögla med VBG-kameran och lås kopplingen (tangent T)'
                }
              >
                {p.trailerId !== 'none'
                  ? 'Koppla loss'
                  : testHud.couplingAlign?.canLatch
                    ? '✔ Lås VBG'
                    : 'Koppla till'}{' '}
                <kbd>T</kbd>
              </button>
            )}
          </div>
          {p.trailerId !== 'none' && (
            <>
              <div className="tb-sep" />
              <div className="tb-group" role="group" aria-label="Släpets lastfördelning">
                {testDrive.loadedTrailerSpec?.id === p.trailerId ? (
                  <span className="btn ghost small sel" title="Släpet använder din verkliga lastfördelning från Kajport B!">
                    Kajport B-last
                  </span>
                ) : (
                  (['balanced', 'front', 'rear', 'high'] as TrailerLoadPreset[]).map((pr) => (
                    <button
                      key={pr}
                      type="button"
                      className={`btn ghost small ${p.trailerLoadPreset === pr ? 'sel' : ''}`}
                      onClick={() => p.selectTrailerLoadPreset(pr)}
                      title={`${TRAILER_LOAD_PRESETS[pr].label}: ${TRAILER_LOAD_PRESETS[pr].note} (tryck X för genomsikt i släpskåpet)`}
                    >
                      {TRAILER_LOAD_PRESETS[pr].short}
                    </button>
                  ))
                )}
              </div>
            </>
          )}
          <div className="tb-sep" />
          <div className="tb-group" role="group" aria-label="Körbar backlutning">
            {[
              { pct: 0, lbl: '0 %' },
              { pct: 8, lbl: '+8 %' },
              { pct: 10, lbl: '+10 %' },
              { pct: -8, lbl: '−8 %' },
            ].map((gOpt) => (
              <button
                key={gOpt.pct}
                type="button"
                className={`btn ghost small ${p.gradePct === gOpt.pct ? 'sel' : ''}`}
                onClick={() => p.selectGrade(gOpt.pct)}
                title="Simulerad väglutning (testa motorbroms VEB+ i nedförsbacke eller dragkraft uppför)"
              >
                {gOpt.lbl}
              </button>
            ))}
          </div>
          <div className="tb-sep" />
          <div className="tb-group" role="group" aria-label="Sidvind och stormbyar">
            {(['calm', 'gale', 'storm'] as WindPresetId[]).map((wid) => {
              const wp = WIND_PRESETS[wid];
              return (
                <button
                  key={wid}
                  type="button"
                  className={`btn ghost small ${p.windId === wid ? 'sel' : ''}`}
                  onClick={() => p.selectWind(wid)}
                  title={`${wp.label} – påverkar sidokraft, krängning och girbalans på skåp och släp`}
                >
                  {wp.short}
                </button>
              );
            })}
          </div>
          <div className="tb-sep" />
          <div className="tb-group" role="group" aria-label="ISO 8608 vägprofil">
            {(['A', 'B', 'C'] as IsoRoadClass[]).map((cls) => (
              <button
                key={cls}
                type="button"
                className={`btn ghost small ${p.isoRoadClass === cls ? 'sel' : ''}`}
                onClick={() => p.selectIsoRoad(cls)}
                title={ISO_ROAD_CLASSES[cls].note}
              >
                {ISO_ROAD_CLASSES[cls].short}
              </button>
            ))}
          </div>
          <div className="tb-sep" />
          <div className="tb-group" role="group" aria-label="Däckens mönsterdjup">
            {([10, 2] as const).map((mm) => (
              <button
                key={mm}
                type="button"
                className={`btn ghost small ${p.treadDepthMm === mm ? 'sel' : ''}`}
                onClick={() => p.selectTreadDepth(mm)}
                title={mm === 10 ? 'Fräscha 10 mm lastbilsdäck (högre vattenplaningsgräns)' : 'Slitna 2 mm däck – vattenplanar långt tidigare i 6 mm vattenbassängen!'}
              >
                Däck {mm} mm
              </button>
            ))}
          </div>
          <div className="tb-sep" />
          <div className="tb-group" role="group" aria-label="Simulera däckpunktering">
            {(
              [
                { id: 'none', lbl: 'Däck OK', tip: 'Alla däck hela (normalt rullmotstånd och kurvstyvhet)' },
                { id: 'FL', lbl: 'Punka VF', tip: 'Punktering vänster framhjul (enkelhjul) – kraftigt vänsterdrag och styrryck!' },
                { id: 'FR', lbl: 'Punka HF', tip: 'Punktering höger framhjul (enkelhjul) – kraftigt högerdrag och styrryck!' },
                { id: 'RL', lbl: 'Punka VB', tip: 'Punktering vänster drivhjul (dubbelmontage) – mildare sidodrag då grannhjulet bär!' },
                { id: 'RR', lbl: 'Punka HB', tip: 'Punktering höger drivhjul (dubbelmontage) – mildare sidodrag då grannhjulet bär!' },
              ] as { id: BlowoutWheel; lbl: string; tip: string }[]
            ).map((b) => (
              <button
                key={b.id}
                type="button"
                className={`btn ghost small ${p.blowoutWheel === b.id ? 'sel' : ''}`}
                onClick={() => p.triggerBlowoutWheel(b.id)}
                title={b.tip}
              >
                {b.lbl}
              </button>
            ))}
          </div>
          {p.trailerId !== 'none' && (
            <>
              <div className="tb-sep" />
              <div className="tb-group" role="group" aria-label="Släpbroms DUOMATIC">
                {(
                  [
                    { id: 'ebs', lbl: 'Släp EBS' },
                    { id: 'delayed', lbl: 'Släp fördröjd' },
                  ] as { id: TrailerBrakeMode; lbl: string }[]
                ).map((bm) => (
                  <button
                    key={bm.id}
                    type="button"
                    className={`btn ghost small ${p.trailerBrakeMode === bm.id ? 'sel' : ''}`}
                    onClick={() => p.selectTrailerBrakeMode(bm.id)}
                    title={
                      bm.id === 'ebs'
                        ? 'EBS-synkroniserad släpbroms med lätt förinställning (sträcker ekipaget enligt UNECE R13 bilaga 10)'
                        : 'Fördröjd pneumatisk släpventil (τ = 0,46 s) – släpet skjuter på dragkroken i början av inbromsning!'
                    }
                  >
                    {bm.lbl}
                  </button>
                ))}
              </div>
            </>
          )}
          <div className="tb-sep" />
          <button
            type="button"
            className={`btn ghost small ${p.escEnabled ? 'sel' : ''}`}
            onClick={p.toggleEsc}
            title="Elektronisk stabilitets- och vältprevention (ESC / RSP / ASR) – tangent E"
          >
            ESC {p.escEnabled ? 'PÅ' : 'AV'} <kbd>E</kbd>
          </button>
          {(p.trailerId === 'full32' || p.trailerId === 'full38') && (
            <button
              type="button"
              className={`btn ghost small ${p.dollyLock ? 'sel' : ''}`}
              onClick={p.toggleDollyLock}
              title="Pneumatisk dolly-/vändkransspärr (< 15 km/h) – låser bakre leden ψ₂ så 24/25,25 m fullsläp backar stabilt som ett 1-ledssläp! (U)"
            >
              Dollyspärr {p.dollyLock ? 'LÅST' : 'FRI'} <kbd>U</kbd>
            </button>
          )}
          <button
            type="button"
            className={`btn ghost small ${p.cruiseEnabled ? 'sel' : ''}`}
            onClick={() => p.toggleCruise(Math.abs(testHud.v) * 3.6)}
            title="Farthållare & utförsfarthållare (I-Cruise + automatisk VEB+-broms i nedförsbackar) – F på/av, +/− ändrar ±5 km/h"
          >
            CC {p.cruiseEnabled ? `${p.cruiseTargetKmh} km/h` : 'AV'} <kbd>F</kbd>
          </button>
          <div className="tb-sep" />
          <div className="tb-group" role="group" aria-label="I-Shift, boggipress och släpaxel">
            <button
              type="button"
              className={`btn ghost small ${p.driveMode !== 'standard' ? 'sel' : ''}`}
              onClick={p.cycleDriveMode}
              title="I-Shift körläge: Eco (tidig uppväxling + I-Roll frirullning) / Standard / Power (högre varv) – tangent 2"
            >
              {p.driveMode === 'eco' ? 'Eco/I-Roll' : p.driveMode === 'power' ? 'Power' : 'Standard'} <kbd>2</kbd>
            </button>
            <button
              type="button"
              className={`btn ghost small ${p.crawlerGear ? 'sel' : ''}`}
              onClick={p.toggleCrawlerGear}
              title="I-Shift krypväxel C1/RC1 (max 3,6 km/h) för millimeterprecision mot kaj & VBG – tangent 1"
            >
              Kryp C1 <kbd>1</kbd>
            </button>
            {vehicle.axles.length >= 3 && (
              <button
                type="button"
                className={`btn ghost small ${p.tractionAssist ? 'sel' : ''}`}
                onClick={p.toggleTractionAssist}
                title="ECAS Boggipress / Traktionshjälp (EU 1230/2012, ≤ 30 km/h): flyttar upp till +30 % drivaxeltryck från A3 → A2 – tangent P"
              >
                Boggipress <kbd>P</kbd>
              </button>
            )}
            {p.trailerId !== 'none' && (
              <button
                type="button"
                className={`btn ghost small ${p.trailerAxleLiftMode !== 'off' ? 'sel' : ''}`}
                onClick={p.cycleTrailerAxleLift}
                title="Släpets lyftbara 1:a bakaxel (T1/B1): Av → Auto (lyfter vid lätt släp) → Lyft – minskar boggiskrubb & rullmotstånd (3)"
              >
                Släpaxel: {p.trailerAxleLiftMode === 'off' ? 'Av' : p.trailerAxleLiftMode === 'auto' ? 'Auto' : 'Lyft'} <kbd>3</kbd>
              </button>
            )}
            {vehicle.axles.some((a, i) => i > 0 && a.steered) && (
              <button
                type="button"
                className={`btn ghost small ${p.tagReverseLock ? 'sel' : ''}`}
                onClick={p.toggleTagReverseLock}
                title="Backlås på medstyrande stödaxel A3 – låser A3 rakt i backväxel för exakt kajbackning (4)"
              >
                Backlås A3 <kbd>4</kbd>
              </button>
            )}
          </div>
          {p.renderDriveLab && (
            <>
              <div className="tb-sep" />
              <button
                type="button"
                className={`btn ghost small ${p.driveLabOpen || p.chassisLabModified ? 'sel' : ''}`}
                onClick={() => p.setDriveLabOpen((o) => !o)}
                title="Öppna Chassi- & axellabbet live under provkörning – flytta axlar, boggi och släpaxlar direkt på testbanan!"
              >
                Axellabb{p.chassisLabModified ? ' ●' : ''}
              </button>
            </>
          )}
        </div>
        {p.driveLabOpen && p.renderDriveLab && (
          <div className="drive-lab-popover" role="dialog" aria-label="Chassi- & axellabb (live)">
            <div className="drive-lab-head">
              <strong>Chassi- &amp; axellabb (live)</strong>
              <button type="button" className="btn ghost small" onClick={() => p.setDriveLabOpen(false)} aria-label="Stäng Axellabb">
                ✕
              </button>
            </div>
            <div className="drive-lab-body">{p.renderDriveLab(p.trailerId)}</div>
          </div>
        )}
        {testHud.activeTest ? (
          <div className="track-banner active" role="status">
            <strong>{testHud.activeTest.title}:</strong> {testHud.activeTest.progress}
          </div>
        ) : testHud.testResult ? (
          <div className={`track-banner ${testHud.testResult.passed ? 'pass' : 'fail'}`} role="status">
            {testHud.lastWasRecord && <span className="tb-newrec">★ NYTT REKORD! </span>}
            <strong>
              {testHud.testResult.title} – {testHud.testResult.headline}
            </strong>{' '}
            <span>{testHud.testResult.detail}</span>
          </div>
        ) : activePreset && activePreset.id !== 'dock' ? (
          <div className="track-banner hint" role="status">
            <strong>{activePreset.label}:</strong> {activePreset.hint}
          </div>
        ) : null}
      </div>
      {pip.leftMirror && (
        <div
          className={`mirror-frame ${touchUi ? 'mirror-touch' : ''}`}
          style={{ left: pip.leftMirror.x, bottom: pip.leftMirror.y, top: 'auto', right: 'auto', width: pip.leftMirror.w, height: pip.leftMirror.h }}
          aria-hidden="true"
        >
          <span>VÄNSTER BACKSPEGEL</span>
          {testHud.mirrorWideAngle && <em>VIDVINKEL</em>}
        </div>
      )}
      {pip.rightMirror && (
        <div
          className={`mirror-frame mirror-right ${touchUi ? 'mirror-touch' : ''}`}
          style={{ left: pip.rightMirror.x, bottom: pip.rightMirror.y, top: 'auto', right: 'auto', width: pip.rightMirror.w, height: pip.rightMirror.h }}
          aria-hidden="true"
        >
          <span>HÖGER BACKSPEGEL</span>
          {testHud.mirrorWideAngle && <em>VIDVINKEL</em>}
        </div>
      )}
      {pip.backupCam && (
        <div
          className={`backup-cam-frame ${touchUi ? 'backup-touch' : ''} ${testHud.couplingAlign?.canLatch ? 'latch-ready' : ''}`}
          style={{ left: pip.backupCam.x, bottom: pip.backupCam.y, transform: 'none', width: pip.backupCam.w, height: pip.backupCam.h }}
        >
          <div className="bc-head">
            <span>{testHud.parkedTrailerLabel ? 'VBG-KOPPLINGSKAMERA' : 'BACKKAMERA'}</span>
            {testHud.couplingAlign && (
              <em>
                {testHud.couplingAlign.dist_m.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m ·{' '}
                {Math.round(testHud.couplingAlign.latErr_m * 100)} cm
              </em>
            )}
          </div>
          <svg className="bc-grid" viewBox="0 0 240 136" aria-hidden="true">
            <line x1="120" y1="22" x2="120" y2="122" stroke="rgba(240,180,90,0.65)" strokeWidth="1" strokeDasharray="4 4" />
            <line x1="48" y1="118" x2="86" y2="54" stroke="rgba(63,185,80,0.75)" strokeWidth="1.4" />
            <line x1="192" y1="118" x2="154" y2="54" stroke="rgba(63,185,80,0.75)" strokeWidth="1.4" />
            <line x1="66" y1="90" x2="174" y2="90" stroke="rgba(210,153,34,0.65)" strokeWidth="1" />
            <line x1="56" y1="110" x2="184" y2="110" stroke="rgba(248,81,73,0.75)" strokeWidth="1.4" />
          </svg>
          {testHud.couplingAlign && (
            <div className={`bc-hint ${testHud.couplingAlign.canLatch ? 'ok' : ''}`}>
              {testHud.couplingAlign.hint}
            </div>
          )}
        </div>
      )}
      {testHud.mouseSteerActive && (
        <div className="mouse-steer-hud" role="status" aria-label="Musratt aktiv">
          <div className="ms-top">
            <span>🖱 Musratt (N · högerklick centrerar)</span>
            <strong>{Math.round(-testHud.steerDeg)}°</strong>
          </div>
          <div className="ms-track">
            <i className="ms-mid" />
            <b
              className="ms-knob"
              style={{ left: `${Math.max(4, Math.min(96, 50 - (testHud.steerDeg / ((DRIVE_TEST.maxSteer * 180) / Math.PI)) * 46))}%` }}
            />
          </div>
        </div>
      )}
      <div
        className={`test-hud num ${touchUi ? 'touch-top' : ''} ${hudBounds.compact ? 'compact' : ''}`}
        style={{
          maxHeight: `${hudBounds.testHudMaxHeightPx}px`,
          ...(hudBounds.testHudTopPx !== null ? { top: `${hudBounds.testHudTopPx}px` } : {}),
        }}
        aria-live="off"
      >
        <div className="th-head">
          <div style={{ flex: 1, minWidth: 0 }}>
            <div className="th-speed">
              <strong>{Math.round(Math.abs(testHud.v) * 3.6)}</strong> km/h{' '}
              <span
                className={`th-gear ${p.manualGear !== null ? 'man' : ''}`}
                title="Växelläge (M: Auto/Manuell, Q/Z: växla upp/ned framåt eller R2/R1 i back)"
              >
                {testHud.gear === 0
                  ? 'C1'
                  : testHud.gear === -3
                    ? 'RC1'
                    : testHud.gear < 0
                      ? `R${Math.abs(testHud.gear)}`
                      : `${p.manualGear !== null ? 'M' : 'D'}${testHud.gear}`}
              </span>
              {testHud.iRollActive ? (
                <span className="th-cc" title="I-Shift Eco I-Roll frirullning aktiv – motorn kopplas ur på tomgång i lätt medlut">
                  I-ROLL
                </span>
              ) : testHud.driveMode !== 'standard' ? (
                <span className="th-grade">{testHud.driveMode === 'eco' ? 'ECO' : 'PWR'}</span>
              ) : null}
              {(testHud.retarderActive || testHud.vebStage > 0) && (
                <span className="th-veb">
                  {testHud.downhillCruiseBraking ? 'VEB+ AUTO' : testHud.vebStage > 0 ? `VEB ${testHud.vebStage}` : 'VEB+'}
                </span>
              )}
              {testHud.cruiseEnabled && <span className="th-cc">CC {testHud.cruiseTarget_kmh}</span>}
              {testHud.gradePct !== 0 && (
                <span className="th-grade">{testHud.gradePct > 0 ? `+${testHud.gradePct}%` : `${testHud.gradePct}%`}</span>
              )}
            </div>
            <div className="th-rpm" title="Motorvarvtal, aktuellt vridmoment och turboladdtryck (grönt fält 950–1 450 rpm)">
              <i style={{ width: `${rpmPct}%`, background: rpmCol }} />
              <span>
                {Math.round(testHud.rpm)} rpm · {Math.round(testHud.engineTorque_Nm)} Nm · {(testHud.turboBoost * 2.4).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} bar
              </span>
            </div>
            <div className="th-lamps" aria-label="Elektroniska stödsystem">
              <span className={`th-lamp ${testHud.absActive ? 'on warn' : ''}`} title="Låsningsfria bromsar (ABS)">ABS</span>
              <span className={`th-lamp ${testHud.asrActive ? 'on warn' : !testHud.escEnabled ? 'off' : ''}`} title="Antispinn (ASR)">ASR</span>
              <span className={`th-lamp ${testHud.escActive ? 'on warn' : !testHud.escEnabled ? 'off' : ''}`} title="Elektronisk antisladd (ESC)">ESC</span>
              <span className={`th-lamp ${testHud.rspActive ? 'on bad' : !testHud.escEnabled ? 'off' : ''}`} title="Vältprevention (Roll Stability Program)">RSP</span>
              <span
                className={`th-lamp ${testHud.diffLockActive ? 'on warn' : testHud.diffLock ? 'off' : ''}`}
                title={
                  testHud.diffLockActive
                    ? 'Mekanisk diffspärr (DLC) låst på drivaxeln'
                    : testHud.diffLock
                      ? 'Diffspärr begärd – kopplas in automatiskt ≤ 30 km/h'
                      : 'Mekanisk diffspärr (tangent G, aktiv ≤ 30 km/h)'
                }
              >
                DIFF
              </span>
              {Math.abs(testHud.muLeft - testHud.muRight) > 0.05 && (
                <span
                  className="th-lamp on bad"
                  title={`Split-μ! Vänster hjulspår μ = ${testHud.muLeft.toLocaleString('sv-SE', { maximumFractionDigits: 2 })} / Höger hjulspår μ = ${testHud.muRight.toLocaleString('sv-SE', { maximumFractionDigits: 2 })}`}
                >
                  SPLIT-μ {testHud.muLeft.toLocaleString('sv-SE', { maximumFractionDigits: 1 })}/{testHud.muRight.toLocaleString('sv-SE', { maximumFractionDigits: 1 })}
                </span>
              )}
              {testHud.springBrakeActive ? (
                <span className="th-lamp on bad" title="Fjäderbroms aktiverad (< 4,5 bar lufttryck) – stanna och låt kompressorn ladda!">
                  FJÄDERBROMS!
                </span>
              ) : testHud.lowAirWarn ? (
                <span className="th-lamp on bad" title="Lågt lufttryck i bromstankarna (< 6,0 bar)">
                  LUFT!
                </span>
              ) : null}
              {testHud.windSpeed_ms >= 1 && (
                <span
                  className={`th-lamp ${testHud.windSpeed_ms >= 18 ? 'on bad' : 'on warn'}`}
                  title={`Sidvind mot skåpet: ${testHud.windLat_kN.toLocaleString('sv-SE', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} kN tvärkraft`}
                >
                  VIND {Math.round(testHud.windSpeed_ms)} m/s
                </span>
              )}
              {testHud.blowout !== 'none' && (
                <span
                  className="th-lamp on bad"
                  title={`Däckpunktering på ${blowoutLbl} – sidodrag ${(Math.abs(testHud.blowoutYawTorque_Nm) / 1000).toLocaleString('sv-SE', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} kNm`}
                >
                  PUNKA {blowoutLbl}
                </span>
              )}
              {testHud.stretchBrakeActive && (
                <span className="th-lamp on info" title="Släpsträckbroms aktiv (H) – bromsar enbart släpet för att sträcka dragstången i kurva/nedförsbacke">
                  STRÄCK
                </span>
              )}
              {testHud.hillHoldActive && (
                <span className="th-lamp on ok" title="Backstartshjälp (Hill-Hold) håller bromstrycket i motlut tills gas ges!">
                  HILL-HOLD
                </span>
              )}
              {testHud.dollyLockedActive && (
                <span className="th-lamp on ok" title="Pneumatisk vändkransspärr aktiv (< 15 km/h) – ψ₂ låst för stabil fullsläpsbackning!">
                  DOLLY LÅST
                </span>
              )}
              {testHud.tractionAssistActive && (
                <span
                  className="th-lamp on info"
                  title={`ECAS Boggipress aktiv: +${Math.round(testHud.tractionTransfer_kg).toLocaleString('sv-SE')} kg överfört från A3 → A2`}
                >
                  BOGGI +{Math.round(testHud.tractionTransfer_kg / 100) / 10}t
                </span>
              )}
              {testHud.trailerAxleLifted && (
                <span className="th-lamp on ok" title="Släpets 1:a bakaxel (T1/B1) är upplyft – minskat rullmotstånd & boggiskrubb">
                  SLÄPAXEL UPPE
                </span>
              )}
              {testHud.tagReverseLock && testHud.reverse && (
                <span className="th-lamp on info" title="Backlås aktivt: medstyrande stödaxel A3 låst rakt">
                  A3 LÅST
                </span>
              )}
              {testHud.gamepadLabel && (
                <span className="th-lamp on info" title="Ansluten Web Gamepad / USB-ratt & pedaler">
                  🎮 {testHud.gamepadLabel.toUpperCase()}
                </span>
              )}
              {testHud.sloshCount > 0 && (
                <span
                  className={`th-lamp ${testHud.sloshIntensity >= 0.6 ? 'on bad' : testHud.sloshIntensity >= 0.28 ? 'on warn' : 'on info'}`}
                  title={`Vätskeskvalp i ${testHud.sloshCount} delvis fylld${testHud.sloshCount > 1 ? 'a' : ''} tank${testHud.sloshCount > 1 ? 'ar' : ''}`}
                >
                  SKVALP {Math.round(testHud.sloshIntensity * 100)}%
                </span>
              )}
            </div>
            <div className="th-btns">
              <button className="btn ghost small th-cam" onClick={p.cycleDriveCam} title="Byt körkamera inkl. Sidoruta back (C)">
                {DRIVE_CAM_LABEL[p.driveCam]} <kbd>C</kbd>
              </button>
              <button
                type="button"
                className="btn ghost small th-cam"
                onClick={p.onRecenterDriveCam}
                title="Centrera fri kamera och zoom (0, Home eller dubbelklick i vyn)"
                aria-label="Centrera körkamera"
              >
                ⌖<kbd>0</kbd>
              </button>
              {p.onOpenCameraSettings && (
                <button
                  type="button"
                  className="btn ghost small th-cam"
                  onClick={p.onOpenCameraSettings}
                  title="Kamerainställningar (FOV, känslighet, fri kamera, följeavstånd)"
                  aria-label="Kamerainställningar"
                >
                  ⚙
                </button>
              )}
              <button
                className={`btn ghost small th-cam ${p.mirrorMode !== 'off' ? 'sel' : ''}`}
                onClick={p.cycleMirrorMode}
                title="Backspeglar: Auto (båda vid släp/back/hytt) → Alltid båda → Vänster → Av (V)"
              >
                Speglar: {p.mirrorMode === 'auto' ? 'Auto' : p.mirrorMode === 'both' ? 'Båda' : p.mirrorMode === 'left' ? 'Vänster' : 'Av'}{' '}
                <kbd>V</kbd>
              </button>
              <button
                className={`btn ghost small th-cam ${testHud.trajectoryVisible ? 'sel' : ''}`}
                onClick={p.cycleTrajMode}
                title="Prediktiva 3D-spårlinjer på asfalten för bil & släp: Auto → På → Av (J)"
              >
                Spår: {p.trajMode === 'auto' ? 'Auto' : p.trajMode === 'on' ? 'På' : 'Av'} <kbd>J</kbd>
              </button>
              <button
                className={`btn ghost small th-cam ${p.vebStage > 0 || testHud.retarderActive ? 'sel' : ''}`}
                onClick={p.cycleVebStage}
                title="3-stegs VEB+-spak: klicka/tryck B för steg 0→1→2→3, eller håll inne B för 100 % motorbroms!"
              >
                VEB+ {p.vebStage > 0 ? `${p.vebStage}/3` : 'Av'} <kbd>B</kbd>
              </button>
              <button
                className={`btn ghost small th-cam ${p.cruiseEnabled ? 'sel' : ''}`}
                onClick={() => p.toggleCruise(Math.abs(testHud.v) * 3.6)}
                title="Farthållare & utförsfarthållare (F på/av, +/− ändrar ±5 km/h)"
              >
                CC {p.cruiseEnabled ? `${p.cruiseTargetKmh}` : 'Av'} <kbd>F</kbd>
              </button>
              {!touchUi && (
                <button
                  className={`btn ghost small th-cam ${p.mouseSteer ? 'sel' : ''}`}
                  onClick={p.toggleMouseSteer}
                  title="Steglös musstyrning (Musratt) – högerklick centrerar ratten till 0° (N)"
                >
                  Musratt <kbd>N</kbd>
                </button>
              )}
              <button
                className={`btn ghost small th-cam ${p.reverseHoldSteer ? 'sel' : ''}`}
                onClick={p.toggleReverseHoldSteer}
                title="Back-ratthållning: håller styrvinkeln lugnt under 9 km/h i back så du slipper pump-knacka! (K)"
              >
                Backratt: {p.reverseHoldSteer ? 'Håll' : 'Auto'} {!touchUi && <kbd>K</kbd>}
              </button>
              <button className={`btn ghost small th-cam ${p.xrayBox ? 'sel' : ''}`} onClick={p.toggleXrayBox} title="Genomskinliga skåpväggar för att se lasten röra sig (X)">
                Skåp {p.xrayBox ? 'genomsikt' : 'tätt'} <kbd>X</kbd>
              </button>
              <button
                className="btn ghost small th-cam"
                onClick={() => {
                  if (testHud.reverse) {
                    p.reverseGearRef.current = 1;
                  } else p.shiftManualGear(-1);
                }}
                title="Växla ned framåt eller välj R1 krypback (Z)"
              >
                −<kbd>Z</kbd>
              </button>
              <button className={`btn ghost small th-cam ${p.manualGear !== null ? 'sel' : ''}`} onClick={p.toggleManualMode} title="Växla mellan automat och manuell I-Shift (M)">
                {p.manualGear !== null ? 'Man' : 'Auto'}<kbd>M</kbd>
              </button>
              <button
                className="btn ghost small th-cam"
                onClick={() => {
                  if (testHud.reverse) {
                    p.reverseGearRef.current = 2;
                  } else p.shiftManualGear(1);
                }}
                title="Växla upp framåt eller välj R2 högback 16 km/h (Q)"
              >
                +<kbd>Q</kbd>
              </button>
              <button
                className={`btn ghost small th-cam ${p.diffLock ? 'sel' : ''}`}
                onClick={p.toggleDiffLock}
                title="Mekanisk differentialspärr på drivaxeln – maxgrepp på iskant/Split-μ upp till 30 km/h (G)"
              >
                Diff<kbd>G</kbd>
              </button>
              {(p.trailerId === 'full32' || p.trailerId === 'full38') && (
                <button
                  type="button"
                  className={`btn ghost small th-cam ${p.dollyLock ? 'sel' : ''}`}
                  onClick={p.toggleDollyLock}
                  title="Pneumatisk dolly-/vändkransspärr (< 15 km/h) – låser vändkransen vid backning av 24/25,25 m fullsläp (U)"
                >
                  Dolly {p.dollyLock ? 'låst' : 'fri'}<kbd>U</kbd>
                </button>
              )}
              <button
                type="button"
                className={`btn ghost small th-cam th-panic ${touchPressed.panicBrake ? 'sel' : ''}`}
                title="Håll inne för 100 % nödbroms (Skift / Mellanslag)"
                aria-label="100 procent nödbroms"
                {...bindHold('panicBrake')}
              >
                100 % Nödbroms
              </button>
              {p.trailerId !== 'none' && (
                <button
                  type="button"
                  className={`btn ghost small th-cam ${testHud.stretchBrakeActive ? 'sel' : ''}`}
                  title="Släpsträckbroms (håll H) – bromsar enbart släpet och sträcker ekipaget i utförsbacke och halka"
                  {...bindHold('stretchBrake')}
                >
                  Sträck<kbd>H</kbd>
                </button>
              )}
              {testDrive.altLifted && (
                <button
                  className={`btn ghost small th-cam ${testHud.tagLiftedLive ? 'sel' : ''}`}
                  onClick={() => {
                    touchCtrlRef.current.toggleTagLift = true;
                  }}
                  title="Lyft/sänk stödaxeln live under körning (L)"
                >
                  {testDrive.altLifted.axleId} {testHud.tagLiftedLive ? 'uppe' : 'nere'} <kbd>L</kbd>
                </button>
              )}
            </div>
            <div className="th-btns th-lights-row" aria-label="Belysning, blinkers och signalhorn">
              <button
                type="button"
                className={`btn ghost small th-cam ${p.blinkerMode === 'left' || p.blinkerMode === 'hazard' ? (testHud.blinkOn ? 'sel blink-on' : 'sel') : ''}`}
                onClick={() => p.toggleBlinker('left')}
                title="Vänster blinkers (med automatisk rattåtergång, synkad med släp) – tangent ,"
              >
                ◀<kbd>,</kbd>
              </button>
              <button
                type="button"
                className={`btn ghost small th-cam ${p.blinkerMode === 'right' || p.blinkerMode === 'hazard' ? (testHud.blinkOn ? 'sel blink-on' : 'sel') : ''}`}
                onClick={() => p.toggleBlinker('right')}
                title="Höger blinkers (med automatisk rattåtergång, synkad med släp) – tangent ."
              >
                ▶<kbd>.</kbd>
              </button>
              <button
                type="button"
                className={`btn ghost small th-cam ${p.blinkerMode === 'hazard' ? 'sel' : ''}`}
                onClick={() => p.toggleBlinker('hazard')}
                title="Varningsblinkers på bil och släp – tangent 5"
              >
                ⚠<kbd>5</kbd>
              </button>
              <button
                type="button"
                className={`btn ghost small th-cam ${p.highBeam ? 'sel' : ''}`}
                onClick={p.toggleHighBeam}
                title="Helljus + takljusbåge (kraftigare ljuskäglor vid kväll/natt) – tangent I"
              >
                Helljus<kbd>I</kbd>
              </button>
              <button
                type="button"
                className={`btn ghost small th-cam ${p.workLights ? 'sel' : ''}`}
                onClick={p.toggleWorkLights}
                title="Vita bakre LED-arbets-/backstrålkastare runt VBG och lastkaj – tangent O"
              >
                Arbljus<kbd>O</kbd>
              </button>
              <button
                type="button"
                className="btn ghost small th-cam"
                onClick={() => sfx.horn()}
                title="Pneumatiskt tvåtons tryckluftshorn – tangent Y"
              >
                Tuta<kbd>Y</kbd>
              </button>
              <button
                type="button"
                className={`btn ghost small th-cam ${p.engineHudOpen ? 'sel' : ''}`}
                onClick={() => p.setEngineHudOpen((o) => !o)}
                title="Visa/dölj detaljerad live motortelemetri (momentkurva, kopplingstemp, kylvätska, BSFC-förbrukning & 15 s graf) – tangent 6"
              >
                Motor<kbd>6</kbd>
              </button>
            </div>
          </div>
          <svg className="th-gcircle" viewBox="-42 -42 84 84" aria-label="Friktionscirkel (G-kraft)">
            <circle r="34" fill="rgba(255,255,255,0.03)" stroke="rgba(160,180,200,0.45)" strokeWidth="1.2" strokeDasharray="3 3" />
            {rollR !== null && rollR < 33 && (
              <circle r={rollR} fill="none" stroke="rgba(248,81,73,0.45)" strokeWidth="1" strokeDasharray="2 2" />
            )}
            <line x1="-34" y1="0" x2="34" y2="0" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
            <line x1="0" y1="-34" x2="0" y2="34" stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
            <line x1="0" y1="0" x2={gx * 34} y2={gy * 34} stroke={dotColor} strokeWidth="1.5" opacity="0.65" />
            <circle cx={gx * 34} cy={gy * 34} r="4.2" fill={dotColor} />
            <text x="0" y="-36" textAnchor="middle" fontSize="6.5" fill="#8b98a8">
              μ·g
            </text>
          </svg>
        </div>
        <div className="th-chassis">
          <svg className="th-wheels" viewBox="0 0 130 74" aria-label="Dynamiska hjullaster per axel">
            {/* Chassiram ovanifrån (fronten uppåt) */}
            <rect x="44" y="6" width="42" height="62" rx="4" fill="rgba(255,255,255,0.04)" stroke="rgba(160,180,200,0.28)" strokeWidth="1" />
            <line x1="40" y1="18" x2="90" y2="18" stroke="rgba(160,180,200,0.4)" strokeWidth="1.5" />
            <line x1="40" y1="45" x2="90" y2="45" stroke="rgba(160,180,200,0.4)" strokeWidth="2" />
            {vehicle.axles.length >= 3 && (
              <line
                x1="40"
                y1="60"
                x2="90"
                y2="60"
                stroke={isTandem6x4 ? 'rgba(160,180,200,0.4)' : 'rgba(160,180,200,0.28)'}
                strokeWidth={isTandem6x4 ? '2' : '1.5'}
                strokeDasharray={wl.tag || isTandem6x4 ? undefined : '2 2'}
              />
            )}
            {/* A1 framhjul */}
            <rect
              x="34"
              y="12"
              width="7"
              height="12"
              rx="1.5"
              fill={testHud.blowout === 'FL' ? '#f85149' : wheelColor(wl.front.left_kg, fRef)}
              opacity={testHud.blowout === 'FL' ? 0.95 : wl.front.left_kg <= 10 ? 0.35 : 0.9}
              stroke={testHud.blowout === 'FL' ? '#ffffff' : wl.front.left_kg <= 10 ? '#f85149' : 'none'}
              strokeWidth={testHud.blowout === 'FL' ? 1.4 : undefined}
              strokeDasharray={testHud.blowout === 'FL' ? '2 1' : undefined}
            />
            <rect
              x="89"
              y="12"
              width="7"
              height="12"
              rx="1.5"
              fill={testHud.blowout === 'FR' ? '#f85149' : wheelColor(wl.front.right_kg, fRef)}
              opacity={testHud.blowout === 'FR' ? 0.95 : wl.front.right_kg <= 10 ? 0.35 : 0.9}
              stroke={testHud.blowout === 'FR' ? '#ffffff' : wl.front.right_kg <= 10 ? '#f85149' : 'none'}
              strokeWidth={testHud.blowout === 'FR' ? 1.4 : undefined}
              strokeDasharray={testHud.blowout === 'FR' ? '2 1' : undefined}
            />
            <text x="31" y="21" textAnchor="end" fontSize="8" fill="#cdd6e0">{t1k(wl.front.left_kg)}</text>
            <text x="99" y="21" textAnchor="start" fontSize="8" fill="#cdd6e0">{t1k(wl.front.right_kg)}</text>
            <text x="65" y="21" textAnchor="middle" fontSize="7" fill="#8b98a8">A1</text>
            {/* A2 drivaxel (dubbelmontage) */}
            <rect
              x="31"
              y="39"
              width="10"
              height="12"
              rx="1.5"
              fill={testHud.blowout === 'RL' ? '#f85149' : wheelColor(a2Left_kg, dRef)}
              opacity={testHud.blowout === 'RL' ? 0.95 : a2Left_kg <= 10 ? 0.35 : 0.9}
              stroke={testHud.blowout === 'RL' ? '#ffffff' : a2Left_kg <= 10 ? '#f85149' : 'none'}
              strokeWidth={testHud.blowout === 'RL' ? 1.4 : undefined}
              strokeDasharray={testHud.blowout === 'RL' ? '2 1' : undefined}
            />
            <rect
              x="89"
              y="39"
              width="10"
              height="12"
              rx="1.5"
              fill={testHud.blowout === 'RR' ? '#f85149' : wheelColor(a2Right_kg, dRef)}
              opacity={testHud.blowout === 'RR' ? 0.95 : a2Right_kg <= 10 ? 0.35 : 0.9}
              stroke={testHud.blowout === 'RR' ? '#ffffff' : a2Right_kg <= 10 ? '#f85149' : 'none'}
              strokeWidth={testHud.blowout === 'RR' ? 1.4 : undefined}
              strokeDasharray={testHud.blowout === 'RR' ? '2 1' : undefined}
            />
            <text x="28" y="48" textAnchor="end" fontSize="8" fill="#cdd6e0">{t1k(a2Left_kg)}</text>
            <text x="102" y="48" textAnchor="start" fontSize="8" fill="#cdd6e0">{t1k(a2Right_kg)}</text>
            <text x="65" y="48" textAnchor="middle" fontSize="7" fill="#8b98a8">A2</text>
            {/* A3 stödaxel (6×2) eller bakre tandemdrivaxel (6×4) */}
            {wl.tag || isTandem6x4 ? (
              <>
                <rect
                  x={isTandem6x4 ? '31' : '34'}
                  y="54"
                  width={isTandem6x4 ? '10' : '7'}
                  height="12"
                  rx="1.5"
                  fill={wheelColor(a3Left_kg, tRef)}
                  opacity={a3Left_kg <= 10 ? 0.35 : 0.9}
                  stroke={a3Left_kg <= 10 ? '#f85149' : 'none'}
                />
                <rect
                  x="89"
                  y="54"
                  width={isTandem6x4 ? '10' : '7'}
                  height="12"
                  rx="1.5"
                  fill={wheelColor(a3Right_kg, tRef)}
                  opacity={a3Right_kg <= 10 ? 0.35 : 0.9}
                  stroke={a3Right_kg <= 10 ? '#f85149' : 'none'}
                />
                <text x={isTandem6x4 ? '28' : '31'} y="63" textAnchor="end" fontSize="8" fill="#cdd6e0">{t1k(a3Left_kg)}</text>
                <text x={isTandem6x4 ? '102' : '99'} y="63" textAnchor="start" fontSize="8" fill="#cdd6e0">{t1k(a3Right_kg)}</text>
                <text x="65" y="63" textAnchor="middle" fontSize="7" fill="#8b98a8">A3</text>
              </>
            ) : vehicle.axles.length >= 3 ? (
              <text x="65" y="63" textAnchor="middle" fontSize="6.5" fill="#6f7d8e">A3 LYFT</text>
            ) : null}
          </svg>
          <div className="th-rollbox" title="Skåpets dynamiska krängningsvinkel (4-DOF pendel)">
            <svg viewBox="-36 -30 72 52" className="th-rollsvg" aria-label="Krängningshorisont">
              <line x1="-32" y1="16" x2="32" y2="16" stroke="rgba(160,180,200,0.4)" strokeWidth="1" />
              <g transform={`rotate(${Math.max(-25, Math.min(25, testHud.rollDeg))}, 0, 14)`}>
                <rect x="-13" y="-14" width="26" height="24" rx="2" fill="rgba(88,166,255,0.2)" stroke={Math.abs(testHud.rollDeg) > 8 ? '#f85149' : '#79b8ff'} strokeWidth="1.5" />
                <line x1="0" y1="-14" x2="0" y2="10" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
              </g>
            </svg>
            <div className="th-rollval">
              <strong>{Math.abs(testHud.rollDeg).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°</strong>
              <span className="muted"> krängn.</span>
            </div>
            <div className="small muted">
              β {Math.abs(testHud.betaDeg).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°
            </div>
          </div>
        </div>
        {testHud.rollRatio !== null && (
          <div className="th-bar" title="Dynamisk tippgränsandel (krängningspendel + hjullast)">
            <i style={{ width: `${Math.min(100, testHud.rollRatio * 100)}%`, background: testHud.rollRatio >= 0.9 ? '#f85149' : testHud.rollRatio >= 0.7 ? '#d29922' : '#3fb950' }} />
            <span>{Math.round(testHud.rollRatio * 100)} % av tippgränsen</span>
          </div>
        )}
        <div className="th-row">
          <span className="muted">Sidoacc. / {testHud.ax < -0.05 ? 'Broms' : 'Acc.'}</span>{' '}
          <strong>
            {(Math.abs(testHud.ay) / G).toLocaleString('sv-SE', { maximumFractionDigits: 2, minimumFractionDigits: 2 })} /{' '}
            {(Math.abs(testHud.ax) / G).toLocaleString('sv-SE', { maximumFractionDigits: 2, minimumFractionDigits: 2 })} g
          </strong>
        </div>
        <div className="th-row">
          <span className="muted">Färdbroms / Grepp</span>{' '}
          <span>
            <strong style={{ color: brkCol }}>{Math.round(testHud.brakeTemp_C)} °C</strong>
            {testHud.brakeFade < 0.99 && <span className="th-fade"> FADING {Math.round(testHud.brakeFade * 100)}%</span>}
            {' · '}
            <strong>{Math.min(100, Math.round(testHud.gripUsage * 100))} %</strong>
          </span>
        </div>
        <div className="th-row small">
          <span className="muted">Tryckluft (krets 1/2)</span>{' '}
          <span>
            <strong
              style={{
                color: testHud.lowAirWarn ? '#f85149' : testHud.airPressure_bar < 7.5 ? '#d29922' : '#3fb950',
              }}
            >
              {testHud.airPressure_bar.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} bar
            </strong>
            {testHud.compressorOn && <span className="muted"> (laddar)</span>}
            {testHud.windLat_kN >= 0.3 && (
              <>
                {' · '}
                <span className="muted">Sidvind</span>{' '}
                <strong>{testHud.windLat_kN.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kN</strong>
              </>
            )}
          </span>
        </div>
        <div className="th-row small">
          <span className="muted">Styrkänsla / Däck</span>{' '}
          <span>
            <strong>{Math.abs(testHud.steeringFeel_Nm).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} Nm</strong>
            {' · '}
            <strong style={{ color: testHud.tyreTemp_C > 95 ? '#f85149' : testHud.tyreTemp_C < 25 ? '#79b8ff' : '#3fb950' }}>
              {Math.round(testHud.tyreTemp_C)} °C
            </strong>
            {testHud.isoRoadClass !== 'A' && (
              <>
                {' · '}
                <span className="muted">Väg {testHud.isoRoadClass}</span>{' '}
                <strong>DLC {testHud.dlc.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
              </>
            )}
            {Math.abs(testHud.muLeft - testHud.muRight) > 0.05 && (
              <>
                {' · '}
                <span className="muted">μ V/H</span>{' '}
                <strong style={{ color: '#f85149' }}>
                  {testHud.muLeft.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} /{' '}
                  {testHud.muRight.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                </strong>
              </>
            )}
          </span>
        </div>
        <div className="th-row small" title="Digital ombordvåg (Load Indicator i hytten – luftfjädringens tryckgivare ±0,15 t)">
          <span className="muted">Ombordvåg</span>{' '}
          <strong>
            A1 {testHud.onboardScale.front_t.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}t · Boggi{' '}
            {testHud.onboardScale.rear_t.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}t
            {testHud.onboardScale.trailer_t != null
              ? ` · Släp ${testHud.onboardScale.trailer_t.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}t`
              : ''}{' '}
            ({testHud.onboardScale.total_t.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} t)
          </strong>
        </div>
        <div className="th-row small">
          <span className="muted">Last i skåpet</span>{' '}
          <strong style={{ color: testHud.tippedCargoCount > 0 ? '#f85149' : testHud.shiftedCount > 0 ? '#d29922' : '#3fb950' }}>
            {testHud.tippedCargoCount > 0
              ? `${testHud.tippedCargoCount} tippade · ${testHud.shiftedCount} förskjutna`
              : testHud.shiftedCount > 0
                ? `${testHud.shiftedCount} kollin förskjutna`
                : 'Stilla / säkrad'}
          </strong>
        </div>
        {testHud.conesKnocked > 0 && (
          <div className="th-row small">
            <span className="muted">Koner fällda (älgtest/slalom)</span> <strong style={{ color: '#d29922' }}>{testHud.conesKnocked}</strong>
          </div>
        )}
        {testHud.lastStop && (
          <div className="th-row small">
            <span className="muted">Senaste stopp ({testHud.lastStop.kmh} → 0)</span>{' '}
            <strong>{testHud.lastStop.dist_m.toLocaleString('sv-SE', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} m</strong>
          </div>
        )}
        {testHud.trailer && (() => {
          const tr = testHud.trailer;
          const absPsi = Math.abs(tr.articulationDeg);
          const absPsi2 = Math.abs(tr.turntableArticulationDeg);
          const psiCol = tr.jackknife ? '#f85149' : tr.jackknifeWarn ? '#d29922' : '#79b8ff';
          const trBrkCol = tr.brakeTemp_C >= 320 ? '#f85149' : tr.brakeTemp_C >= 220 ? '#d29922' : '#3fb950';
          const al = tr.axleLoads;
          const isBk4 = tr.id === 'full38' || tr.rearAxles >= 3;
          const boxH = isBk4 ? 21 : 19;
          return (
            <div className="th-trailer" title="Kopplat typsläp: ledvinkel ψ (samt vändkransled ψ₂ för fullsläp), axellastfördelning, krängning, RWA, DUOMATIC-luftkrets och släpbromstemperatur">
              <svg viewBox={tr.isFullTrailer ? '-28 -14 56 48' : '-26 -14 52 38'} className="th-hitchsvg" aria-label="Ledvinkel dragbil–släp">
                <rect x="-6" y="-12" width="12" height="14" rx="2" fill="rgba(255,255,255,0.16)" stroke="#8b98a8" strokeWidth="1" />
                <circle cx="0" cy="3" r="2" fill="#f0b45a" />
                {tr.isFullTrailer ? (
                  <g transform={`rotate(${Math.max(-70, Math.min(70, -tr.articulationDeg))}, 0, 3)`}>
                    <line x1="0" y1="3" x2="0" y2="10" stroke={psiCol} strokeWidth="1.5" />
                    <rect x="-4.2" y="8" width="8.4" height="5" rx="1" fill="rgba(160,180,200,0.22)" stroke={psiCol} strokeWidth="1" />
                    <circle cx="0" cy="10.5" r="1.8" fill="#3fb950" />
                    <g transform={`rotate(${Math.max(-70, Math.min(70, -tr.turntableArticulationDeg))}, 0, 10.5)`}>
                      <rect x="-5.5" y="10.5" width="11" height={boxH} rx="1.5" fill="rgba(88,166,255,0.22)" stroke={psiCol} strokeWidth="1.3" />
                      {isBk4 && (
                        <>
                          <line x1="-7.2" y1="22.5" x2="-5.5" y2="22.5" stroke={psiCol} strokeWidth="1.4" />
                          <line x1="5.5" y1="22.5" x2="7.2" y2="22.5" stroke={psiCol} strokeWidth="1.4" />
                          <line x1="-7.2" y1="25.5" x2="-5.5" y2="25.5" stroke={psiCol} strokeWidth="1.4" />
                          <line x1="5.5" y1="25.5" x2="7.2" y2="25.5" stroke={psiCol} strokeWidth="1.4" />
                          <line x1="-7.2" y1="28.5" x2="-5.5" y2="28.5" stroke={psiCol} strokeWidth="1.4" />
                          <line x1="5.5" y1="28.5" x2="7.2" y2="28.5" stroke={psiCol} strokeWidth="1.4" />
                        </>
                      )}
                    </g>
                  </g>
                ) : (
                  <g transform={`rotate(${Math.max(-70, Math.min(70, -tr.articulationDeg))}, 0, 3)`}>
                    <line x1="0" y1="3" x2="0" y2="9" stroke={psiCol} strokeWidth="1.5" />
                    <rect x="-5.5" y="9" width="11" height="13" rx="1.5" fill="rgba(88,166,255,0.22)" stroke={psiCol} strokeWidth="1.3" />
                  </g>
                )}
              </svg>
              <div className="th-trinfo">
                <div className="small">
                  <strong>
                    {tr.id === 'full38' ? '25,25 m BK4' : tr.isFullTrailer ? '24 m Fullsläp' : 'Typsläp'} · {(tr.combinationMass_kg / 1000).toLocaleString('sv-SE', { maximumFractionDigits: 1 })} t tåg
                  </strong>
                </div>
                <div className="small muted">
                  {tr.isFullTrailer ? (
                    <>
                      Led ψ₁/ψ₂{' '}
                      <strong style={{ color: psiCol }}>
                        {absPsi.toLocaleString('sv-SE', { maximumFractionDigits: 0 })}°/{absPsi2.toLocaleString('sv-SE', { maximumFractionDigits: 0 })}°
                      </strong>
                    </>
                  ) : (
                    <>
                      Led <strong style={{ color: psiCol }}>{absPsi.toLocaleString('sv-SE', { maximumFractionDigits: 0 })}°</strong>
                    </>
                  )}{' '}
                  · Krängn.{' '}
                  <strong>{Math.abs(tr.rollDeg).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°</strong>
                  {tr.rwaRatio !== null && (
                    <>
                      {' '}· RWA <strong style={{ color: tr.rwaRatio >= 1.4 ? '#d29922' : '#e6edf3' }}>×{tr.rwaRatio.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                    </>
                  )}
                </div>
                <div className="small muted">
                  {tr.isFullTrailer ? (
                    <>
                      Dolly{' '}
                      <strong style={{ color: al.frontGroupLimit_kg !== null && al.frontGroup_kg > al.frontGroupLimit_kg ? '#f85149' : '#cdd6e0' }}>
                        {(al.frontGroup_kg / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}/18 t
                      </strong>
                      {' · '}
                      {al.rearAxles >= 3 ? 'Trippel' : 'Bak'}{' '}
                      <strong style={{ color: al.rearGroup_kg > al.rearGroupLimit_kg ? '#f85149' : '#cdd6e0' }}>
                        {(al.rearGroup_kg / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}/{Math.round(al.rearGroupLimit_kg / 1000)} t
                      </strong>
                    </>
                  ) : (
                    <>
                      Boggi{' '}
                      <strong style={{ color: al.rearGroup_kg > al.rearGroupLimit_kg ? '#f85149' : '#cdd6e0' }}>
                        {(al.rearGroup_kg / 1000).toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}/{Math.round(al.rearGroupLimit_kg / 1000)} t
                      </strong>
                      {' · '}Krok S{' '}
                      <strong style={{ color: al.couplingLoad_kg > 1500 || al.couplingLoad_kg < 0 ? '#f85149' : '#cdd6e0' }}>
                        {Math.round(al.couplingLoad_kg)} kg
                      </strong>
                    </>
                  )}
                </div>
                <div className="small muted">
                  Broms <strong style={{ color: trBrkCol }}>{Math.round(tr.brakeTemp_C)} °C</strong> · Luft{' '}
                  <strong>{tr.airPressure_bar.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} bar</strong>
                  {Math.abs(tr.couplingCompressive_kN) >= 4 && (
                    <>
                      {' · '}
                      <strong style={{ color: tr.couplingCompressive_kN > 8 ? '#f85149' : '#79b8ff' }}>
                        {tr.couplingCompressive_kN > 0 ? `Skjuter +${Math.round(tr.couplingCompressive_kN)} kN` : `Sträcker ${Math.round(Math.abs(tr.couplingCompressive_kN))} kN`}
                      </strong>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })()}
        <div className="th-warn">
          {testHud.blowout !== 'none' && (
            <div className="bad">
              DÄCKPUNKTERING ({blowoutLbl}) – sidodrag{' '}
              {(Math.abs(testHud.blowoutYawTorque_Nm) / 1000).toLocaleString('sv-SE', { maximumFractionDigits: 1, minimumFractionDigits: 1 })}{' '}
              kNm! Styr emot och undvik panikbromsning!
            </div>
          )}
          {testHud.trailer?.axleLoads.warning && (
            <div className="warn">{testHud.trailer.axleLoads.warning}</div>
          )}
          {testHud.tipped && (
            <div className="bad">{testHud.trailer?.tipped ? 'Släpet välte!' : 'Bilen välte!'} R: börja om · Esc: avsluta</div>
          )}
          {(testHud.hydroplaning || testHud.trailer?.hydroplaning) && (
            <div className="bad">
              VATTENPLANING! Däcken rider på vattenkilen{testHud.hydroplaningSpeed_kmh ? ` (v_p ≈ ${Math.round(testHud.hydroplaningSpeed_kmh)} km/h)` : ''} – lätta gasen!
            </div>
          )}
          {!testHud.tipped && testHud.wheelLift && <div className="bad">Hjul lyfter från marken!</div>}
          {!testHud.tipped && testHud.trailer?.wheelLift && <div className="bad">Släpets innerhjul lyfter!</div>}
          {testHud.trailer?.jackknife && <div className="bad">Släpknäck! Dragstången tar emot – kör framåt!</div>}
          {!testHud.trailer?.jackknife && testHud.trailer?.jackknifeWarn && (
            <div className="warn">
              Varning: skarp ledvinkel (
              {Math.round(Math.max(Math.abs(testHud.trailer.articulationDeg), Math.abs(testHud.trailer.turntableArticulationDeg)))}
              °)!
            </div>
          )}
          {testHud.trailer?.skidding && <div className="warn">Släpet sladdar ut i sidled!</div>}
          {testHud.trailer && testHud.trailer.brakeFade < 0.99 && (
            <div className="warn">Släpets bromsar överhettade ({Math.round(testHud.trailer.brakeTemp_C)} °C) – minska farten!</div>
          )}
          {testHud.trailer?.emergencyBrakeActive && (
            <div className="bad">Släpets relänödventil utlöst (röd matningsledning &lt; 4,5 bar)!</div>
          )}
          {testHud.skidding && !testHud.hydroplaning && (
            <div className="bad">
              {testHud.skidMode === 'oversteer' ? 'Bakvagnssladd – styr emot!' : 'Understyrning – framvagnen plogar!'}
            </div>
          )}
          {testHud.wheelspin && <div className="warn">Hjulspinn – drivgreppet räcker inte</div>}
          {testHud.powertrain.clutchOverheatWarn && (
            <div className={testHud.powertrain.clutchTemp_C >= 360 ? 'bad' : 'warn'}>
              {testHud.powertrain.clutchTemp_C >= 360
                ? `Koppling överhettad (${Math.round(testHud.powertrain.clutchTemp_C)} °C) – moment skyddsbegränsat! Välj krypväxel C1 [1].`
                : `Varm torrlamellkoppling (${Math.round(testHud.powertrain.clutchTemp_C)} °C) – undvik tung start på hög växel!`}
            </div>
          )}
          {testHud.brakeFade < 0.99 && <div className="warn">Överhettade färdbromsar – använd VEB+!</div>}
          {testHud.springBrakeActive ? (
            <div className="bad">Luftbrist (&lt; 4,5 bar) – fjäderbromsen låser! Släpp bromsen så kompressorn laddar!</div>
          ) : (
            testHud.lowAirWarn && <div className="bad">Varning: lågt bromslufttryck (&lt; 6,0 bar) – sluta pumpa bromsen!</div>
          )}
        </div>
        <div className="small muted">
          {touchUi
            ? 'Välj provmoment & släp upptill · dra i rattreglaget · dra i bilden för fri kamera'
            : 'W/S gas/broms · R back · T koppla VBG · P boggipress · 1 kryp · 2 Eco/Pwr · 3 släpaxel · 6 motor · ,/. blink · I/O ljus · Y tuta · C kamera · dra/hjul fri kamera · 0 centrera'}
        </div>
      </div>
      {p.routeHudSnap && (
        <RouteHud
          snap={p.routeHudSnap}
          onUnloadStop1={p.onRouteUnloadStop1}
          onCycleTraffic={p.onRouteCycleTraffic}
          onRestartRoute={p.onRouteRestart}
          onExitRoute={() => p.onDriveEnd?.()}
          onOpenCareer={p.onOpenCareer}
        />
      )}
      {p.engineHudOpen && (
        <PowertrainHud
          spec={testDrive.params.powertrain ?? resolvePowertrain(vehicle)}
          telemetry={testHud.powertrain}
          history={p.ptHistory}
          bottomPx={pip.ptHudBottomPx}
          maxHeightPx={hudBounds.ptHudMaxHeightPx}
          onClose={() => p.setEngineHudOpen(false)}
        />
      )}
      {touchUi && (
        <div className="touch-drive" aria-label="Pekskärmsstyrning för provkörning">
          <div className="td-cluster td-left">
            <div className="td-aux">
              <button type="button" className="td-btn td-exit" onClick={() => p.onDriveEnd?.()}>
                ✕ Avsluta
              </button>
              <button
                type="button"
                className={`td-btn td-gear ${testHud.reverse ? 'rev' : ''}`}
                disabled={!testHud.tipped && Math.abs(testHud.v) >= 0.3}
                onClick={() => {
                  touchCtrlRef.current.toggleReverse = true;
                }}
              >
                {testHud.tipped ? '↺ Räta upp' : testHud.reverse ? 'Växel: R (byt)' : 'Växel: D (back)'}
              </button>
            </div>
            <div
              className="td-slider"
              role="slider"
              aria-label="Steglös rattstyrning"
              aria-valuemin={-100}
              aria-valuemax={100}
              aria-valuenow={Math.round(-p.analogSteer * 100)}
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                p.sliderPtrIdRef.current = e.pointerId;
                try {
                  e.currentTarget.setPointerCapture(e.pointerId);
                } catch {
                  /* äldre webbläsare */
                }
                const r = e.currentTarget.getBoundingClientRect();
                const raw = ((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1;
                const sVal = Math.abs(raw) < 0.06 ? 0 : Math.max(-1, Math.min(1, -raw));
                touchCtrlRef.current.steerAnalog = sVal;
                p.setAnalogSteer(sVal);
              }}
              onPointerMove={(e) => {
                if (p.sliderPtrIdRef.current !== e.pointerId || touchCtrlRef.current.steerAnalog === null) return;
                const r = e.currentTarget.getBoundingClientRect();
                const raw = ((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1;
                const sVal = Math.abs(raw) < 0.06 ? 0 : Math.max(-1, Math.min(1, -raw));
                touchCtrlRef.current.steerAnalog = sVal;
                p.setAnalogSteer(sVal);
              }}
              onPointerUp={(e) => {
                if (p.sliderPtrIdRef.current !== e.pointerId) return;
                p.sliderPtrIdRef.current = null;
                touchCtrlRef.current.steerAnalog = null;
                p.setAnalogSteer(0);
              }}
              onPointerCancel={(e) => {
                if (p.sliderPtrIdRef.current !== e.pointerId) return;
                p.sliderPtrIdRef.current = null;
                touchCtrlRef.current.steerAnalog = null;
                p.setAnalogSteer(0);
              }}
              onLostPointerCapture={() => {
                p.sliderPtrIdRef.current = null;
                touchCtrlRef.current.steerAnalog = null;
                p.setAnalogSteer(0);
              }}
            >
              <span className="td-slider-lbl">◀ Dra för steglös ratt ▶</span>
              <i className="td-slider-mid" />
              <b className="td-slider-knob" style={{ left: `${50 - p.analogSteer * 44}%` }} />
            </div>
            <div className="td-pedals">
              <button type="button" className={`td-pad td-steer ${touchPressed.left ? 'pressed' : ''}`} aria-label="Styr vänster" {...bindHold('left')}>
                <span>◀</span>
                <small>Vänster</small>
              </button>
              <button type="button" className={`td-pad td-steer ${touchPressed.right ? 'pressed' : ''}`} aria-label="Styr höger" {...bindHold('right')}>
                <span>▶</span>
                <small>Höger</small>
              </button>
            </div>
          </div>
          <div className="td-cluster td-right">
            <div className="td-aux td-aux-right">
              {p.cruiseEnabled && (
                <>
                  <button type="button" className="td-btn" onClick={() => p.adjustCruiseKmh(-5)} aria-label="Sänk farthållare 5 km/h">
                    CC −5
                  </button>
                  <button type="button" className="td-btn" onClick={() => p.adjustCruiseKmh(5)} aria-label="Höj farthållare 5 km/h">
                    CC +5
                  </button>
                </>
              )}
              <button
                type="button"
                className={`td-btn td-exit ${touchPressed.panicBrake ? 'pressed' : ''}`}
                aria-label="100 procent nödbroms"
                {...bindHold('panicBrake')}
              >
                100 % Nödbroms
              </button>
              {p.trailerId !== 'none' && (
                <button
                  type="button"
                  className={`td-btn td-veb ${touchPressed.stretchBrake || testHud.stretchBrakeActive ? 'pressed' : ''}`}
                  aria-label="Släpsträckbroms"
                  {...bindHold('stretchBrake')}
                >
                  Sträckbroms
                </button>
              )}
              {testDrive.params.engineBrake_kW != null && (
                <button
                  type="button"
                  className={`td-btn td-veb ${touchPressed.retarder || testHud.retarderActive ? 'pressed' : ''}`}
                  aria-label="VEB+ motorbroms"
                  {...bindHold('retarder')}
                >
                  VEB+ motorbroms
                </button>
              )}
            </div>
            <div className="td-pedals">
              <button type="button" className={`td-pad td-brake ${touchPressed.brake ? 'pressed' : ''}`} aria-label="Broms" {...bindHold('brake')}>
                <span>BROMS</span>
                <small>ABS</small>
              </button>
              <button type="button" className={`td-pad td-gas ${touchPressed.throttle ? 'pressed' : ''}`} aria-label="Gas" {...bindHold('throttle')}>
                <span>GAS</span>
                <small>{testHud.reverse ? 'Back' : 'Fram'}</small>
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function ForkliftHudOverlay({
  forkliftHud,
  touchUi,
  flTouchRef,
  onForkliftMode,
}: {
  forkliftHud: ForkliftHudState;
  touchUi: boolean;
  flTouchRef: MutableRefObject<ForkliftTouchState>;
  onForkliftMode?: (mode: 'off' | ForkliftKind) => void;
}) {
  return (
    <div className="forklift-hud" role="region" aria-label="Körbar motviktstruck">
      <div className="fl-head">
        <strong>{FORKLIFT_SPECS[forkliftHud.kind].label}</strong>
        <div className="row">
          {forkliftHud.tippedForward && (
            <button
              type="button"
              className="btn primary small"
              onClick={() => {
                flTouchRef.current.resetTipped = true;
              }}
              title="Räta upp den tippade motviktstrucken (U)"
            >
              ↺ Räta upp truck <kbd>U</kbd>
            </button>
          )}
          <button
            type="button"
            className="btn small"
            onClick={() => onForkliftMode?.(forkliftHud.kind === 'counterbalance' ? 'pallet_jack' : 'counterbalance')}
            title="Byt mellan motviktstruck (3 t) och el-pallyft (2,2 t) (Tab)"
          >
            {forkliftHud.kind === 'counterbalance' ? 'Byt → El-pallyft' : 'Byt → Motviktstruck'} <kbd>Tab</kbd>
          </button>
          <button
            type="button"
            className="btn small"
            onClick={() => {
              flTouchRef.current.cycleCam = true;
            }}
            title="Byt kamera (C)"
          >
            Kamera: {forkliftHud.camMode === 'chase' ? 'Följe' : forkliftHud.camMode === 'cab' ? 'Förare' : 'Översikt'} <kbd>C</kbd>
          </button>
          <button type="button" className="btn danger small" onClick={() => onForkliftMode?.('off')}>
            Avsluta <kbd>Y</kbd>
          </button>
        </div>
      </div>
      <div className="fl-metrics num">
        <div>
          <span className="muted">Fart</span>
          <strong>{forkliftHud.speedKmh.toLocaleString('sv-SE', { maximumFractionDigits: 1 })} km/h</strong>
        </div>
        <div>
          <span className="muted">Gaffelhöjd</span>
          <strong>
            {forkliftHud.forkHeight_m.toLocaleString('sv-SE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} /{' '}
            {forkliftHud.maxLift_m.toLocaleString('sv-SE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} m
          </strong>
        </div>
        <div>
          <span className="muted">Last på gafflar</span>
          <strong>{forkliftHud.carriedName ? `${forkliftHud.carriedName} (${fmtKg(forkliftHud.carriedKg)})` : 'Tomma gafflar'}</strong>
        </div>
        <div className={forkliftHud.tippedForward || forkliftHud.rearWheelLift ? 'fl-warn' : ''}>
          <span className="muted">Framåttippning</span>
          <strong>
            {Math.round(forkliftHud.tipRatio * 100)} %
            {forkliftHud.tippedForward ? ' · TIPPAD!' : forkliftHud.rearWheelLift ? ' · BAKHJUL LÄTTAR!' : ''}
          </strong>
        </div>
      </div>
      {forkliftHud.msg && <div className="fl-msg small">{forkliftHud.msg}</div>}
      <div className="small muted fl-keys">
        <kbd>W/S</kbd> kör · <kbd>A/D</kbd> bakhjulsstyrning · <kbd>R/F</kbd> höj/sänk gafflar · <kbd>Mellanslag</kbd> lyft/ställ ned ·{' '}
        <kbd>Skift</kbd> hård broms (testa tipprisk!) · Dra/mushjul roterar/zoomar kameran (<kbd>0</kbd> centrerar) · Södra betongrampen leder ner till gården &amp; vänster sida.
      </div>
      {touchUi && (
        <div className="fl-touch">
          <div className="row">
            <button
              type="button"
              className="btn"
              onPointerDown={() => (flTouchRef.current.steer = 1)}
              onPointerUp={() => (flTouchRef.current.steer = 0)}
              onPointerCancel={() => (flTouchRef.current.steer = 0)}
              onPointerLeave={() => (flTouchRef.current.steer = 0)}
            >
              ◀ Vänster
            </button>
            <button
              type="button"
              className="btn"
              onPointerDown={() => (flTouchRef.current.steer = -1)}
              onPointerUp={() => (flTouchRef.current.steer = 0)}
              onPointerCancel={() => (flTouchRef.current.steer = 0)}
              onPointerLeave={() => (flTouchRef.current.steer = 0)}
            >
              Höger ▶
            </button>
            <button
              type="button"
              className="btn"
              onPointerDown={() => (flTouchRef.current.lift = 1)}
              onPointerUp={() => (flTouchRef.current.lift = 0)}
              onPointerCancel={() => (flTouchRef.current.lift = 0)}
              onPointerLeave={() => (flTouchRef.current.lift = 0)}
            >
              ▲ Lyft
            </button>
            <button
              type="button"
              className="btn"
              onPointerDown={() => (flTouchRef.current.lift = -1)}
              onPointerUp={() => (flTouchRef.current.lift = 0)}
              onPointerCancel={() => (flTouchRef.current.lift = 0)}
              onPointerLeave={() => (flTouchRef.current.lift = 0)}
            >
              ▼ Sänk
            </button>
          </div>
          <div className="row">
            <button type="button" className="btn primary" onClick={() => (flTouchRef.current.togglePickup = true)}>
              {forkliftHud.carriedName ? 'Ställ ned' : 'Lyft pall'}
            </button>
            <button
              type="button"
              className="btn danger"
              onPointerDown={() => (flTouchRef.current.brake = true)}
              onPointerUp={() => (flTouchRef.current.brake = false)}
              onPointerCancel={() => (flTouchRef.current.brake = false)}
              onPointerLeave={() => (flTouchRef.current.brake = false)}
            >
              Broms
            </button>
            <button
              type="button"
              className="btn"
              onPointerDown={() => (flTouchRef.current.throttle = -1)}
              onPointerUp={() => (flTouchRef.current.throttle = 0)}
              onPointerCancel={() => (flTouchRef.current.throttle = 0)}
              onPointerLeave={() => (flTouchRef.current.throttle = 0)}
            >
              Backa
            </button>
            <button
              type="button"
              className="btn"
              onPointerDown={() => (flTouchRef.current.throttle = 1)}
              onPointerUp={() => (flTouchRef.current.throttle = 0)}
              onPointerCancel={() => (flTouchRef.current.throttle = 0)}
              onPointerLeave={() => (flTouchRef.current.throttle = 0)}
            >
              Kör fram
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function DepartHudOverlay({
  driveHud,
  frontAxleId,
}: {
  driveHud: DriveHudState;
  frontAxleId: string;
}) {
  return (
    <div className="drive-hud num" aria-live="off">
      <div>
        <span className="muted">Fart</span> <strong>{(driveHud.v * 3.6).toLocaleString('sv-SE', { maximumFractionDigits: 0 })} km/h</strong>
      </div>
      <div>
        <span className="muted">{driveHud.a < -0.05 ? 'Inbromsning' : driveHud.a > 0.05 ? 'Acceleration' : 'Rullar'}</span>{' '}
        <strong>{Math.abs(driveHud.a).toLocaleString('sv-SE', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} m/s²</strong>
      </div>
      <div>
        <span className="muted">{frontAxleId} dynamiskt</span> <strong>{fmtKg(driveHud.a1)}</strong>
      </div>
      <div>
        <span className="muted">Bakaxlar dynamiskt</span> <strong>{fmtKg(driveHud.rear)}</strong>
      </div>
      <div className="small muted">Beräknat: lastöverföring vid acceleration/inbromsning. Gränserna gäller statisk last.</div>
    </div>
  );
}
