import { gpuInfo } from '../three/gpu';

/** Visar vilket grafikkort spelet använder och hur man byter till det kraftfulla kortet i Windows. */
export function GpuNotice() {
  const g = gpuInfo();
  const name = g.renderer?.replace(/^ANGLE \((.*)\)$/, '$1') ?? 'okänt';
  return (
    <div className="small" style={{ marginTop: 8 }}>
      <div>
        Grafikkort: <strong>{name}</strong>
      </div>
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
