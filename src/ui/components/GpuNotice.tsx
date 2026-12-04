import { gpuInfo } from '../three/gpu';
import {
  QUALITY_LABELS,
  formatPerfHudSummary,
  hardwarePresetHint,
  recommendedStepDownQuality,
  type PerfQuality,
  type PerfSnapshot,
} from '../three/perfMonitor';

/** Visar grafikkort, rekommenderad grafiknivå, prestandastatus och tips vid inbyggd/programvarugrafik. */
export function GpuNotice({
  perf,
  onSelectQuality,
}: {
  perf?: PerfSnapshot | null;
  onSelectQuality?: (q: PerfQuality) => void;
}) {
  const g = gpuInfo();
  const name = g.renderer?.replace(/^ANGLE \((.*)\)$/, '$1') ?? 'okänt';
  const stepDown = perf?.lowFpsWarning ? recommendedStepDownQuality(perf.quality) : null;
  return (
    <div className="small" style={{ marginTop: 8 }}>
      <div>
        Grafikkort: <strong>{name}</strong>
      </div>
      <div className="muted" style={{ marginTop: 4 }}>
        {hardwarePresetHint(g)}
      </div>
      {perf && (
        <div className="muted num" style={{ marginTop: 4 }}>
          3D-prestanda just nu: <strong>{formatPerfHudSummary(perf)}</strong>
          {perf.triangles > 0 ? ` · ${perf.triangles.toLocaleString('sv-SE')} trianglar` : ''}
        </div>
      )}
      {perf?.lowFpsWarning && (
        <div className="notice small" style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: '1 1 220px' }}>{perf.lowFpsWarning}</span>
          {stepDown && onSelectQuality && (
            <button
              type="button"
              className="btn small primary"
              onClick={() => onSelectQuality(stepDown)}
            >
              Sänk till {QUALITY_LABELS[stepDown]}
            </button>
          )}
        </div>
      )}
      {(g.integrated || g.software) && (
        <div className="notice small" style={{ marginTop: 6 }}>
          Spelet körs på {g.software ? 'programvarurendering' : 'processorns inbyggda grafik'}. På en speldator med eget grafikkort: öppna Windows
          Inställningar → System → Skärm → Grafik, välj Lastsimulator och <strong>Hög prestanda</strong> (eller välj det kraftfulla kortet för
          programmet i NVIDIA-kontrollpanelen). Starta sedan om spelet.
        </div>
      )}
    </div>
  );
}

