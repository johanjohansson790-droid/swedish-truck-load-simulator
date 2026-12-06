/**
 * Publik ingångspunkt för `@stls/core` (headless bunt `dist-core/stls-core.js` / `.cjs`).
 *
 * Konsumeras av Unreal Engine 5 (`StlsSimPlugin` via Puerts V8) samt fixture-exportskriptet.
 * Innehåller noll beroenden mot React, Three.js eller webbläsar-API:er.
 */
export { StlsHeadlessEngine, generateGoldenVectorSuite } from './headlessSession';
export { STLS_ENGINE_PROTOCOL_VERSION } from './protocol';
export type {
  StlsArticulatedUnitVisualState,
  StlsAxleVisualState,
  StlsCargoVisualState,
  StlsDockSceneSnapshot,
  StlsDriveAudioFrame,
  StlsDriveFrameSnapshot,
  StlsDriveTickInput,
  StlsGoldenVectorSuite,
  StlsRouteProgressSnapshot,
  StlsSessionAnalyses,
  StlsSessionConfig,
  StlsSlowVehicleVisualState,
  StlsStartDriveOptions,
  StlsTrafficVisualState,
  StlsVec3Si,
  StlsWildlifeVisualState,
} from './protocol';

export { analyze } from '../analysis';
export { defaultScenarioCMO123, defaultScenarioEAO533, defaultScenarioFor, makePallet } from '../cargo/scenario';
export { ROUTES, ROUTE_LIST, getRouteById, sampleRouteAt, routeWorldPoint, projectOntoRoute } from '../game/route';
export { DRIVE_TEST, forwardVector, stepDrive } from '../physics/drive';
export { FORKLIFT_SPECS, initForkliftState, stepForklift } from '../physics/forklift';
export { lashingPlan, lashedIds } from '../physics/lashing';
export { HCT_PRESETS, initMultiArticulationState, stepMultiArticulation } from '../physics/multiArticulation';
export { ROAD } from '../physics/road';
export { securingAnalysis } from '../physics/securing';
export { TRAILER_PRESETS, initTrailerState, stepTrailer } from '../physics/trailer';
export { evaluate } from '../regulations/evaluate';
export { evaluateHct } from '../regulations/hct';
export { analyzeEkipage, analyzeHctCombination, resolveHctUnits } from '../trailerUnit';
export { BUILTIN_PROFILES } from '../vehicles/registry';
export { CMO123 } from '../vehicles/profiles/CMO123';
export { EAO533 } from '../vehicles/profiles/EAO533';
export { TYP_DRAGBIL_6X4 } from '../vehicles/profiles/TYP_DRAGBIL_6X4';
