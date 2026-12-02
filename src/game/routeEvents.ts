/**
 * Dynamiska svenska väghändelser längs en rutt (ren TypeScript, noll Three.js/React):
 *  - ATK-fartkameror (fotoblixt & schablon-ordningsbot vid överträdelse > +3 km/h)
 *  - Vägarbeten med TMA-skyddsvagn & koner (sänkt tillfällig hastighetsgräns + sidokollision)
 *  - Korsande älg vid viltpassager (kliver ut från skogskanten vid infart, säker inbromsning vs kollision)
 *  - Lokala vindby- och blankiszoner från ruttdefinitionen
 *
 * Alla bötesbelopp är spelpremisser/schabloner och skiljs tydligt från lag (1972:435) överlastavgift.
 */
import {
  routeLocalMuAt,
  routeWeatherAt,
  routeWindAt,
  routeWorldPoint,
  type RouteDefinition,
  type RouteViolation,
  type WeatherFrontKind,
} from './route';

export interface SlowVehicleLiveActor {
  id: string;
  s: number;
  sStart: number;
  sEnd: number;
  lateral_m: number;
  speed_ms: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  pitchRad: number;
  beaconPhase: number;
  active: boolean;
  visible: boolean;
  label: string;
}

export interface WildlifeLiveActor {
  id: string;
  s: number;
  /** Nuvarande sidoläge relativt vägmitt [m] (+ = höger, − = vänster) */
  lateral_m: number;
  /** Riktning över vägen (+1 = åt höger, −1 = åt vänster) */
  crossDir: -1 | 1;
  /** Världskoordinater och kurs för 3D-visualisering */
  x: number;
  y: number;
  z: number;
  heading: number;
  /** Gångfas [rad] för enkel benanimation */
  walkPhase: number;
  status: 'waiting' | 'crossing' | 'cleared' | 'hit';
  visible: boolean;
}

export interface RouteEventsState {
  enabled: boolean;
  /** Vilka ATK-kameror som redan passerats (index) */
  triggeredCameras: boolean[];
  /** Cooldown per vägarbetszon så man inte loggar 60 krockar/sekund */
  roadworkCooldowns_s: number[];
  /** Aktiva/väntande viltaktörer */
  wildlife: WildlifeLiveActor[];
  /** Långsamma fordon (LGF-traktorer 30 km/h) längs rutten */
  slowVehicles: SlowVehicleLiveActor[];
  /** Kollisionscooldown mot LGF-traktor [s] */
  slowCollisionCooldown_s: number;
  /** Vilka tjälskott som redan gav fortkörningsanmärkning */
  triggeredFrostHeaves: boolean[];
  /** Har föraren redan varnats om aktiv vind-/is-/grus-/väder-/tjälskottszon? */
  announcedWindIds: string[];
  announcedIceIdx: number[];
  announcedGravelIdx: number[];
  announcedWeatherIds: string[];
  announcedFrostIds: string[];
}

export interface RouteEventsStepInput {
  sFront: number;
  sRear: number;
  lateralOffset_m: number;
  speed_ms: number;
  /** Halv fordonsbredd [m] för sidokontroll mot TMA-vägarbete, LGF-traktor & älg */
  halfWidth_m: number;
  /** Spelarens världskoordinater vid fronten (A1/stötfångare) */
  frontX: number;
  frontZ: number;
  /** Underlagets grundfriktion μ */
  baseMu: number;
}

export interface RouteEventsStepResult {
  state: RouteEventsState;
  /** Effektiv skyltad hastighetsgräns (kan sänkas tillfälligt vid vägarbete) */
  effectiveSpeedLimit_kmh: number;
  /** Index för kameror som blixtrade detta steg (för 3D-blixt & ljud) */
  flashedCameraIndices: number[];
  /** Nya överträdelser att logga i RouteRunState */
  newViolations: RouteViolation[];
  /** Extra ordningsbot från ATK-kameror detta steg [kr] (spelpremiss) */
  cameraFineAdded_kr: number;
  /** Om en viltkollision inträffade (nödbroms / hastighetssänkning) */
  wildlifeCollision: boolean;
  /** Om spelaren körde in i ett LGF-fordon */
  slowVehicleCollision: boolean;
  /** Antal nya säkra viltpassager detta steg */
  wildlifeSavedAdded: number;
  /** Toast-meddelande till föraren om något inträffade */
  toast: string | null;
  /** Kort varningstone / ljudsignal att spela upp */
  alertKind: 'none' | 'camera_flash' | 'wildlife_warn' | 'collision';
  /** Extra sidvind från bro-/fjällzon */
  extraWindSpeed_ms: number;
  extraWindDir_rad: number;
  activeWindLabel: string | null;
  /** Effektiv vägfriktion efter ev. blankisfläck eller grussträcka */
  effectiveMu: number;
  activeIceLabel: string | null;
  activeGravelLabel: string | null;
  /** Dynamisk väderfront längs rutten (v2.3.0) */
  activeWeatherKind: WeatherFrontKind | null;
  weatherWetness: number;
  weatherWaterDepth_mm: number;
  weatherFogBoost: number;
  activeWeatherLabel: string | null;
  /** Aktiv vägarbets-, vilt-, tjälskotts- eller LGF-varning för HUD */
  activeRoadworkLabel: string | null;
  activeWildlifeLabel: string | null;
  activeFrostHeaveLabel: string | null;
  activeSlowVehicleLabel: string | null;
}

/**
 * Schablon-ordningsbot för ATK-fartkamera (spelpremiss baserad på svenska trafikbötesintervall
 * för tunga fordon – ej lagstadgad överlastavgift).
 */
export function computeSpeedCameraFine_kr(over_kmh: number): number {
  if (over_kmh <= 3) return 0;
  if (over_kmh <= 10) return 2_000;
  if (over_kmh <= 20) return 2_800;
  return 4_000;
}

export function initRouteEventsState(route: RouteDefinition, enabled = true): RouteEventsState {
  const halfW = route.roadWidth_m / 2;
  const wildlife: WildlifeLiveActor[] = route.wildlifeZones.map((wz) => {
    const startLat = wz.startSide * (halfW + 7.5);
    const pt = routeWorldPoint(route, wz.s, startLat);
    const crossDir: -1 | 1 = wz.startSide === -1 ? 1 : -1;
    // Heading tvärs över vägen (högervektor R = (−sin ψ, −cos ψ) vid heading ψ)
    const crossHeading = pt.heading + (crossDir > 0 ? Math.PI / 2 : -Math.PI / 2);
    return {
      id: wz.id,
      s: wz.s,
      lateral_m: startLat,
      crossDir,
      x: pt.x,
      y: pt.y,
      z: pt.z,
      heading: crossHeading,
      walkPhase: 0,
      status: 'waiting',
      visible: enabled,
    };
  });

  const slowVehicles: SlowVehicleLiveActor[] = route.slowVehicles.map((sv) => {
    const pt = routeWorldPoint(route, sv.sStart, sv.lateralOffset_m);
    return {
      id: sv.id,
      s: sv.sStart,
      sStart: sv.sStart,
      sEnd: sv.sEnd,
      lateral_m: sv.lateralOffset_m,
      speed_ms: sv.speed_kmh / 3.6,
      x: pt.x,
      y: pt.y,
      z: pt.z,
      heading: pt.heading,
      pitchRad: Math.atan(pt.gradePct / 100),
      beaconPhase: 0,
      active: false,
      visible: enabled,
      label: sv.label,
    };
  });

  return {
    enabled,
    triggeredCameras: route.speedCameras.map(() => false),
    roadworkCooldowns_s: route.roadworks.map(() => 0),
    wildlife,
    slowVehicles,
    slowCollisionCooldown_s: 0,
    triggeredFrostHeaves: route.frostHeaves.map(() => false),
    announcedWindIds: [],
    announcedIceIdx: [],
    announcedGravelIdx: [],
    announcedWeatherIds: [],
    announcedFrostIds: [],
  };
}

export function stepRouteEvents(
  prev: RouteEventsState,
  route: RouteDefinition,
  inp: RouteEventsStepInput,
  dt: number,
): RouteEventsStepResult {
  const safeDt = Math.max(0, Math.min(0.1, dt));
  const kmh = Math.abs(inp.speed_ms) * 3.6;

  // Lokala vind-, is-, grus- & väderfrontszoner gäller alltid för ruttens naturgeografi
  const windInfo = routeWindAt(inp.sFront, route);
  const surfaceInfo = routeLocalMuAt(inp.sFront, inp.baseMu, route);
  const weatherInfo = routeWeatherAt(inp.sFront, route);

  const triggeredCameras = [...prev.triggeredCameras];
  const roadworkCooldowns_s = prev.roadworkCooldowns_s.map((c) => Math.max(0, c - safeDt));
  const wildlife = prev.wildlife.map((w) => ({ ...w }));
  const slowVehicles = prev.slowVehicles.map((sv) => ({ ...sv }));
  let slowCollisionCooldown_s = Math.max(0, prev.slowCollisionCooldown_s - safeDt);
  const triggeredFrostHeaves = [...prev.triggeredFrostHeaves];
  const announcedWindIds = [...prev.announcedWindIds];
  const announcedIceIdx = [...prev.announcedIceIdx];
  const announcedGravelIdx = [...prev.announcedGravelIdx];
  const announcedWeatherIds = [...prev.announcedWeatherIds];
  const announcedFrostIds = [...prev.announcedFrostIds];

  const flashedCameraIndices: number[] = [];
  const newViolations: RouteViolation[] = [];
  let cameraFineAdded_kr = 0;
  let wildlifeCollision = false;
  let slowVehicleCollision = false;
  let wildlifeSavedAdded = 0;
  let toast: string | null = null;
  let alertKind: RouteEventsStepResult['alertKind'] = 'none';
  let activeRoadworkLabel: string | null = null;
  let activeWildlifeLabel: string | null = null;
  let activeFrostHeaveLabel: string | null = null;
  let activeSlowVehicleLabel: string | null = null;

  // Utgångsvärde för hastighetsgräns från ruttens ordinarie segment
  let effectiveSpeedLimit_kmh = 80;
  const idx = Math.max(0, Math.min(route.samples.length - 1, Math.round(inp.sFront / route.step_m)));
  effectiveSpeedLimit_kmh = route.samples[idx]?.speedLimit_kmh ?? 80;

  // 1. Vind-, is-, grus- och väderfrontvarning (engångsnotis vid infart i zonen)
  if (windInfo.label && windInfo.windSpeed_ms >= 8) {
    const wz = route.windZones.find((z) => z.label === windInfo.label);
    if (wz && !announcedWindIds.includes(wz.id)) {
      announcedWindIds.push(wz.id);
      toast = `💨 ${windInfo.label} – håll i ratten!`;
    }
  }
  if (surfaceInfo.iceLabel) {
    const iceIdx = route.icePatches.findIndex((p) => p.label === surfaceInfo.iceLabel);
    if (iceIdx >= 0 && !announcedIceIdx.includes(iceIdx)) {
      announcedIceIdx.push(iceIdx);
      toast = `❄ ${surfaceInfo.iceLabel} – bromsa mjukt!`;
    }
  }
  if (surfaceInfo.gravelLabel) {
    const gIdx = route.gravelSpans.findIndex((p) => p.label === surfaceInfo.gravelLabel);
    if (gIdx >= 0 && !announcedGravelIdx.includes(gIdx)) {
      announcedGravelIdx.push(gIdx);
      if (!toast) toast = `🪨 ${surfaceInfo.gravelLabel} – anpassa fart & grepp!`;
    }
  }
  if (weatherInfo.id && weatherInfo.label && (weatherInfo.wetness > 0.25 || weatherInfo.fogDensityBoost > 0.2)) {
    if (!announcedWeatherIds.includes(weatherInfo.id)) {
      announcedWeatherIds.push(weatherInfo.id);
      if (!toast) {
        const icon = weatherInfo.kind === 'rain_squall' ? '🌧' : weatherInfo.kind === 'snow_squall' ? '🌨' : '🌫';
        toast = `${icon} ${weatherInfo.label}`;
      }
    }
  }

  // 2. Tjälskott / grov vägskada (alltid en del av vägbanan)
  for (let i = 0; i < route.frostHeaves.length; i++) {
    const fh = route.frostHeaves[i]!;
    if (inp.sFront >= fh.sStart - 45 && inp.sRear <= fh.sEnd + 10) {
      activeFrostHeaveLabel = fh.label;
      if (!announcedFrostIds.includes(fh.id)) {
        announcedFrostIds.push(fh.id);
        if (!toast) toast = `⚠ ${fh.label}`;
      }
    }
    if (prev.enabled && !triggeredFrostHeaves[i] && inp.sFront >= fh.sStart + 5 && inp.sFront <= fh.sEnd) {
      if (kmh > fh.recommendedMax_kmh + 8) {
        triggeredFrostHeaves[i] = true;
        newViolations.push({
          s: fh.sStart,
          kind: 'frost_heave_speed',
          message: `Körde över tjälskott i ${Math.round(kmh)} km/h (rek. ≤ ${fh.recommendedMax_kmh} km/h) – hård stöt i fjädring och last!`,
        });
        toast = `⚠ Tjälskott i ${Math.round(kmh)} km/h! Sänk under ${fh.recommendedMax_kmh} km/h.`;
        if (alertKind === 'none') alertKind = 'wildlife_warn';
      }
    }
  }

  if (prev.enabled) {
    // 3. ATK-fartkameror
    for (let i = 0; i < route.speedCameras.length; i++) {
      if (triggeredCameras[i]) continue;
      const cam = route.speedCameras[i]!;
      if (inp.sFront >= cam.s - 18 && inp.sFront <= cam.s + 6) {
        triggeredCameras[i] = true;
        const over = kmh - cam.limit_kmh;
        if (over > 3) {
          const fine = computeSpeedCameraFine_kr(over);
          flashedCameraIndices.push(i);
          cameraFineAdded_kr += fine;
          newViolations.push({
            s: cam.s,
            kind: 'speed_camera',
            message: `${cam.label}: fotad i ${Math.round(kmh)} km/h (schablonbot ${fine.toLocaleString('sv-SE')} kr).`,
          });
          toast = `📸 BLIXT! ${cam.label} – ${Math.round(kmh)} km/h (bot ${fine.toLocaleString('sv-SE')} kr)`;
          alertKind = 'camera_flash';
        }
      }
    }

    // 4. TMA-vägarbeten (sänkt hastighetsgräns + sidokontroll mot avspärrning)
    for (let i = 0; i < route.roadworks.length; i++) {
      const rw = route.roadworks[i]!;
      if (inp.sFront >= rw.sStart - 45 && inp.sRear <= rw.sEnd + 10) {
        effectiveSpeedLimit_kmh = Math.min(effectiveSpeedLimit_kmh, rw.limit_kmh);
        activeRoadworkLabel = rw.label;
      }
      if (inp.sFront >= rw.sStart && inp.sRear <= rw.sEnd) {
        const rightEdge = inp.lateralOffset_m + inp.halfWidth_m;
        if (rightEdge > rw.maxSafeLat_m && (roadworkCooldowns_s[i] ?? 0) <= 0) {
          roadworkCooldowns_s[i] = 6.0;
          newViolations.push({
            s: inp.sFront,
            kind: 'roadwork_hit',
            message: `Körde in i avspärrningen vid ${rw.label} – håll ut mot mittlinjen i låg fart!`,
          });
          toast = `🚧 Träffade kon/avspärrning vid ${rw.label}!`;
          alertKind = 'collision';
        }
      }
    }

    // 5. LGF-traktorer (30 km/h) — startar när spelaren närmar sig så man hinner ifatt och kan köra om
    for (let i = 0; i < slowVehicles.length; i++) {
      const sv = slowVehicles[i]!;
      sv.beaconPhase += safeDt * 7.5;
      if (!sv.active && inp.sFront >= sv.sStart - 190 && inp.sFront <= sv.sEnd) {
        sv.active = true;
        sv.visible = true;
      }
      if (sv.active) {
        if (sv.s < sv.sEnd) {
          sv.s = Math.min(sv.sEnd, sv.s + sv.speed_ms * safeDt);
        }
        const pt = routeWorldPoint(route, sv.s, sv.lateral_m);
        sv.x = pt.x;
        sv.y = pt.y;
        sv.z = pt.z;
        sv.heading = pt.heading;
        sv.pitchRad = Math.atan(pt.gradePct / 100);

        const ahead = sv.s - inp.sFront;
        if (ahead > -25 && ahead < 130) {
          activeSlowVehicleLabel = sv.label;
        }
        // Kollisionskontroll mot LGF-traktor + släp (halvlängd ~4,6 m, halvbredd ~1,25 m)
        const sOverlap = inp.sFront + 0.6 >= sv.s - 4.6 && inp.sRear - 0.5 <= sv.s + 4.4;
        const latOverlap = Math.abs(inp.lateralOffset_m - sv.lateral_m) < inp.halfWidth_m + 1.15;
        if (sOverlap && latOverlap && slowCollisionCooldown_s <= 0) {
          slowCollisionCooldown_s = 5.0;
          slowVehicleCollision = true;
          newViolations.push({
            s: sv.s,
            kind: 'ai_collision',
            message: `Kollision med ${sv.label} vid ${(sv.s / 1000).toFixed(1).replace('.', ',')} km – håll avstånd eller kör om i mötesfri fil!`,
          });
          toast = `🚜 Kollision med ${sv.label}!`;
          alertKind = 'collision';
        }
      }
    }

    // 6. Korsande älgar vid viltpassager
    const halfW = route.roadWidth_m / 2;
    for (let i = 0; i < route.wildlifeZones.length; i++) {
      const wz = route.wildlifeZones[i]!;
      const actor = wildlife[i]!;
      if (actor.status === 'waiting') {
        if (inp.sFront >= wz.s - 125 && inp.sFront < wz.s - 8) {
          actor.status = 'crossing';
          actor.visible = true;
          activeWildlifeLabel = wz.label;
          if (!toast) toast = `🦌 ${wz.label} – bromsa!`;
          if (alertKind === 'none') alertKind = 'wildlife_warn';
        }
      }
      if (actor.status === 'crossing') {
        activeWildlifeLabel = wz.label;
        actor.lateral_m += actor.crossDir * wz.speed_ms * safeDt;
        actor.walkPhase += safeDt * wz.speed_ms * 2.6;
        const pt = routeWorldPoint(route, wz.s, actor.lateral_m);
        actor.x = pt.x;
        actor.y = pt.y;
        actor.z = pt.z;

        // Kollisionskontroll mot lastbilens front / sida
        const distWorld = Math.hypot(inp.frontX - actor.x, inp.frontZ - actor.z);
        const sOverlap = inp.sFront + 1.4 >= wz.s && inp.sRear - 1.0 <= wz.s;
        const latOverlap = Math.abs(inp.lateralOffset_m - actor.lateral_m) < inp.halfWidth_m + 1.05;
        if ((distWorld < 2.3 || (sOverlap && latOverlap)) && Math.abs(actor.lateral_m) <= halfW + 1.5) {
          actor.status = 'hit';
          wildlifeCollision = true;
          newViolations.push({
            s: wz.s,
            kind: 'wildlife_collision',
            message: `Viltkollision med älg vid ${(wz.s / 1000).toFixed(1).replace('.', ',')} km (${Math.round(kmh)} km/h).`,
          });
          toast = `🦌 VILTKOLLISION vid ${(wz.s / 1000).toFixed(1).replace('.', ',')} km!`;
          alertKind = 'collision';
        } else if (
          Math.abs(actor.lateral_m) > halfW + 10.5 ||
          inp.sRear > wz.s + 14
        ) {
          actor.status = 'cleared';
          wildlifeSavedAdded += 1;
          if (!toast) toast = '🦌 Säker viltpassage utan skada ✓';
        }
      }
    }
  }

  return {
    state: {
      enabled: prev.enabled,
      triggeredCameras,
      roadworkCooldowns_s,
      wildlife,
      slowVehicles,
      slowCollisionCooldown_s,
      triggeredFrostHeaves,
      announcedWindIds,
      announcedIceIdx,
      announcedGravelIdx,
      announcedWeatherIds,
      announcedFrostIds,
    },
    effectiveSpeedLimit_kmh,
    flashedCameraIndices,
    newViolations,
    cameraFineAdded_kr,
    wildlifeCollision,
    slowVehicleCollision,
    wildlifeSavedAdded,
    toast,
    alertKind,
    extraWindSpeed_ms: windInfo.windSpeed_ms,
    extraWindDir_rad: windInfo.windDir_rad,
    activeWindLabel: windInfo.label,
    effectiveMu: surfaceInfo.mu,
    activeIceLabel: surfaceInfo.iceLabel,
    activeGravelLabel: surfaceInfo.gravelLabel,
    activeWeatherKind: weatherInfo.kind,
    weatherWetness: weatherInfo.wetness,
    weatherWaterDepth_mm: weatherInfo.waterDepth_mm,
    weatherFogBoost: weatherInfo.fogDensityBoost,
    activeWeatherLabel: weatherInfo.label,
    activeRoadworkLabel,
    activeWildlifeLabel,
    activeFrostHeaveLabel,
    activeSlowVehicleLabel,
  };
}
