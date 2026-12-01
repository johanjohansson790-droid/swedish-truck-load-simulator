/**
 * Konvertering fordonsprofil (mm/kg) → fysikmodell (SI). Ingen fysik här.
 */
import type { RigidUnit, ShareModel } from '../physics/types';
import { kgToN, mmToM } from '../physics/units';
import type { AxleGroupProfile, ShareModelProfile, VehicleProfile } from './types';

export interface ProfileOverrides {
  /** Ersätt grupp-fördelningsmodell (t.ex. vid känslighetsanalys) */
  shareOverride?: Record<string, ShareModelProfile>;
  /** Förskjutning av axelpositioner [mm] */
  axleOffset_mm?: Record<string, number>;
  /** Förändring av tomvikt per axel [kg] */
  tareDelta_kg?: Record<string, number>;
}

export function shareProfileToModel(p: ShareModelProfile): ShareModel {
  if (p.kind === 'fixed') return { kind: 'fixed', shares: { ...(p.shares ?? {}) } };
  return {
    kind: 'table',
    points: (p.points ?? []).map((pt) => ({ groupLoadN: kgToN(pt.groupLoad_kg), shares: { ...pt.shares } })),
  };
}

export function profileToRigidUnit(v: VehicleProfile, o: ProfileOverrides = {}): RigidUnit {
  const tare: Record<string, number> = {};
  for (const a of v.axles) {
    const raw = a.tare_kg + (o.tareDelta_kg?.[a.id] ?? 0);
    tare[a.id] = kgToN(a.coupling ? raw : Math.max(0, raw));
  }
  const grp = (g: AxleGroupProfile) => ({
    id: g.id,
    axleIds: [...g.axleIds],
    share: shareProfileToModel(o.shareOverride?.[g.id] ?? g.share),
    shareBasis: g.shareBasis,
  });
  return {
    axles: v.axles.map((a) => ({
      id: a.id,
      x: mmToM(a.position_mm + (o.axleOffset_mm?.[a.id] ?? 0)),
      driven: a.driven,
      liftable: a.liftable,
      trackWidth: a.trackWidth_mm === null ? null : mmToM(a.trackWidth_mm),
      ...(a.coupling ? { coupling: true } : {}),
    })),
    distribution: { kind: 'groups', groups: [grp(v.groups[0]), grp(v.groups[1])] },
    tare: {
      axleLoadsN: tare,
      measuredWithLifted: [...v.weights.tareMeasuredWithLifted],
      cogY: mmToM(v.weights.tareCogLateral_mm),
      cogZ: mmToM(v.weights.tareCogHeight_mm),
    },
  };
}

/** Grundläggande schemavalidering av en profil (t.ex. vid import av JSON). */
export function validateProfile(v: VehicleProfile): string[] {
  const e: string[] = [];
  if (v.schemaVersion !== 1) e.push('Okänd schemaversion.');
  if (!/^[A-ZÅÄÖ0-9]{2,8}$/.test(v.registration)) e.push('Ogiltigt registreringsnummer.');
  if (!Array.isArray(v.axles) || v.axles.length < 2) e.push('Minst två axlar krävs.');
  const ids = new Set(v.axles.map((a) => a.id));
  if (ids.size !== v.axles.length) e.push('Axel-id måste vara unika.');
  let prev = -Infinity;
  for (const a of v.axles) {
    if (!(a.position_mm >= prev)) e.push(`Axlarna måste anges framifrån och bakåt (${a.id}).`);
    prev = a.position_mm;
    if (!(a.tare_kg >= 0)) e.push(`Tomvikt för ${a.id} måste vara ≥ 0.`);
    if (a.technicalMax_kg !== null && !(a.technicalMax_kg > 0)) e.push(`Tekniskt axeltryck för ${a.id} måste vara > 0.`);
  }
  if (!Array.isArray(v.groups) || v.groups.length !== 2) e.push('Exakt två axelgrupper (främre/bakre) krävs.');
  else {
    const seen = new Set<string>();
    for (const g of v.groups)
      for (const id of g.axleIds) {
        if (!ids.has(id)) e.push(`Grupp ${g.id} refererar okänd axel ${id}.`);
        if (seen.has(id)) e.push(`Axel ${id} finns i flera grupper.`);
        seen.add(id);
      }
    if (seen.size !== ids.size) e.push('Alla axlar måste tillhöra en grupp.');
  }
  const cs = v.cargoSpace;
  if (!(cs.length_mm > 0 && cs.width_mm > 0)) e.push('Lastutrymmets längd och bredd måste vara > 0.');
  // Obs: summan av axeltomvikter (modellens tomvikt) får avvika från registrets tjänstevikt –
  // t.ex. vid uppmätt tomvikt med annan bränslenivå. Avvikelsen visas i gränssnittet.
  const d = v.dynamics;
  if (d) {
    if (d.rollRate_degPerG !== null && !(d.rollRate_degPerG >= 0 && d.rollRate_degPerG < 30)) e.push('Krängvinkel per g ska vara 0–30 °/g.');
    if (d.rollAxisHeight_mm !== null && !(d.rollAxisHeight_mm >= 0 && d.rollAxisHeight_mm < 3000)) e.push('Krängaxelns höjd ska vara 0–3 000 mm.');
    const est = d.rolloverEstimate;
    if (est)
      for (const [name, r] of [['stödaxel nere', est.tagDown], ['stödaxel lyft', est.tagLifted]] as const)
        if (!(r.min > 0 && r.min <= r.g && r.g <= r.max && r.max < 1.5)) e.push(`Tippgränsens uppskattning (${name}) ska uppfylla 0 < min ≤ värde ≤ max < 1,5 g.`);
    if (d.engineBrakeCurve && d.engineBrakeCurve.some((p) => !(p.rpm > 0 && p.kW > 0))) e.push('Motorbromsens effekt per varvtal ska vara positiv.');
    if (d.brakeShares) {
      const vals = Object.entries(d.brakeShares);
      if (vals.some(([id, x]) => !ids.has(id) || !(x >= 0 && x <= 1))) e.push('Bromsfördelningen ska ha andelar 0–100 % för befintliga axlar.');
      const sum = vals.reduce((a, [, x]) => a + x, 0);
      if (Math.abs(sum - 1) > 0.005) e.push(`Bromsfördelningen ska summera till 100 % (nu ${(sum * 100).toFixed(1).replace('.', ',')} %).`);
    }
  }
  return e;
}
