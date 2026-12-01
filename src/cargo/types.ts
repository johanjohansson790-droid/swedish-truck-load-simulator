/**
 * Godsmodell. Positioner i lastutrymmets koordinater [m]:
 *   u: längs lastutrymmet från framväggen (framstam) och bakåt
 *   v: tvärs lastutrymmet från VÄNSTER innervägg (förarsidan) mot höger
 *   w: höjd över lastgolvet (underkant av kollit)
 * Rotation 0: kollits längd längs u. Rotation 90: längd längs v.
 */
export type CargoKind =
  | 'EUR'
  | 'FIN'
  | 'HALF'
  | 'QUARTER'
  | 'IND'
  | 'IBC'
  | 'custom'
  | 'colli'
  /** Stående pappersrulle (cylinderaxel lodrät – rullar inte, men kan tippa) */
  | 'ROLL_ST'
  /** Liggande pappersrulle (cylinderaxel tvärs flaket i grundläget – rullar längs flaket) */
  | 'ROLL_LY'
  /** Stålcoil, liggande med "ögat tvärs" i grundläget – rullar längs flaket */
  | 'COIL'
  /** Kabeltrumma med flänsar – rullar längs flaket i grundläget */
  | 'DRUM';

/** Cylindrisk rullaxel i kollits lokala grundorientering (rotated = false). */
export type RollAxis = 'none' | 'u' | 'v';

/** Temperaturzon för termogods (2-zons mellanvägg i isolerat skåp). */
export type TempZone = 'frozen' | 'chilled' | 'ambient' | 'heated';

export interface CargoItem {
  id: string;
  name: string;
  kind: CargoKind;
  /** Mått [m] i rotation 0: length längs u, width längs v */
  length: number;
  width: number;
  height: number;
  /** Total massa inkl. lastbärare [kg] */
  mass: number;
  /** Tyngdpunktens höjd över kollits underkant [m] */
  cogHeight: number;
  /** Tyngdpunktens förskjutning från fotavtryckets centrum [m] (längs u, v efter rotation) */
  cogOffsetU: number;
  cogOffsetV: number;
  rotated: boolean;
  /** Fotavtryckets minsta hörn [m] */
  u: number;
  v: number;
  w: number;
  loaded: boolean;
  /** Lossningsordning: 1 = lossas först. null = ingen ordning */
  stop: number | null;
  /** Får kollit flyttas av optimeraren? */
  fixed: boolean;
  /** Får gods staplas ovanpå? */
  stackable: boolean;
  /** Fyllnadsgrad för vätskelast (0–1, t.ex. 0,6 = 60 % fylld IBC-tank). Saknas/null eller ≥ 0,98 = inget skvalp. */
  liquidFill?: number | null;
  /**
   * Rullande cylindriskt gods: cylinderaxelns riktning i grundorienteringen. 'v' = axeln tvärs flaket → kollit rullar
   * framåt/bakåt längs u; 'u' = axeln längs flaket → kollit rullar i sidled. Saknas/'none' = rullar inte.
   */
  rollAxis?: RollAxis;
  /** Cylinderns radie [m] för rullande gods */
  cylinderRadius_m?: number | null;
  /**
   * Kilklossarnas höjd [mm] på båda sidor om rullande gods (TSFS 2017:25 8 § allmänt råd). Saknas/0 = oklossad,
   * null = klossad men höjden är okänd (→ "kan inte fastställas"). Klossarna antas vara fixerade mot golvet.
   */
  wedgeHeight_mm?: number | null;
  /** Vagga (t.ex. coilvagga) med anliggningsvinkel [grader] enligt vaggans märkning. Saknas/0 = ingen vagga. */
  cradleAngle_deg?: number | null;
  /** Eventuellt temperaturkrav för termotransport (saknas/'ambient' = inget zonkrav) */
  tempZone?: TempZone;
}

export interface PalletType {
  kind: CargoKind;
  name: string;
  length: number;
  width: number;
  /** Lastbärarens egenvikt [kg] (typvärde) */
  tare: number;
  /** Höjd [m] (standard 1,2 m för pallgods) */
  height?: number;
  /** Föreslagen massa [kg] när kollit ställs fram på kajen */
  defaultMass?: number;
  /** Rullande cylindriskt gods (se CargoItem.rollAxis) */
  rollAxis?: RollAxis;
  /** Cylinderradie [m] */
  radius?: number;
  /** Etikett i singular/plural (standard "pall"/"pallar") */
  unit?: [string, string];
}

/**
 * Vanliga lastbärare (nominella mått). Egenvikter är typvärden, kan variera. Måtten för rullar, coil och trumma är
 * typiska exempel (spelantaganden) – verkligt gods mäts och vägs.
 */
export const PALLET_TYPES: PalletType[] = [
  { kind: 'EUR', name: 'EUR-pall (EPAL 1)', length: 1.2, width: 0.8, tare: 25 },
  { kind: 'FIN', name: 'FIN-pall', length: 1.2, width: 1.0, tare: 30 },
  { kind: 'IND', name: 'Industripall', length: 1.2, width: 1.0, tare: 30 },
  { kind: 'IBC', name: 'IBC-tank 1 000 l (vätska)', length: 1.2, width: 1.0, tare: 60, height: 1.16, defaultMass: 660, unit: ['IBC-tank', 'IBC-tankar'] },
  { kind: 'HALF', name: 'Halvpall', length: 0.8, width: 0.6, tare: 10 },
  { kind: 'QUARTER', name: 'Kvartspall', length: 0.6, width: 0.4, tare: 5 },
  { kind: 'ROLL_ST', name: 'Pappersrulle, stående (Ø 1,10 m)', length: 1.1, width: 1.1, tare: 0, height: 1.25, defaultMass: 1100, rollAxis: 'none', radius: 0.55, unit: ['rulle', 'rullar'] },
  { kind: 'ROLL_LY', name: 'Pappersrulle, liggande (Ø 1,10 m)', length: 1.1, width: 1.25, tare: 0, height: 1.1, defaultMass: 1100, rollAxis: 'v', radius: 0.55, unit: ['rulle', 'rullar'] },
  { kind: 'COIL', name: 'Stålcoil (Ø 1,20 m, bredd 0,90 m)', length: 1.2, width: 0.9, tare: 0, height: 1.2, defaultMass: 2400, rollAxis: 'v', radius: 0.6, unit: ['coil', 'coils'] },
  { kind: 'DRUM', name: 'Kabeltrumma (Ø 1,40 m)', length: 1.4, width: 0.95, tare: 0, height: 1.4, defaultMass: 1350, rollAxis: 'v', radius: 0.7, unit: ['kabeltrumma', 'kabeltrummor'] },
];

export const palletType = (kind: CargoKind): PalletType | undefined => PALLET_TYPES.find((p) => p.kind === kind);

/** Svensk enhetsetikett för en godstyp (singular/plural). */
export function kindUnit(kind: CargoKind): [string, string] {
  if (kind === 'colli' || kind === 'custom') return ['kolli', 'kollin'];
  return palletType(kind)?.unit ?? ['pall', 'pallar'];
}

/** Är godstypen ett cylindriskt kolli (stående eller liggande)? */
export const isCylinderKind = (kind: CargoKind): boolean => kind === 'ROLL_ST' || kind === 'ROLL_LY' || kind === 'COIL' || kind === 'DRUM';

export interface Footprint {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export function footprint(i: CargoItem): Footprint {
  const lu = i.rotated ? i.width : i.length;
  const lv = i.rotated ? i.length : i.width;
  return { u0: i.u, v0: i.v, u1: i.u + lu, v1: i.v + lv };
}

/** Kollits tyngdpunkt i lastutrymmets koordinater */
export function itemCog(i: CargoItem): { u: number; v: number; w: number } {
  const f = footprint(i);
  return { u: (f.u0 + f.u1) / 2 + i.cogOffsetU, v: (f.v0 + f.v1) / 2 + i.cogOffsetV, w: i.w + i.cogHeight };
}
