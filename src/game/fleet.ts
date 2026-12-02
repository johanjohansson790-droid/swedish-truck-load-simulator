/**
 * Åkeriflotta, däck-/bromsslitage, drivmedelsval (Diesel/HVO100/LNG/Bio-LNG) och verkstad.
 *
 * Ren TypeScript-modul (noll UI/3D).
 * Viktig åtskillnad:
 *  - Samtliga priser, slitagekurvor, verkstadskostnader och drivmedelspriser nedan är uttalade
 *    spelpremisser i åkeriläget och modifierar ALDRIG verifierade fordonsregisterdata (CMO123/EAO533).
 *  - Det dynamiska däckmönsterdjupet (`treadDepth_mm`) matas direkt in i den fysikaliska
 *    vattenplaningsmodellen (NASA TN D-2056) i ruttläget.
 */

export type FuelBlendId = 'diesel' | 'hvo100' | 'lng' | 'biolng';
export type TyreSeason = 'summer' | 'winter_friction';

export interface FuelBlendSpec {
  id: FuelBlendId;
  label: string;
  shortLabel: string;
  baseKind: 'diesel' | 'lng';
  /** Schablonpris [kr/l eller kr/kg] (spelpremiss) */
  price_krPerUnit: number;
  /** Netto well-to-wheel/spelpremiss-referens [kg CO₂ per liter/kg] */
  co2_kgPerUnit: number;
  unitLabel: 'l' | 'kg';
  isGreen: boolean;
  note: string;
}

export const FUEL_BLENDS: Record<FuelBlendId, FuelBlendSpec> = {
  diesel: {
    id: 'diesel',
    label: 'Diesel EN 590',
    shortLabel: 'Diesel',
    baseKind: 'diesel',
    price_krPerUnit: 19.5,
    co2_kgPerUnit: 2.68,
    unitLabel: 'l',
    isGreen: false,
    note: 'Standarddiesel (EN 590, 2,68 kg CO₂/l tank-to-wheel).',
  },
  hvo100: {
    id: 'hvo100',
    label: 'HVO100 (Förnybar)',
    shortLabel: 'HVO100',
    baseKind: 'diesel',
    price_krPerUnit: 23.2,
    co2_kgPerUnit: 0.32,
    unitLabel: 'l',
    isGreen: true,
    note: 'Förnybar HVO100 (spelpremiss: ca −88 % netto-CO₂, högre literpris men ger miljöbonus på gröna kontrakt).',
  },
  lng: {
    id: 'lng',
    label: 'LNG (Flytande gas)',
    shortLabel: 'LNG',
    baseKind: 'lng',
    price_krPerUnit: 22.0,
    co2_kgPerUnit: 2.75,
    unitLabel: 'kg',
    isGreen: false,
    note: 'Fossil flytande gas (2,75 kg CO₂/kg CH₄ + pilotdiesel).',
  },
  biolng: {
    id: 'biolng',
    label: 'Bio-LNG / LBG (Förnybar)',
    shortLabel: 'Bio-LNG',
    baseKind: 'lng',
    price_krPerUnit: 25.5,
    co2_kgPerUnit: 0.45,
    unitLabel: 'kg',
    isGreen: true,
    note: 'Flytande biogas LBG (spelpremiss: ca −84 % netto-CO₂, ger miljöbonus på gröna kontrakt).',
  },
};

export function defaultFuelBlendForVehicle(vehicleId: string): FuelBlendId {
  return vehicleId === 'CMO123' ? 'lng' : 'diesel';
}

export function allowedFuelBlendsForVehicle(vehicleId: string): FuelBlendId[] {
  return vehicleId === 'CMO123' ? ['lng', 'biolng'] : ['diesel', 'hvo100'];
}

export function isGreenFuelBlend(blend: FuelBlendId): boolean {
  return FUEL_BLENDS[blend].isGreen;
}

export interface VehicleMaintenanceState {
  vehicleId: string;
  /** Aktuellt däckmönsterdjup [mm] (matas direkt in i vattenplaning/grepp) */
  treadDepth_mm: number;
  tyreSeason: TyreSeason;
  /** Bromsbeläggens skick [0..100 %] */
  brakePadHealth_pct: number;
  /** Ackumulerad körsträcka i åkeriläget [km] */
  odometer_km: number;
  /** Valt drivmedel i åkeriläget */
  fuelBlend: FuelBlendId;
}

export type WorkshopServiceId = 'summer_tyres' | 'winter_tyres' | 'brake_service' | 'full_service';

export interface WorkshopServiceDef {
  id: WorkshopServiceId;
  title: string;
  cost_kr: number;
  description: string;
}

export const WORKSHOP_SERVICES: readonly WorkshopServiceDef[] = [
  {
    id: 'summer_tyres',
    title: 'Nya sommardäck (10,0 mm)',
    cost_kr: 18_000,
    description: 'Återställer mönsterdjupet till 10,0 mm för optimalt våtgrepp och vattenplaningsskydd.',
  },
  {
    id: 'winter_tyres',
    title: 'Nordiska vinterdäck (11,0 mm)',
    cost_kr: 24_000,
    description: '11,0 mm vintermönster med bättre vintergrepp på Vinterfjället & Skogsleden.',
  },
  {
    id: 'brake_service',
    title: 'Bromsbelägg & skivservice (100 %)',
    cost_kr: 12_500,
    description: 'Byter slitna eller överhettade bromsbelägg och återställer full termisk marginal.',
  },
  {
    id: 'full_service',
    title: 'Stor åkeriservice (Däck + Bromsar)',
    cost_kr: 32_000,
    description: 'Komplett däckbyte (10,5 mm, behåller säsongstyp) och nya bromsbelägg (100 %) i ett paket.',
  },
];

export type FleetUpgradeId =
  | 'thermo_wall'
  | 'coil_kit'
  | 'trailer_box18'
  | 'trailer_full38'
  | 'hct_adouble';

export interface FleetUpgradeDef {
  id: FleetUpgradeId;
  title: string;
  cost_kr: number;
  description: string;
}

export const FLEET_UPGRADES: readonly FleetUpgradeDef[] = [
  {
    id: 'thermo_wall',
    title: '2-zons Termovägg (Kyl & Frys)',
    cost_kr: 14_000,
    description: 'Låser upp högt betalda livsmedels- och fryskontrakt på Frakttavlan.',
  },
  {
    id: 'coil_kit',
    title: 'Coilvagga & Klosspaket (8 §)',
    cost_kr: 9_500,
    description: 'Låser upp tunga stålcoil- och industrikontrakt enligt TSFS 2017:25 8 §.',
  },
  {
    id: 'trailer_box18',
    title: 'Skåpkärra 18 t (Centralaxel)',
    cost_kr: 45_000,
    description: 'Låser upp 40+ t ekipagetransporter med extra volym på Frakttavlan.',
  },
  {
    id: 'trailer_full38',
    title: '25,25 m BK4 Fullsläp (38 t)',
    cost_kr: 85_000,
    description: 'Låser upp tunga 60–64 t BK4- och Norrlandskontrakt med 5-axligt fjärrsläp.',
  },
  {
    id: 'hct_adouble',
    title: '34,5 m HCT A-dubbel (74 t)',
    cost_kr: 145_000,
    description: 'Låser upp de mest lönsamma 74 t E4 HCT-fjärrkontrakten över Högbron.',
  },
];

export function createVehicleMaintenance(vehicleId: string): VehicleMaintenanceState {
  return {
    vehicleId,
    treadDepth_mm: 10.0,
    tyreSeason: 'summer',
    brakePadHealth_pct: 100,
    odometer_km: 0,
    fuelBlend: defaultFuelBlendForVehicle(vehicleId),
  };
}

export function createDefaultFleet(): Record<string, VehicleMaintenanceState> {
  return {
    CMO123: createVehicleMaintenance('CMO123'),
    EAO533: createVehicleMaintenance('EAO533'),
    TYP6X4: createVehicleMaintenance('TYP6X4'),
  };
}

export function getVehicleMaintenance(
  fleet: Record<string, VehicleMaintenanceState>,
  vehicleId: string,
): VehicleMaintenanceState {
  return fleet[vehicleId] ?? createVehicleMaintenance(vehicleId);
}

export interface RunWearInput {
  distance_km: number;
  grossTon: number;
  peakBrakeTemp_C: number;
  peakCombinedG: number;
  gravelKm?: number;
}

export interface RunWearResult {
  next: VehicleMaintenanceState;
  tyreWear_mm: number;
  brakeWear_pct: number;
}

/**
 * Handräkningsbar slitageformel per slutförd rutt (spelpremiss).
 * Hård kurvkörning (> 0,30 g), grusväg och överhettade bromsar (> 300 °C) sliter märkbart snabbare,
 * medan mjuk körning med VEB+ håller bromsbeläggen nära nyskick.
 */
export function applyRunWear(prev: VehicleMaintenanceState, inp: RunWearInput): RunWearResult {
  const dist = Math.max(0, inp.distance_km);
  const gross = Math.max(10, inp.grossTon);
  const gravel = Math.max(0, inp.gravelKm ?? 0);

  const baseTyre = dist * (0.045 + Math.max(0, gross - 18) * 0.0012);
  const hardTyre = Math.max(0, inp.peakCombinedG - 0.3) * 0.45;
  const gravelTyre = gravel * 0.05;
  const tyreWear_mm = Math.round((baseTyre + hardTyre + gravelTyre) * 100) / 100;

  const baseBrake = dist * 0.35;
  const thermalBrake = inp.peakBrakeTemp_C > 300 ? (inp.peakBrakeTemp_C - 300) * 0.06 : 0;
  const brakeWear_pct = Math.round((baseBrake + thermalBrake) * 10) / 10;

  const next: VehicleMaintenanceState = {
    ...prev,
    treadDepth_mm: Math.max(1.2, Math.round((prev.treadDepth_mm - tyreWear_mm) * 100) / 100),
    brakePadHealth_pct: Math.max(0, Math.round((prev.brakePadHealth_pct - brakeWear_pct) * 10) / 10),
    odometer_km: Math.round((prev.odometer_km + dist) * 10) / 10,
  };
  return { next, tyreWear_mm, brakeWear_pct };
}

export function applyWorkshopService(
  balance_kr: number,
  fleet: Record<string, VehicleMaintenanceState>,
  vehicleId: string,
  serviceId: WorkshopServiceId,
): { ok: boolean; balance_kr: number; fleet: Record<string, VehicleMaintenanceState>; message: string } {
  const def = WORKSHOP_SERVICES.find((s) => s.id === serviceId);
  if (!def) return { ok: false, balance_kr, fleet, message: 'Okänd verkstadstjänst.' };
  if (balance_kr < def.cost_kr) {
    return {
      ok: false,
      balance_kr,
      fleet,
      message: `Otillräckligt åkerisaldo (${Math.round(balance_kr).toLocaleString('sv-SE')} kr < ${def.cost_kr.toLocaleString('sv-SE')} kr).`,
    };
  }
  const cur = getVehicleMaintenance(fleet, vehicleId);
  let updated: VehicleMaintenanceState = { ...cur };
  if (serviceId === 'summer_tyres') {
    updated = { ...cur, treadDepth_mm: 10.0, tyreSeason: 'summer' };
  } else if (serviceId === 'winter_tyres') {
    updated = { ...cur, treadDepth_mm: 11.0, tyreSeason: 'winter_friction' };
  } else if (serviceId === 'brake_service') {
    updated = { ...cur, brakePadHealth_pct: 100 };
  } else if (serviceId === 'full_service') {
    updated = { ...cur, treadDepth_mm: Math.max(cur.treadDepth_mm, 10.5), brakePadHealth_pct: 100 };
  }
  return {
    ok: true,
    balance_kr: balance_kr - def.cost_kr,
    fleet: { ...fleet, [vehicleId]: updated },
    message: `${def.title} utförd på ${vehicleId} (−${def.cost_kr.toLocaleString('sv-SE')} kr).`,
  };
}

export function purchaseFleetUpgrade(
  balance_kr: number,
  ownedUpgrades: readonly FleetUpgradeId[],
  upgradeId: FleetUpgradeId,
): { ok: boolean; balance_kr: number; ownedUpgrades: FleetUpgradeId[]; message: string } {
  const def = FLEET_UPGRADES.find((u) => u.id === upgradeId);
  if (!def) return { ok: false, balance_kr, ownedUpgrades: [...ownedUpgrades], message: 'Okänd utrustning.' };
  if (ownedUpgrades.includes(upgradeId)) {
    return { ok: false, balance_kr, ownedUpgrades: [...ownedUpgrades], message: `${def.title} ingår redan i flottan.` };
  }
  if (balance_kr < def.cost_kr) {
    return {
      ok: false,
      balance_kr,
      ownedUpgrades: [...ownedUpgrades],
      message: `Otillräckligt saldo (${Math.round(balance_kr).toLocaleString('sv-SE')} kr < ${def.cost_kr.toLocaleString('sv-SE')} kr).`,
    };
  }
  return {
    ok: true,
    balance_kr: balance_kr - def.cost_kr,
    ownedUpgrades: [...ownedUpgrades, upgradeId],
    message: `Inköpt till åkeriflottan: ${def.title} (−${def.cost_kr.toLocaleString('sv-SE')} kr)!`,
  };
}

export function setVehicleFuelBlend(
  fleet: Record<string, VehicleMaintenanceState>,
  vehicleId: string,
  blend: FuelBlendId,
): Record<string, VehicleMaintenanceState> {
  const allowed = allowedFuelBlendsForVehicle(vehicleId);
  if (!allowed.includes(blend)) return fleet;
  const cur = getVehicleMaintenance(fleet, vehicleId);
  return { ...fleet, [vehicleId]: { ...cur, fuelBlend: blend } };
}
