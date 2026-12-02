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
  routeWindAt,
  routeWorldPoint,
  type RouteDefinition,
  type RouteViolation,
} from './route';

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
  /** Har föraren redan varnats om aktiv vind-/iszon? */
  announcedWindIds: string[];
  announcedIceIdx: number[];
}

export interface RouteEventsStepInput {
  sFront: number;
  sRear: number;
  lateralOffset_m: number;
  speed_ms: number;
  /** Halv fordonsbredd [m] för sidokontroll mot TMA-vägarbete & älg */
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
  /** Effektiv vägfriktion efter ev. blankisfläck */
  effectiveMu: number;
  activeIceLabel: string | null;
  /** Aktiv vägarbetsvarning för HUD */
  activeRoadworkLabel: string | null;
  /** Aktiv viltvarning för HUD */
  activeWildlifeLabel: string | null;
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

  return {
    enabled,
    triggeredCameras: route.speedCameras.map(() => false),
    roadworkCooldowns_s: route.roadworks.map(() => 0),
    wildlife,
    announcedWindIds: [],
    announcedIceIdx: [],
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

  // Lokala vind- & iszoner gäller alltid för ruttens naturgeografi
  const windInfo = routeWindAt(inp.sFront, route);
  const iceInfo = routeLocalMuAt(inp.sFront, inp.baseMu, route);

  const triggeredCameras = [...prev.triggeredCameras];
  const roadworkCooldowns_s = prev.roadworkCooldowns_s.map((c) => Math.max(0, c - safeDt));
  const wildlife = prev.wildlife.map((w) => ({ ...w }));
  const announcedWindIds = [...prev.announcedWindIds];
  const announcedIceIdx = [...prev.announcedIceIdx];

  const flashedCameraIndices: number[] = [];
  const newViolations: RouteViolation[] = [];
  let cameraFineAdded_kr = 0;
  let wildlifeCollision = false;
  let wildlifeSavedAdded = 0;
  let toast: string | null = null;
  let alertKind: RouteEventsStepResult['alertKind'] = 'none';
  let activeRoadworkLabel: string | null = null;
  let activeWildlifeLabel: string | null = null;

  // Utgångsvärde för hastighetsgräns från ruttens ordinarie segment
  let effectiveSpeedLimit_kmh = 80;
  const idx = Math.max(0, Math.min(route.samples.length - 1, Math.round(inp.sFront / route.step_m)));
  effectiveSpeedLimit_kmh = route.samples[idx]?.speedLimit_kmh ?? 80;

  // 1. Vind- och isvarning (engångsnotis vid infart i zonen)
  if (windInfo.label && windInfo.windSpeed_ms >= 8) {
    const wz = route.windZones.find((z) => z.label === windInfo.label);
    if (wz && !announcedWindIds.includes(wz.id)) {
      announcedWindIds.push(wz.id);
      toast = `💨 ${windInfo.label} – håll i ratten!`;
    }
  }
  if (iceInfo.iceLabel) {
    const iceIdx = route.icePatches.findIndex((p) => p.label === iceInfo.iceLabel);
    if (iceIdx >= 0 && !announcedIceIdx.includes(iceIdx)) {
      announcedIceIdx.push(iceIdx);
      toast = `❄ ${iceInfo.iceLabel} – bromsa mjukt!`;
    }
  }

  if (prev.enabled) {
    // 2. ATK-fartkameror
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

    // 3. TMA-vägarbeten (sänkt hastighetsgräns + sidokontroll mot avspärrning)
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

    // 4. Korsande älgar vid viltpassager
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
      announcedWindIds,
      announcedIceIdx,
    },
    effectiveSpeedLimit_kmh,
    flashedCameraIndices,
    newViolations,
    cameraFineAdded_kr,
    wildlifeCollision,
    wildlifeSavedAdded,
    toast,
    alertKind,
    extraWindSpeed_ms: windInfo.windSpeed_ms,
    extraWindDir_rad: windInfo.windDir_rad,
    activeWindLabel: windInfo.label,
    effectiveMu: iceInfo.mu,
    activeIceLabel: iceInfo.iceLabel,
    activeRoadworkLabel,
    activeWildlifeLabel,
  };
}
