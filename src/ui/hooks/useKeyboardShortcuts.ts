/**
 * Globala kortkommandon för lastkajen, menystyrning, ångra/gör om, truckläge, provkörning,
 * väglag, dygnsläge och utskrift.
 */
import { useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import type { PlacementOptions } from '../../cargo/collision';
import type { Scenario } from '../../cargo/scenario';
import type { CargoItem } from '../../cargo/types';
import type { Mission } from '../../game/missions';
import type { ForkliftKind } from '../../physics/forklift';
import { ROAD, type RoadSurface } from '../../physics/road';
import type { Action, initHistory } from '../../state/store';
import type { VehicleProfile } from '../../vehicles/types';
import { nudge } from '../components/cargoActions';
import type { DepartPlan, TestDriveSpec, TimeOfDay } from '../three/Scene3D';

const isField = (t: EventTarget | null) =>
  t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;

export interface KeyboardShortcutsParams<TMenu extends string | null> {
  hist: ReturnType<typeof initHistory>;
  scenario: Scenario;
  vehicle: VehicleProfile;
  activeItemsRaw: CargoItem[];
  activePlaceOpts: PlacementOptions;
  effUnit: string;
  menu: TMenu;
  mission: Mission | null;
  testDrive: TestDriveSpec | null;
  forkliftMode: 'off' | ForkliftKind;
  printOpen: boolean;
  depart: DepartPlan | null;
  timeOfDay: TimeOfDay;
  road: RoadSurface;
  saveName: string | null;
  dispatch: Dispatch<Action>;
  setMenu: Dispatch<SetStateAction<TMenu>>;
  setPrintOpen: Dispatch<SetStateAction<boolean>>;
  setForkliftMode: Dispatch<SetStateAction<'off' | ForkliftKind>>;
  setTimeOfDay: Dispatch<SetStateAction<TimeOfDay>>;
  setRoad: Dispatch<SetStateAction<RoadSurface>>;
  setSaveName: Dispatch<SetStateAction<string | null>>;
  setDepart: Dispatch<SetStateAction<DepartPlan | null>>;
  clearFreeWeighing: () => void;
  setSideOpen: Dispatch<SetStateAction<boolean>>;
  setShowSecuring: Dispatch<SetStateAction<boolean>>;
  startTestDrive: () => void;
  finishMission: () => void;
  curveTestRun: () => void;
  unloadItem: (id: string) => void;
  rotateItem: (id: string) => void;
  bestFor: (it: CargoItem) => void;
  frontFor: (it: CargoItem) => void;
  update: (id: string, patch: Partial<CargoItem>, move?: boolean) => void;
  setNotice: (text: string | null, kind?: 'info' | 'ok' | 'warn' | 'error') => void;
}

export function useKeyboardShortcuts<TMenu extends string | null>(params: KeyboardShortcutsParams<TMenu>) {
  const ref = useRef(params);
  ref.current = params;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const ks = ref.current;
      if (e.key === 'Escape' && ks.printOpen) {
        e.preventDefault();
        ks.setPrintOpen(false);
        return;
      }
      if (e.key === 'Escape' && ks.menu && (ks.testDrive || ks.forkliftMode !== 'off')) {
        if (ks.menu !== 'result') {
          e.preventDefault();
          ks.setMenu(null as TMenu);
        }
        return;
      }
      if (ks.testDrive || ks.forkliftMode !== 'off') return;
      const ctrl = e.ctrlKey || e.metaKey;
      const field = isField(e.target);
      if (ctrl && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        if (ks.depart) return;
        if (ks.printOpen) window.print();
        else ks.setPrintOpen(true);
        return;
      }
      if (ks.printOpen) return;
      if ((e.key === 'y' || e.key === 'Y') && !ks.menu && !ks.depart && !field && !ctrl && !e.altKey) {
        e.preventDefault();
        ks.setForkliftMode('counterbalance');
        ks.setNotice('Truckläge: W/S kör · A/D bakhjulsstyrning · R/F gaffelhöjd · Mellanslag lyft/ställ ned · Esc/Y avsluta.');
        return;
      }
      if ((e.key === 'n' || e.key === 'N') && !ks.menu && !field && !ctrl && !e.altKey) {
        const order: TimeOfDay[] = ['day', 'evening', 'night'];
        const next = order[(order.indexOf(ks.timeOfDay) + 1) % order.length]!;
        ks.setTimeOfDay(next);
        ks.setNotice(`Tid på dygnet: ${({ day: 'dag', evening: 'kväll', night: 'natt' } as const)[next]}.`);
        return;
      }
      if ((e.key === 'p' || e.key === 'P') && !ks.menu && !ks.depart && !field && !ctrl && !e.altKey) {
        e.preventDefault();
        ks.startTestDrive();
        return;
      }
      const { hist: h, vehicle: v, menu: mn, mission: ms } = ks;
      if (e.key === 'Escape') {
        if (ks.saveName !== null) ks.setSaveName(null);
        else if (mn === 'result') return;
        else if (mn === 'weigh') {
          ks.setMenu(null as TMenu);
          ks.setDepart(null);
          ks.clearFreeWeighing();
        } else if (mn) ks.setMenu(null as TMenu);
        else if (h.selectedId) ks.dispatch({ type: 'select', id: null });
        else ks.setMenu('start' as TMenu);
        return;
      }
      if (mn || field || ks.depart) return;
      if (ctrl && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        ks.dispatch({ type: e.shiftKey ? 'redo' : 'undo' });
        return;
      }
      if (ctrl && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        ks.dispatch({ type: 'redo' });
        return;
      }
      if (ctrl || e.altKey) return;
      const it = ks.activeItemsRaw.find((i) => i.id === h.selectedId);
      if (e.key.startsWith('Arrow') && it?.loaded) {
        e.preventDefault();
        const st = e.shiftKey ? 0.1 : 0.01;
        const d = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, st], ArrowDown: [0, -st] }[e.key] as
          | [number, number]
          | undefined;
        if (!d) return;
        const p = nudge(it, d[0], d[1], ks.activeItemsRaw, v, ks.activePlaceOpts);
        if (p) ks.update(it.id, p, false);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && it?.loaded) {
        e.preventDefault();
        ks.unloadItem(it.id);
      } else if (e.key.toLowerCase() === 'r' && it) {
        ks.rotateItem(it.id);
      } else if (e.key.toLowerCase() === 'b' && it && !it.loaded) {
        ks.bestFor(it);
      } else if (e.key.toLowerCase() === 'f' && it && !it.loaded) {
        ks.frontFor(it);
      } else if (e.key === 'Tab') {
        const dock = ks.activeItemsRaw.filter((i) => !i.loaded);
        if (!dock.length) return;
        e.preventDefault();
        const k = dock.findIndex((i) => i.id === h.selectedId);
        ks.dispatch({ type: 'select', id: dock[(k + (e.shiftKey ? dock.length - 1 : 1)) % dock.length]!.id });
      } else if (e.key === 'Enter' && ms) {
        e.preventDefault();
        ks.finishMission();
      } else if (e.key.toLowerCase() === 'd') {
        ks.setSideOpen((o) => !o);
      } else if (e.key.toLowerCase() === 'l') {
        ks.setShowSecuring((val) => !val);
      } else if (e.key.toLowerCase() === 'k' && !ks.depart) {
        ks.curveTestRun();
      } else if (e.key.toLowerCase() === 'v') {
        const order: RoadSurface[] = ['dry', 'wet', 'snow', 'ice'];
        if (ms?.road) {
          ks.setNotice(`Väglaget är bestämt i uppdraget: ${ROAD[ms.road].label.toLowerCase()}.`);
          return;
        }
        const next = order[(order.indexOf(ks.road) + 1) % order.length]!;
        ks.setRoad(next);
        ks.setNotice(`Väglag: ${ROAD[next].label} (μ ≈ ${ROAD[next].mu.toLocaleString('sv-SE')}, uppskattat).`);
      } else if (e.key === 'F1' || e.key.toLowerCase() === 'h') {
        e.preventDefault();
        ks.setMenu('info' as TMenu);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
