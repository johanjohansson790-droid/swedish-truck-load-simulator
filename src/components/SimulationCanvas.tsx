/**
 * Tunn React-brygga till SceneController.
 *
 * React äger enbart livscykeln (mount/unmount), fönsterstorlek via ResizeObserver och val av GraphicsQuality.
 * Inga useState-uppdateringar sker per bildruta – 60 Hz-loopen läser simuleringsdata direkt ur en ref/callback.
 */
import { useEffect, useRef } from 'react';
import type { GraphicsQuality } from '../rendering/GraphicsConfig';
import type { LightingTimeOfDay } from '../rendering/LightingRig';
import { SceneController, type RegisteredVehicleRig, type SimulationSnapshot } from '../rendering/SceneController';

export interface SimulationCanvasProps {
  quality: GraphicsQuality;
  timeOfDay?: LightingTimeOfDay;
  /** Callback som läser aktuell skrivskyddad ögonblicksbild per bildruta utan React-omrendering */
  getSnapshot?: () => SimulationSnapshot | null;
  /** Valfri hook för att registrera 3D-fordonsrigg vid mount */
  onControllerReady?: (controller: SceneController) => RegisteredVehicleRig | void;
  className?: string;
}

export function SimulationCanvas({
  quality,
  timeOfDay = 'day',
  getSnapshot,
  onControllerReady,
  className,
}: SimulationCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const controllerRef = useRef<SceneController | null>(null);
  const snapshotFnRef = useRef(getSnapshot);
  snapshotFnRef.current = getSnapshot;

  // Mount / unmount av WebGLRenderer & SceneController
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const controller = new SceneController(canvas, quality);
    controllerRef.current = controller;

    const maybeRig = onControllerReady?.(controller);
    if (maybeRig) controller.attachVehicleRig(maybeRig);

    const applySize = () => {
      controller.resize(container.clientWidth || 1, container.clientHeight || 1);
    };
    applySize();

    const ro = new ResizeObserver(applySize);
    ro.observe(container);

    controller.startLoop(() => snapshotFnRef.current?.() ?? null);

    return () => {
      ro.disconnect();
      controller.dispose();
      controllerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Växla kvalitetsprofil utan att återskapa WebGL-kontexten
  useEffect(() => {
    controllerRef.current?.setQuality(quality);
  }, [quality]);

  // Växla tid på dygnet
  useEffect(() => {
    controllerRef.current?.setTimeOfDay(timeOfDay);
  }, [timeOfDay]);

  return (
    <div ref={containerRef} className={className} style={{ width: '100%', height: '100%', position: 'relative' }}>
      <canvas ref={canvasRef} style={{ width: '100%', height: '100%', display: 'block', touchAction: 'none' }} />
    </div>
  );
}
