/**
 * Exporterar versionsmärkta JSON-artefakter från den byggda headless-kärnan (`dist-core/stls-core.js`)
 * för direkt import i Unreal Engine 5 (`swedish-truck-load-simulator-ue5/Content/StlsCore/ue5-fixtures/`):
 *
 *  1. vehicles.json       – Inbyggda fordon med 100 % bevarad `provenance`, typsläp, HCT-förval & truckar
 *  2. routes.json         – Alla 4 svenska 3D-rutter (samplade centerlinjer, broar, skyltar, väghändelser)
 *  3. golden-vectors.json – Deterministisk orakelsvit som UE5 Automation Tests verifierar mot (|Δ| ≤ 1e-6)
 *
 * Fungerar samtidigt som ett automatiskt röktest i ren Node/V8 utan DOM (`window`/`document`).
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = resolve(process.cwd());
const corePath = join(root, 'dist-core', 'stls-core.js');
if (!existsSync(corePath)) {
  console.error('Saknar dist-core/stls-core.js — kör "npm run build:core" först.');
  process.exit(1);
}

const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const core = await import(pathToFileURL(corePath).href);

// Verifiera att kärnan inte läcker några DOM-beroenden och klarar direkt körning i ren V8
const smokeEngine = new core.StlsHeadlessEngine();
const dock = smokeEngine.getDockSnapshot();
if (dock.vehicleId !== 'CMO123' || dock.axles.length !== 3) {
  throw new Error(`Oväntad dock-snapshot från stls-core: ${dock.vehicleId} (${dock.axles.length} axlar)`);
}
smokeEngine.startDrive({ routeMode: false, initialSpeed_ms: 10 });
const step1 = smokeEngine.stepDrive({ dt_s: 1 / 120, throttle: 0.4, brake: 0, steer: 0.1 });
if (!Number.isFinite(step1.speed_ms) || !Number.isFinite(step1.truckPos_m.x)) {
  throw new Error('Ogiltigt 4-DOF-steg i stls-core V8-röktest');
}

const outDir = join(root, 'dist-core', 'ue5-fixtures');
mkdirSync(outDir, { recursive: true });

const vehiclesPayload = {
  protocolVersion: core.STLS_ENGINE_PROTOCOL_VERSION,
  sourceVersion: pkg.version,
  note: 'Exporterad direkt från swedish-truck-load-simulator utan modifierade eller påhittade fordonsdata. Respektera alltid provenance.',
  vehicles: core.BUILTIN_PROFILES,
  trailerPresets: core.TRAILER_PRESETS,
  hctPresets: core.HCT_PRESETS,
  forkliftSpecs: core.FORKLIFT_SPECS,
};

const routesPayload = {
  protocolVersion: core.STLS_ENGINE_PROTOCOL_VERSION,
  sourceVersion: pkg.version,
  coordinateSystem: 'SI meter: X bakåt, Y höjd uppåt, Z vänster, heading=0 längs -X (omvandlas av FStlsCoordBridge i UE5)',
  routes: core.ROUTE_LIST.map((r) => ({
    id: r.id,
    name: r.name,
    shortName: r.shortName,
    description: r.description,
    scenery: r.scenery,
    defaultRoad: r.defaultRoad,
    recommendedVehicleHint: r.recommendedVehicleHint,
    maxClimbPct: r.maxClimbPct,
    maxDescentPct: r.maxDescentPct,
    totalLength_m: r.totalLength_m,
    roadWidth_m: r.roadWidth_m,
    laneOffset_m: r.laneOffset_m,
    step_m: r.step_m,
    stop1S: r.stop1S,
    stop1Label: r.stop1Label,
    inspectionS: r.inspectionS,
    stop2OffsetFromEnd_m: r.stop2OffsetFromEnd_m,
    stop2Label: r.stop2Label,
    samples: r.samples,
    landmarks: r.landmarks,
    bridgeSpan: r.bridgeSpan,
    bk4Bypass: r.bk4Bypass,
    bridgeJoints_s: r.bridgeJoints_s,
    isoZones: r.isoZones,
    guardrailSpans: r.guardrailSpans,
    signs: r.signs,
    speedCameras: r.speedCameras,
    roadworks: r.roadworks,
    wildlifeZones: r.wildlifeZones,
    windZones: r.windZones,
    icePatches: r.icePatches,
    gravelSpans: r.gravelSpans,
    weatherZones: r.weatherZones,
    slowVehicles: r.slowVehicles,
    frostHeaves: r.frostHeaves,
  })),
};

const goldenSuite = core.generateGoldenVectorSuite(pkg.version);

const writeJson = (name, data) => {
  const full = join(outDir, name);
  const text = `${JSON.stringify(data, null, 2)}\n`;
  writeFileSync(full, text, 'utf8');
  console.log(`Skrev ${full} (${(text.length / 1024).toFixed(1)} kB)`);
};

writeJson('vehicles.json', vehiclesPayload);
writeJson('routes.json', routesPayload);
writeJson('golden-vectors.json', goldenSuite);

const singleHtml = join(root, 'dist-single', 'lastsimulator.html');
if (existsSync(singleHtml)) {
  const webUiDir = join(root, 'dist-core', 'stls-webui');
  mkdirSync(webUiDir, { recursive: true });
  const webUiIndex = join(webUiDir, 'index.html');
  copyFileSync(singleHtml, webUiIndex);
  console.log(`Kopierade CEF WebUI till ${webUiIndex}`);
}

console.log(
  `UE5-export klar (v${pkg.version}): ${vehiclesPayload.vehicles.length} fordon, ${routesPayload.routes.length} rutter, ` +
    `${goldenSuite.staticCases.length} statiska + ${goldenSuite.securingCases.length} lastsäkrings- + ` +
    `${goldenSuite.hctCases.length} HCT- + 1 körsekvens (${goldenSuite.driveSequence.steps} steg) golden vectors.`,
);
