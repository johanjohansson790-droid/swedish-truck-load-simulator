/**
 * Fysikmotorns egna datatyper. Fysikmotorn är helt frikopplad från UI,
 * fordonsdatabas och regelverk: allt den behöver beskrivs här.
 *
 * Koordinatsystem (fordonsfast, en stel enhet):
 *   x  [m]  längs fordonet, positiv BAKÅT, x = 0 i referenspunkten (normalt framaxelns centrum)
 *   y  [m]  i sidled, positiv åt VÄNSTER (förarsidan i Sverige), y = 0 i fordonets centrumlinje
 *   z  [m]  höjd över marken, positiv uppåt
 * Krafter i N (positiv nedåt för laster, positiv uppåt för reaktioner).
 */

export interface PhysAxle {
  id: string;
  /** Längsposition [m] (positiv bakåt från referenspunkten) */
  x: number;
  /** Drivande axel? */
  driven: boolean;
  /** Kan axeln lyftas? */
  liftable: boolean;
  /** Spårvidd [m] mellan hjulens (vid dubbelmontage: hjulparets) belastningscentrum. null = okänd */
  trackWidth: number | null;
  /** Kopplingspunkt (dragögla på centralaxelsläp): kan ha negativ tomviktsreaktion om boggin skjuts framför tom-TP */
  coupling?: boolean;
}

/**
 * Fördelningsmodell inom en axelgrupp (t.ex. boggi).
 * Andelarna anger hur stor del av gruppens last varje axel bär.
 * Andelar för upplyfta axlar ignoreras och resten normaliseras.
 */
export type ShareModel =
  | { kind: 'fixed'; shares: Record<string, number> }
  | {
      /** Lastberoende fördelning, linjär interpolation mot gruppens last [N]. */
      kind: 'table';
      points: { groupLoadN: number; shares: Record<string, number> }[];
    };

/**
 * 'increment': andelarna gäller för tillskottslast utöver (uppmätt) tomvikt, och
 *   tabellen slås upp mot tillskottslasten.
 * 'total': andelarna gäller för gruppens totala last (t.ex. ECU-reglerad luftfjädring
 *   som styr tryckförhållandet). Tabellen slås upp mot totallasten.
 */
export type ShareBasis = 'increment' | 'total';

export interface SupportGroup {
  id: string;
  axleIds: string[];
  share: ShareModel;
  shareBasis: ShareBasis;
}

export type Distribution =
  | {
      /** Två stödgrupper (främre, bakre) → statiskt bestämt givet gruppernas interna fördelning. */
      kind: 'groups';
      groups: [SupportGroup, SupportGroup];
    }
  | {
      /** Elastisk modell: stel ram på linjära fjädrar [N/m] per axel. */
      kind: 'elastic';
      springRates: Record<string, number>;
    };

export interface TareData {
  /** Tomvikt per axel [N], uppmätt eller uppskattad */
  axleLoadsN: Record<string, number>;
  /** Vilka axlar var upplyfta när tomvikten bestämdes */
  measuredWithLifted: string[];
  /** Tomviktens tyngdpunkt i sidled [m] (0 om okänd) */
  cogY: number;
  /** Tomviktens tyngdpunktshöjd [m] (används bara i kvasistatiska fall) */
  cogZ: number;
}

export interface RigidUnit {
  axles: PhysAxle[];
  distribution: Distribution;
  tare: TareData;
}

export interface PointLoad {
  id: string;
  /** Vertikal tyngdkraft [N] (= massa · g) */
  forceN: number;
  x: number;
  y: number;
  z: number;
}

/** Kvasistatiskt lastfall (förberett för dynamik). Allt noll = statiskt. */
export interface QuasiStaticCase {
  /** Väglutning [rad], positiv = uppför i färdriktningen */
  gradeRad: number;
  /** Longitudinell acceleration [m/s²], positiv = accelererar framåt, negativ = bromsar */
  ax: number;
  /** Lateral acceleration [m/s²], positiv = åt vänster (vänsterkurva ger centripetal acc. åt vänster) */
  ay: number;
}

export interface SolveOptions {
  lifted?: string[];
  quasiStatic?: QuasiStaticCase;
  maxIterations?: number;
  /** Konvergenstolerans [N] */
  toleranceN?: number;
}

export type IssueSeverity = 'error' | 'warning' | 'info';

export interface PhysicsIssue {
  code:
    | 'INVALID_INPUT'
    | 'NEGATIVE_REACTION'
    | 'WHEEL_LIFT'
    | 'AXLE_NOT_LIFTABLE'
    | 'GROUP_ALL_LIFTED'
    | 'NOT_CONVERGED'
    | 'UNSTABLE'
    | 'LATERAL_UNKNOWN'
    | 'TARE_MODEL_MISMATCH';
  severity: IssueSeverity;
  message: string;
  axleId?: string;
}

export interface AxleResult {
  id: string;
  lifted: boolean;
  /** Total axellast [N] */
  loadN: number;
  /** Andel från tomvikt [N] */
  tareN: number;
  /** Andel från last [N] */
  cargoN: number;
  /** Vänster/höger hjulsida [N], null om spårvidd saknas */
  leftN: number | null;
  rightN: number | null;
}

export interface Cog {
  x: number;
  y: number;
  z: number;
}

export interface GroupResult {
  id: string;
  axleIds: string[];
  loadN: number;
  /** Effektivt belastningscentrum för gruppen [m] */
  effectiveX: number;
  /** Använda andelar (efter normalisering för lyfta axlar) */
  shares: Record<string, number>;
}

export interface SolveResult {
  axles: AxleResult[];
  groups: GroupResult[];
  /** Summan av vertikala laster (normalkomponent) [N] */
  totalN: number;
  tareN: number;
  cargoN: number;
  /** Totala tyngdpunkten (statisk, före kvasistatisk förskjutning) */
  cog: Cog;
  /** Lastens tyngdpunkt, null om ingen last */
  cargoCog: Cog | null;
  /** Teoretiskt axelavstånd (främre grupps → bakre grupps effektiva centrum) [m], null vid elastisk modell */
  theoreticalWheelbase: number | null;
  converged: boolean;
  iterations: number;
  issues: PhysicsIssue[];
  /** true om lösningen är fysikaliskt giltig (inga fel) */
  valid: boolean;
}
