import type { MutableRefObject } from 'react';
import * as THREE from 'three';
import { capacityProfile, type CapacityResult } from '../../capacity';
import { canPlace, checkPlacement, clampToSpace, snapCm } from '../../cargo/collision';
import { cargoSpaceOf } from '../../cargo/scenario';
import { footprint, type CargoItem } from '../../cargo/types';
import { canReachPlace, canTakeOut, corridor, type AccessSide } from '../../game/access';
import { sfx } from '../sound';
import type { AxleHandleTag, TruckGeometry } from './models';
import { setOutline } from './sceneHelpers';
import {
  COL,
  DOUBLE_TAP_MS,
  SNAP_MOUSE,
  SNAP_TOUCH,
  type AxleDragState,
  type Drag,
  type Scene3DProps,
  type Three,
} from './sceneTypes';

export interface DockPointerContext {
  threeRef: MutableRefObject<Three | null>;
  propsRef: MutableRefObject<Scene3DProps>;
  geoRef: MutableRefObject<TruckGeometry>;
  dragRef: MutableRefObject<Drag | null>;
  axleDragRef: MutableRefObject<AxleDragState | null>;
  axleHoverRef: MutableRefObject<string | null>;
  lastTapRef: MutableRefObject<{ id: string; t: number } | null>;
  tailLiftTargetRef: MutableRefObject<{ deploy: number; drop: number }>;
  localOf: (it: CargoItem, u?: number, v?: number) => THREE.Vector3;
  finishSequence: () => void;
  setTip: (tip: { text: string; bad: boolean } | null) => void;
  setHoverId: (updater: string | null | ((prev: string | null) => string | null)) => void;
  setAxleHoverKey: (key: string | null) => void;
  setTailLiftMode: (mode: 'stowed' | 'level' | 'ground') => void;
}

/**
 * Kopplar pekarlyssnare för lastkajen: 3D-dragning av pallar, kapacitetszoner,
 * åtkomstkorridor, klick på parkerad motpart (Kajport B) och 3D-axellabb-handtag.
 * Returnerar en cleanup-funktion som kopplar bort samtliga lyssnare.
 */
export function attachDockPointerHandlers(ctx: DockPointerContext): () => void {
  const tInit = ctx.threeRef.current;
  if (!tInit) return () => {};
  const { renderer, camera, controls, cache, anim, render, kick } = tInit;
  const el = renderer.domElement;

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  const pointer = (e: PointerEvent) => {
    const r = el.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
  };

  const hitPlane = (yLevel?: number) => {
    const p = new THREE.Vector3();
    const y = yLevel === undefined ? ctx.geoRef.current.floorY + 0.4 : yLevel;
    const pl = new THREE.Plane(new THREE.Vector3(0, 1, 0), -y);
    return raycaster.ray.intersectPlane(pl, p) ? p : null;
  };

  const pickAxleHandle = (): AxleHandleTag | null => {
    const t = ctx.threeRef.current;
    if (!t || !ctx.propsRef.current.axleLabMode || !t.axleHandles.visible || t.axleHandles.children.length === 0) return null;
    const hits = raycaster.intersectObjects(t.axleHandles.children, true);
    for (const h of hits) {
      let o: THREE.Object3D | null = h.object;
      while (o && !o.userData.axleHandle) o = o.parent;
      if (o?.userData.axleHandle) return o.userData.axleHandle as AxleHandleTag;
    }
    return null;
  };

  const pick = (): THREE.Object3D | null => {
    const t = ctx.threeRef.current;
    if (!t) return null;
    const hits = raycaster.intersectObjects([...t.pallets.values()], true);
    for (const h of hits) {
      let o: THREE.Object3D | null = h.object;
      while (o && !o.userData.itemId) o = o.parent;
      if (o) return o;
    }
    return null;
  };

  const space = () => cargoSpaceOf(ctx.propsRef.current.vehicle);

  const showZones = (item: CargoItem, cap: CapacityResult) => {
    const t = ctx.threeRef.current;
    if (!t) return;
    const gNow = ctx.geoRef.current;
    t.zones.clear();
    const step = cap.points.length > 1 ? cap.points[1]!.u - cap.points[0]!.u : 0.1;
    const ok = cache.basic(COL.good, { transparent: true, opacity: 0.3, depthWrite: false });
    const bad = cache.basic(COL.bad, { transparent: true, opacity: 0.24, depthWrite: false });
    const unk = cache.basic(0xa371f7, { transparent: true, opacity: 0.24, depthWrite: false });
    const unknown = !cap.baseAllowed && cap.baseProblems.some((p) => p.includes('kan inte fastställas'));
    for (const pnt of cap.points) {
      const good = cap.baseAllowed && pnt.kg >= item.mass;
      const seg = new THREE.Mesh(cache.plane(step, gNow.W), good ? ok : unknown ? unk : bad);
      seg.rotation.x = -Math.PI / 2;
      seg.position.set(gNow.front + Math.min(gNow.L - step / 2, Math.max(step / 2, pnt.u)), gNow.floorY + 0.006, 0);
      seg.raycast = () => undefined;
      t.zones.add(seg);
    }
  };

  /** Rita korridoren från öppningen till målet och markera hinder. */
  const showPath = (item: CargoItem, u: number, v: number, side: AccessSide | null, blockers: CargoItem[], fits: boolean) => {
    const t = ctx.threeRef.current;
    if (!t) return;
    const gNow = ctx.geoRef.current;
    t.path.clear();
    const sides = ctx.propsRef.current.access;
    if (!sides) return;
    const f = footprint({ ...item, u, v });
    const s = side ?? sides[0] ?? 'rear';
    const c = corridor(f, s, space());
    const ok = fits && blockers.length === 0;
    const mat = cache.basic(ok ? 0x58a6ff : COL.bad, { transparent: true, opacity: 0.9, depthWrite: false });
    const fill = cache.basic(ok ? 0x58a6ff : COL.bad, { transparent: true, opacity: 0.12, depthWrite: false });
    const len = c.u1 - c.u0;
    const wid = c.v1 - c.v0;
    const cxl = gNow.front + (c.u0 + c.u1) / 2;
    const czl = gNow.W / 2 - (c.v0 + c.v1) / 2;
    const floorFill = new THREE.Mesh(cache.plane(len, wid), fill);
    floorFill.rotation.x = -Math.PI / 2;
    floorFill.position.set(cxl, gNow.floorY + 0.012, czl);
    t.path.add(floorFill);
    const lines: [number, number, number, number][] =
      s === 'rear'
        ? [
            [cxl, len, gNow.W / 2 - c.v0, 0.03],
            [cxl, len, gNow.W / 2 - c.v1, 0.03],
          ]
        : [
            [gNow.front + c.u0, 0.03, czl, wid],
            [gNow.front + c.u1, 0.03, czl, wid],
          ];
    for (const [x, lx, z, lz] of lines) {
      const b = new THREE.Mesh(cache.box(lx, 0.02, lz), mat);
      b.position.set(x, gNow.floorY + 0.015, z);
      t.path.add(b);
    }
    for (const o of t.path.children) o.raycast = () => undefined;
    // Hinder markeras
    for (const [id, g] of t.pallets) setOutline(g, blockers.some((b) => b.id === id) ? COL.bad : null);
  };

  const clearDragVisuals = () => {
    const t = ctx.threeRef.current;
    if (t) {
      t.zones.clear();
      t.path.clear();
      t.ghost.clear();
      for (const g of t.pallets.values()) setOutline(g, null);
    }
    ctx.setTip(null);
  };

  const onDown = (e: PointerEvent) => {
    const P = ctx.propsRef.current;
    const tNow = ctx.threeRef.current;
    if (!tNow) return;
    if (P.testDrive || (P.forkliftMode && P.forkliftMode !== 'off')) return;
    if (P.depart) {
      if (anim.seq && !anim.seq.done) ctx.finishSequence();
      return;
    }
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    pointer(e);
    const axTag = pickAxleHandle();
    if (axTag && P.onAxle3dDrag) {
      const hit = hitPlane(axTag.y);
      if (hit) {
        controls.enabled = false;
        el.setPointerCapture(e.pointerId);
        el.style.cursor = 'ew-resize';
        const vNow = P.vehicle;
        let startPosMm = 0;
        if (axTag.kind === 'axle') {
          startPosMm = vNow.axles.find((a) => a.id === axTag.id)?.position_mm ?? 0;
        } else {
          const grp = vNow.groups.find((g) => g.id === axTag.id);
          const members = (grp?.axleIds ?? [])
            .map((id) => vNow.axles.find((a) => a.id === id))
            .filter((a): a is NonNullable<typeof a> => Boolean(a));
          if (members.length) {
            const xs = members.map((m) => m.position_mm);
            startPosMm = Math.round((Math.min(...xs) + Math.max(...xs)) / 2);
          }
        }
        ctx.axleDragRef.current = {
          tag: axTag,
          pointerId: e.pointerId,
          startHitX: hit.x,
          startPosMm,
          firstCommit: true,
        };
        ctx.setTip({ text: `Drar ${axTag.label} längs chassit…`, bad: false });
        sfx.lift();
        return;
      }
    }
    const obj = pick();
    if (!obj) {
      const compRig = tNow.companionRig;
      if (compRig && P.companion && P.onSelectUnit) {
        const compHits = raycaster.intersectObject(compRig, true);
        if (compHits.length > 0) {
          P.onSelectUnit(P.companion.targetUnit);
          return;
        }
      }
      ctx.lastTapRef.current = null;
      return;
    }
    const id = obj.userData.itemId as string;
    const it = P.items.find((i) => i.id === id);
    if (!it) return;
    // Pågående pallyftsanimation för kollit avslutas direkt
    const mv = anim.moves.find((m) => m.id === id);
    if (mv) mv.start = -1e9;
    P.onSelect(id);
    const now = performance.now();
    if (it.loaded && ctx.lastTapRef.current?.id === id && now - ctx.lastTapRef.current.t < DOUBLE_TAP_MS) {
      ctx.lastTapRef.current = null;
      if (!it.fixed) P.onRotate(id);
      return;
    }
    ctx.lastTapRef.current = { id, t: now };
    if (it.fixed) return;
    if (it.loaded && P.access) {
      const r = canTakeOut(it, P.items, space(), P.access);
      if (!r.ok) {
        P.onBlocked?.(`${it.name} kan inte tas ut – ${r.blockedBy.slice(0, 3).map((b) => b.name).join(', ')} står i vägen. Flytta det godset först.`);
        return;
      }
    }
    const p = hitPlane();
    if (!p) return;
    controls.enabled = false;
    ctx.tailLiftTargetRef.current = { deploy: 0, drop: 0 };
    ctx.setTailLiftMode('stowed');
    tNow.truck.rig.position.x = 0;
    tNow.dock.lip.rotation.z = 0;
    el.setPointerCapture(e.pointerId);
    el.style.cursor = 'grabbing';
    // Målmarkeringen följer pekaren (pallen står kvar tills pallyften hämtar den) – ingen greppförskjutning.
    ctx.dragRef.current = {
      id,
      pointerId: e.pointerId,
      fromDock: !it.loaded,
      ox: 0,
      oz: 0,
      moved: false,
      overTruck: it.loaded,
      overDock: !it.loaded,
      fits: true,
      reachable: true,
      blockers: [],
      u: null,
      v: null,
      w: P.doubleDeck?.enabled && P.activeDeckLevel === 2 ? P.doubleDeck.deckHeight_m : 0,
      blockReason: null,
      touch: e.pointerType !== 'mouse',
    };
    setOutline(obj as THREE.Group, COL.path);
    sfx.lift();
    try {
      const others = P.items.map((i) => (i.id === id ? { ...i, loaded: false } : i));
      showZones(
        it,
        capacityProfile(P.vehicle, others, {
          roadClass: P.roadClass,
          lifted: P.lifted,
          extraLoads: P.extraLoads,
          doubleDeck: P.doubleDeck,
          thermoWall: P.thermoWall,
          couplingBounds: P.couplingBounds,
        }),
      );
    } catch {
      tNow.zones.clear();
    }
    render();
  };

  const onMove = (e: PointerEvent) => {
    const P0 = ctx.propsRef.current;
    if (P0.forkliftMode && P0.forkliftMode !== 'off') return;
    const ad = ctx.axleDragRef.current;
    if (ad) {
      if (e.pointerId !== ad.pointerId) return;
      pointer(e);
      const hit = hitPlane(ad.tag.y);
      if (!hit || !P0.onAxle3dDrag) return;
      const dxMm = Math.round(((hit.x - ad.startHitX) * 1000) / 10) * 10;
      const replace = !ad.firstCommit;
      ad.firstCommit = false;
      if (ad.tag.kind === 'axle') {
        const target_mm = ad.startPosMm + dxMm;
        P0.onAxle3dDrag({ kind: 'axle', axleId: ad.tag.id, target_mm }, replace);
        ctx.setTip({
          text: `${ad.tag.id}: ${target_mm.toLocaleString('sv-SE')} mm (${dxMm >= 0 ? '+' : '−'}${Math.abs(dxMm)} mm)`,
          bad: false,
        });
      } else {
        P0.onAxle3dDrag({ kind: 'group', groupId: ad.tag.id, targetCenter_mm: ad.startPosMm + dxMm }, replace);
        ctx.setTip({
          text: `${ad.tag.label}: centrum ${(ad.startPosMm + dxMm).toLocaleString('sv-SE')} mm (${dxMm >= 0 ? '+' : '−'}${Math.abs(dxMm)} mm)`,
          bad: false,
        });
      }
      return;
    }
    const d = ctx.dragRef.current;
    if (d && e.pointerId !== d.pointerId) return;
    pointer(e);
    if (!d) {
      if (e.pointerType === 'mouse' && !ctx.propsRef.current.depart && !ctx.propsRef.current.testDrive) {
        const axTag = pickAxleHandle();
        if (axTag) {
          const k = `${axTag.kind}:${axTag.id}`;
          el.style.cursor = 'ew-resize';
          if (ctx.axleHoverRef.current !== k) {
            ctx.axleHoverRef.current = k;
            ctx.setAxleHoverKey(k);
            ctx.setTip({ text: `Dra längs ramen: ${axTag.label}`, bad: false });
          }
          ctx.setHoverId((h) => (h === null ? h : null));
          return;
        }
        if (ctx.axleHoverRef.current !== null) {
          ctx.axleHoverRef.current = null;
          ctx.setAxleHoverKey(null);
          ctx.setTip(null);
        }
        const o = pick();
        const id = (o?.userData.itemId as string | undefined) ?? null;
        el.style.cursor = id ? 'grab' : '';
        ctx.setHoverId((h) => (h === id ? h : id));
      }
      return;
    }
    const p = hitPlane();
    if (!p) return;
    const P = ctx.propsRef.current;
    const it = P.items.find((i) => i.id === d.id);
    if (!it) return;
    ctx.lastTapRef.current = null;
    const f = footprint({ ...it, u: 0, v: 0 });
    const lu = f.u1 - f.u0;
    const lv = f.v1 - f.v0;
    const gx = p.x - d.ox;
    const gz = p.z - d.oz;
    const t = ctx.threeRef.current;
    if (!t) return;
    const gNow = ctx.geoRef.current;
    const overDock = gx > t.dock.x0 + 0.5 && gx < t.dock.area.x1 && gz > t.dock.area.z0 && gz < t.dock.area.z1;
    const overTruck = !overDock && gx > gNow.front - 0.6 && gx < gNow.rearEnd + 0.4 && Math.abs(gz) < gNow.W / 2 + 0.6;
    let u: number | null = null;
    let v: number | null = null;
    const wTarget = P.doubleDeck?.enabled && P.activeDeckLevel === 2 ? P.doubleDeck.deckHeight_m : 0;
    let fits = false;
    let reachable = false;
    let blockReason: string | null = null;
    let blockers: CargoItem[] = [];
    const sp = space();
    t.ghost.clear();
    if (overTruck) {
      // mitt → hörn: u från framstammen, v från vänster vägg (z = B/2 − v)
      ({ u, v } = clampToSpace(it, snapCm(gx - gNow.front - lu / 2), snapCm(gNow.W / 2 - gz - lv / 2), sp));
      const us = [0, sp.length - lu];
      const vs = [0, sp.width - lv];
      for (const o of P.items) {
        if (o.id === it.id || !o.loaded) continue;
        const g = footprint(o);
        us.push(g.u1, g.u0 - lu);
        vs.push(g.v1, g.v0 - lv);
      }
      const snap = d.touch ? SNAP_TOUCH : SNAP_MOUSE;
      const near = (val: number, c: number[]) => c.reduce((b, x) => (Math.abs(x - val) < Math.abs(b - val) && Math.abs(x - val) < snap ? x : b), val);
      u = snapCm(near(u, us));
      v = snapCm(near(v, vs));
      const placeOpts = { doubleDeck: P.doubleDeck, thermoWall: P.thermoWall };
      const cand: CargoItem = { ...it, loaded: true, u, v, w: wTarget };
      fits = canPlace(cand, u, v, P.items, sp, undefined, placeOpts);
      if (!fits) {
        const allTest = P.items.map((o) => (o.id === it.id ? cand : o));
        const probs = checkPlacement(allTest, sp, placeOpts).filter((pr) => pr.itemId === it.id);
        blockReason = probs[0]?.message ?? 'Krockar med en annan pall eller väggen.';
      }
      let side: AccessSide | null = null;
      if (P.access) {
        // Kollin på Plan 2 eller vid öppen viksida får fri åtkomst ovanför golvpallar / genom viksida
        const effAccess: AccessSide[] =
          P.sideWallOpen && P.vehicle.bodyAccess?.left && !P.access.includes('left')
            ? [...P.access, 'left']
            : P.access;
        const sameLevelItems = P.items.filter((o) => Math.abs(o.w - wTarget) < 0.25);
        const r = canReachPlace(cand, u, v, sameLevelItems, sp, effAccess);
        reachable = r.ok;
        side = r.side;
        blockers = r.blockedBy;
      } else reachable = true;
      // Målmarkering
      const okAll = fits && reachable;
      const gm = cache.basic(okAll ? COL.good : COL.bad, { transparent: true, opacity: 0.28, depthWrite: false });
      const box = new THREE.Mesh(cache.box(lu, it.height, lv), gm);
      const lp = ctx.localOf(cand, u, v);
      box.position.set(lp.x, lp.y + it.height / 2, lp.z);
      box.raycast = () => undefined;
      const edges = new THREE.LineSegments(cache.edges(lu, it.height, lv), cache.line(okAll ? COL.good : COL.bad));
      edges.position.copy(box.position);
      edges.raycast = () => undefined;
      t.ghost.add(box, edges);
      showPath(cand, u, v, side, blockers, fits);
      if (okAll) P.onPreview(it.id, u, v, wTarget);
      else P.onCancel();
      ctx.setTip(
        !fits
          ? { text: blockReason ?? 'Krockar med en annan pall eller väggen.', bad: true }
          : !reachable
            ? { text: `Vägen in är blockerad av ${blockers.slice(0, 2).map((b) => b.name).join(', ')}${blockers.length > 2 ? ' m.fl.' : ''} – lasta framifrån och bakåt.`, bad: true }
            : wTarget > 0.1
              ? { text: `Plan 2 (bomplan ${wTarget.toLocaleString('sv-SE', { maximumFractionDigits: 2 })} m): släpp för att placera på övervåningen.`, bad: false }
              : { text: 'Grönt golv: här kan pallens mitt stå utan att någon gräns överskrids. Blå korridor: pallyftens väg in.', bad: false },
      );
    } else {
      t.path.clear();
      for (const g of t.pallets.values()) if (g.userData.itemId !== it.id) setOutline(g, null);
      P.onCancel();
      if (overDock) {
        const s = t.dock.slot(P.items.findIndex((x) => x.id === it.id));
        const gm = cache.basic(COL.good, { transparent: true, opacity: 0.25, depthWrite: false });
        const box = new THREE.Mesh(cache.box(lu, 0.05, lv), gm);
        // Markeringen ligger i kroppens koordinater – räkna om från världen
        const wpos = new THREE.Vector3(s.x, gNow.floorY + 0.03, s.z);
        t.truck.body.worldToLocal(wpos);
        box.position.copy(wpos);
        box.raycast = () => undefined;
        t.ghost.add(box);
        ctx.setTip(d.fromDock ? null : { text: 'Släpp för att ställa tillbaka pallen på kajen.', bad: false });
      } else ctx.setTip(null);
    }
    ctx.dragRef.current = { ...d, moved: true, overDock, overTruck, fits, reachable, blockers: blockers.map((b) => b.name), u, v, w: wTarget, blockReason };
    // Samla ihop snabba musrörelser till högst 1 rendering per skärmuppdatering
    kick();
  };

  const onUp = (e: PointerEvent) => {
    const P = ctx.propsRef.current;
    if (P.forkliftMode && P.forkliftMode !== 'off') {
      ctx.dragRef.current = null;
      ctx.axleDragRef.current = null;
      controls.enabled = false;
      return;
    }
    const ad = ctx.axleDragRef.current;
    if (ad) {
      if (e.pointerId !== ad.pointerId) return;
      ctx.axleDragRef.current = null;
      controls.enabled = !P.testDrive;
      el.style.cursor = '';
      ctx.setTip(null);
      sfx.place();
      render();
      return;
    }
    const d = ctx.dragRef.current;
    if (d && e.pointerId !== d.pointerId) return;
    ctx.dragRef.current = null;
    controls.enabled = !P.testDrive;
    el.style.cursor = '';
    clearDragVisuals();
    if (!d) return;
    const t = ctx.threeRef.current;
    const g = t?.pallets.get(d.id);
    if (g) setOutline(g, null);
    if (d.moved) {
      if (d.overDock) {
        if (!d.fromDock) P.onUnload(d.id);
        P.onCancel();
      } else if (d.overTruck && d.fits && d.reachable && d.u !== null && d.v !== null) P.onCommit(d.id, d.u, d.v, d.w);
      else {
        if (d.overTruck && !d.fits) P.onBlocked?.(d.blockReason ?? 'Pallen får inte plats där – den krockar med en annan pall eller väggen.');
        else if (d.overTruck && !d.reachable) P.onBlocked?.(`Pallyften kommer inte fram – ${d.blockers.slice(0, 2).join(', ')} står i vägen. Lasta framifrån och bakåt.`);
        P.onCancel();
      }
    } else P.onCancel();
    render();
  };

  const onLeave = () => {
    ctx.setHoverId(null);
    ctx.axleHoverRef.current = null;
    ctx.setAxleHoverKey(null);
    if (!ctx.dragRef.current && !ctx.axleDragRef.current) ctx.setTip(null);
  };

  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onUp);
  el.addEventListener('pointerleave', onLeave);

  return () => {
    el.removeEventListener('pointerdown', onDown);
    el.removeEventListener('pointermove', onMove);
    el.removeEventListener('pointerup', onUp);
    el.removeEventListener('pointercancel', onUp);
    el.removeEventListener('pointerleave', onLeave);
  };
}
