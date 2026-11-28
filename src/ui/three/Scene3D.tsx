/**
 * 3D-läge (three.js). Samma data och samma fysik som 2D-vyerna: kollin dras på en plan i flakhöjd,
 * förhandsvisas via onPreview (HUD räknar om live) och bekräftas via onCommit/onUnload.
 *
 * Koordinater: three X = fordonets x (bakåt, m), three Y = höjd (m), three Z = v − B/2
 * (positiv mot höger sida, där lastkajen står).
 */
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { Analysis } from '../../analysis';
import { canPlace, clampToSpace, snapCm } from '../../cargo/collision';
import { cargoSpaceOf, DEFAULT_FLOOR_HEIGHT_M } from '../../cargo/scenario';
import { footprint, type CargoItem } from '../../cargo/types';
import type { VehicleProfile } from '../../vehicles/types';
import { statusColor } from '../components/format';
import { hudItems, t1, t2 } from '../components/limits';

export interface Scene3DProps {
  vehicle: VehicleProfile;
  items: CargoItem[];
  selectedId: string | null;
  analysis: Analysis;
  onSelect: (id: string | null) => void;
  onPreview: (id: string, u: number, v: number) => void;
  onCommit: (id: string, u: number, v: number) => void;
  onUnload: (id: string) => void;
  onCancel: () => void;
  onRotate: (id: string) => void;
}

type View = 'snett' | 'sida' | 'bak' | 'ovan';

const COL = {
  pallet: 0xc08a4a,
  colli: 0x8a78b0,
  sel: 0xf0b45a,
  bad: 0xf85149,
  good: 0x3fb950,
  cab: 0x2a3a4e,
  frame: 0x26323f,
  tyre: 0x0b0f14,
  rim: 0x56677a,
  ground: 0x0e141b,
  dock: 0x141d27,
};
const SAG_AT_LIMIT = 0.06; // m, illustrativt
const SNAP = 0.12;
const DOUBLE_TAP_MS = 320;

interface DragState {
  id: string;
  fromDock: boolean;
  /** Greppunktens förskjutning från kollits mitt (m, i planet) */
  ox: number;
  oz: number;
  moved: boolean;
  overFloor: boolean;
  overDock: boolean;
  valid: boolean;
  u: number | null;
  v: number | null;
  gx: number;
  gz: number;
}

function labelTexture(lines: { text: string; color: string; size: number; weight?: number }[], border: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const g = c.getContext('2d')!;
  g.fillStyle = 'rgba(11,15,20,0.92)';
  g.strokeStyle = border;
  g.lineWidth = 12;
  const r = 40;
  g.beginPath();
  g.moveTo(r, 6);
  g.arcTo(506, 6, 506, 250, r);
  g.arcTo(506, 250, 6, 250, r);
  g.arcTo(6, 250, 6, 6, r);
  g.arcTo(6, 6, 506, 6, r);
  g.closePath();
  g.fill();
  g.stroke();
  g.textAlign = 'center';
  // Centrera textblocket vertikalt; varje rad ritas på sin baslinje (ingen överlappning)
  const total = lines.reduce((a, l) => a + l.size, 0) + 12 * (lines.length - 1);
  let y = (256 - total) / 2;
  for (const l of lines) {
    y += l.size * 0.86;
    g.font = `${l.weight ?? 600} ${l.size}px system-ui, -apple-system, 'Segoe UI', sans-serif`;
    g.fillStyle = l.color;
    g.fillText(l.text, 256, y);
    y += l.size * 0.14 + 12;
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function textSprite(text: string, color = '#c9d4df'): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const g = c.getContext('2d')!;
  g.font = `700 64px system-ui, -apple-system, 'Segoe UI', sans-serif`;
  g.textAlign = 'center';
  g.fillStyle = color;
  g.fillText(text, 256, 86);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthTest: false, transparent: true }));
  s.scale.set(1.6, 0.4, 1);
  return s;
}

export default function Scene3D(props: Scene3DProps) {
  const { vehicle, items, selectedId, analysis } = props;
  const mountRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>('snett');
  const [webglError, setWebglError] = useState<string | null>(null);

  // three-objekt som lever så länge komponenten är monterad
  const three = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    body: THREE.Group;
    cargo: THREE.Group;
    dock: THREE.Group;
    wheels: THREE.Group;
    labels: THREE.Group;
    ghost: THREE.Mesh;
    render: () => void;
  } | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;
  const dragRef = useRef<DragState | null>(null);
  const lastTap = useRef<{ id: string; t: number } | null>(null);

  const cs = vehicle.cargoSpace;
  const W = cs.width_mm / 1000;
  const L = cs.length_mm / 1000;
  const front = cs.front_mm / 1000;
  const floorY = cs.floorHeight_mm === null ? DEFAULT_FLOOR_HEIGHT_M : cs.floorHeight_mm / 1000;
  const rearEnd = Math.max(front + L, ((vehicle.axles.at(-1)?.position_mm ?? 0) + (vehicle.rearOverhang_mm ?? 0)) / 1000);
  const dockZ0 = W / 2 + 1.2;

  // Dockans layout (olastade kollin på marken, i rader på höger sida)
  const dockLayout = (list: CargoItem[]) => {
    const out: { item: CargoItem; cx: number; cz: number; lu: number; lv: number }[] = [];
    let x = front;
    let z = dockZ0 + 0.1;
    let rowD = 0;
    for (const it of list) {
      const f = footprint({ ...it, u: 0, v: 0 });
      const lu = f.u1 - f.u0;
      const lv = f.v1 - f.v0;
      if (x + lu > front + L + 0.01 && x > front) {
        x = front;
        z += rowD + 0.25;
        rowD = 0;
      }
      out.push({ item: it, cx: x + lu / 2, cz: z + lv / 2, lu, lv });
      x += lu + 0.2;
      rowD = Math.max(rowD, lv);
    }
    return out;
  };

  // ---------- Init (en gång per fordon) ----------
  useEffect(() => {
    const mount = mountRef.current!;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch (e) {
      setWebglError('3D kräver WebGL, som inte är tillgängligt i den här webbläsaren.');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.setClearColor(0x0b0f14);
    mount.appendChild(renderer.domElement);
    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.style.display = 'block';

    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(0x0b0f14, 25, 60);
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 200);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = false;
    controls.maxPolarAngle = Math.PI / 2 - 0.03;
    controls.minDistance = 4;
    controls.maxDistance = 40;
    const cx = (rearEnd - 1.45) / 2;
    controls.target.set(cx, 1.2, 0.6);

    // Ljus
    scene.add(new THREE.HemisphereLight(0xbfd4ff, 0x1a1f26, 0.9));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(cx - 6, 14, 9);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14 });
    scene.add(sun);

    // Mark + rutnät + kaj
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: COL.ground, roughness: 1 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
    const grid = new THREE.GridHelper(40, 40, 0x1f2a36, 0x16202a);
    grid.position.set(cx, 0.002, 0);
    scene.add(grid);
    const dockPad = new THREE.Mesh(
      new THREE.BoxGeometry(L + 0.6, 0.06, 4.2),
      new THREE.MeshStandardMaterial({ color: COL.dock, roughness: 0.9 }),
    );
    dockPad.position.set(front + L / 2, 0.03, dockZ0 + 2.0);
    dockPad.receiveShadow = true;
    scene.add(dockPad);
    const dockLabel = textSprite('LASTKAJ', '#8b98a8');
    dockLabel.position.set(front - 0.2, 0.5, dockZ0 + 0.3);
    scene.add(dockLabel);

    // Kaross (sviktar)
    const body = new THREE.Group();
    scene.add(body);
    const cabLen = front - 0.17 + 1.45;
    const cab = new THREE.Mesh(new THREE.BoxGeometry(cabLen, 3.0, 2.5), new THREE.MeshStandardMaterial({ color: COL.cab, roughness: 0.5, metalness: 0.2 }));
    cab.position.set(-1.45 + cabLen / 2, 0.65 + 1.5, 0);
    cab.castShadow = true;
    body.add(cab);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1.0, 2.2), new THREE.MeshStandardMaterial({ color: 0x3a6ea5, roughness: 0.1, metalness: 0.5 }));
    glass.position.set(-1.47, 2.85, 0);
    body.add(glass);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(rearEnd + 1.2, 0.28, 1.0), new THREE.MeshStandardMaterial({ color: COL.frame }));
    frame.position.set((rearEnd - 1.2) / 2, floorY - 0.2, 0);
    frame.castShadow = true;
    body.add(frame);
    const floor = new THREE.Mesh(new THREE.BoxGeometry(L, 0.05, W), new THREE.MeshStandardMaterial({ color: 0x3d4f63, roughness: 0.8 }));
    floor.position.set(front + L / 2, floorY - 0.025, 0);
    floor.receiveShadow = true;
    body.add(floor);
    // Skåp: genomskinliga väggar + kantlinjer (insyn)
    const boxH = 2.6;
    const shell = new THREE.Mesh(
      new THREE.BoxGeometry(L + 0.1, boxH, W + 0.1),
      new THREE.MeshStandardMaterial({ color: 0x8fb3d9, transparent: true, opacity: 0.08, depthWrite: false, side: THREE.DoubleSide }),
    );
    shell.position.set(front + L / 2, floorY + boxH / 2, 0);
    body.add(shell);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(shell.geometry), new THREE.LineBasicMaterial({ color: 0x3d7fd6 }));
    edges.position.copy(shell.position);
    body.add(edges);

    const cargo = new THREE.Group();
    body.add(cargo);
    const dock = new THREE.Group();
    scene.add(dock);
    const wheels = new THREE.Group();
    scene.add(wheels);
    const labels = new THREE.Group();
    scene.add(labels);

    const ghost = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: COL.sel, transparent: true, opacity: 0.6 }));
    ghost.visible = false;
    scene.add(ghost);

    const render = () => renderer.render(scene, camera);
    controls.addEventListener('change', render);

    const resize = () => {
      const w = mount.clientWidth;
      const h = Math.max(320, Math.min(640, Math.round(w * 0.62)));
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = `${h}px`;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      render();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(mount);

    three.current = { renderer, scene, camera, controls, body, cargo, dock, wheels, labels, ghost, render };
    setCamera('snett');
    resize();

    // ---------- Pekare: välj, lyft och placera ----------
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(floorY + 0.4));
    const pointer = (e: PointerEvent) => {
      const r = renderer.domElement.getBoundingClientRect();
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
    };
    const hitPlane = () => {
      const p = new THREE.Vector3();
      return raycaster.ray.intersectPlane(plane, p) ? p : null;
    };

    const onDown = (e: PointerEvent) => {
      pointer(e);
      const hits = raycaster.intersectObjects([...cargo.children, ...dock.children], false);
      const hit = hits.find((h) => h.object.userData.itemId);
      const P = propsRef.current;
      if (!hit) {
        lastTap.current = null;
        return;
      }
      const id = hit.object.userData.itemId as string;
      const fromDock = !!hit.object.userData.dock;
      const it = P.items.find((i) => i.id === id);
      if (!it) return;
      P.onSelect(id);
      const now = performance.now();
      if (!fromDock && lastTap.current?.id === id && now - lastTap.current.t < DOUBLE_TAP_MS) {
        lastTap.current = null;
        if (!it.fixed) P.onRotate(id);
        return;
      }
      lastTap.current = { id, t: now };
      if (it.fixed) return;
      const p = hitPlane();
      if (!p) return;
      controls.enabled = false;
      renderer.domElement.setPointerCapture(e.pointerId);
      const obj = hit.object;
      dragRef.current = {
        id,
        fromDock,
        ox: p.x - obj.position.x,
        oz: p.z - obj.position.z,
        moved: false,
        overFloor: !fromDock,
        overDock: fromDock,
        valid: true,
        u: null,
        v: null,
        gx: obj.position.x,
        gz: obj.position.z,
      };
    };

    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      pointer(e);
      const p = hitPlane();
      if (!p) return;
      const P = propsRef.current;
      const it = P.items.find((i) => i.id === d.id);
      if (!it) return;
      lastTap.current = null;
      const f = footprint({ ...it, u: 0, v: 0 });
      const lu = f.u1 - f.u0;
      const lv = f.v1 - f.v0;
      const gx = p.x - d.ox;
      const gz = p.z - d.oz;
      const overDock = gz > W / 2 + 0.6;
      const overFloor = !overDock && gx > front - 0.6 && gx < front + L + 0.6 && Math.abs(gz) < W / 2 + 0.6;
      let u: number | null = null;
      let v: number | null = null;
      let valid = false;
      const space = cargoSpaceOf(P.vehicle);
      if (overFloor) {
        // mitt → hörn (u0, v0); z = v − B/2
        ({ u, v } = clampToSpace(it, snapCm(gx - front - lu / 2), snapCm(gz + W / 2 - lv / 2), space));
        // Magnet mot väggar och grannar
        const us = [0, space.length - lu];
        const vs = [0, space.width - lv];
        for (const o of P.items) {
          if (o.id === it.id || !o.loaded) continue;
          const g = footprint(o);
          us.push(g.u1, g.u0 - lu);
          vs.push(g.v1, g.v0 - lv);
        }
        const near = (val: number, c: number[]) => c.reduce((b, x) => (Math.abs(x - val) < Math.abs(b - val) && Math.abs(x - val) < SNAP ? x : b), val);
        u = snapCm(near(u, us));
        v = snapCm(near(v, vs));
        valid = canPlace({ ...it, loaded: true }, u, v, P.items, space);
        P.onPreview(it.id, u, v);
      } else P.onCancel();
      dragRef.current = { ...d, moved: true, overDock, overFloor, valid, u, v, gx, gz };
      // Spöke (lyft kolli) när det inte står på flaket
      const t = three.current!;
      t.ghost.visible = !overFloor;
      if (!overFloor) {
        t.ghost.scale.set(lu, it.height, lv);
        t.ghost.position.set(gx, floorY + 0.4 + it.height / 2, gz);
        (t.ghost.material as THREE.MeshStandardMaterial).color.setHex(overDock && !d.fromDock ? COL.good : COL.sel);
      }
      t.render();
    };

    const onUp = () => {
      const d = dragRef.current;
      dragRef.current = null;
      controls.enabled = true;
      const t = three.current!;
      t.ghost.visible = false;
      const P = propsRef.current;
      if (!d) return;
      if (d.moved) {
        if (d.overDock) {
          if (!d.fromDock) P.onUnload(d.id);
          P.onCancel();
        } else if (d.overFloor && d.valid && d.u !== null && d.v !== null) P.onCommit(d.id, d.u, d.v);
        else P.onCancel();
      } else P.onCancel();
      t.render();
    };

    const el = renderer.domElement;
    el.addEventListener('pointerdown', onDown);
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
    el.addEventListener('pointercancel', onUp);

    return () => {
      ro.disconnect();
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onUp);
      controls.dispose();
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose?.();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose?.();
      });
      renderer.dispose();
      mount.removeChild(renderer.domElement);
      three.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicle.id, W, L, front, floorY, rearEnd]);

  const setCamera = (v: View) => {
    setView(v);
    const t = three.current;
    if (!t) return;
    const cx = (rearEnd - 1.45) / 2;
    const pos: Record<View, [number, number, number]> = {
      snett: [cx + 9, 7, 12],
      sida: [cx, 3, 16],
      bak: [rearEnd + 14, 4.5, 3],
      ovan: [cx, 18, 2.4],
    };
    t.camera.position.set(...pos[v]);
    t.controls.target.set(cx, 1.2, v === 'ovan' ? 1.6 : 0.6);
    t.controls.update();
    t.render();
  };

  // ---------- Synka kollin, hjul, sviktning och skyltar med data ----------
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const dispose = (g: THREE.Group) => {
      for (const c of [...g.children]) {
        g.remove(c);
        const m = c as THREE.Mesh;
        m.geometry?.dispose?.();
        const mat = m.material as THREE.Material | undefined;
        (mat as THREE.SpriteMaterial | undefined)?.map?.dispose?.();
        mat?.dispose?.();
      }
    };
    dispose(t.cargo);
    dispose(t.dock);
    dispose(t.wheels);
    dispose(t.labels);

    const bad = new Set(analysis.placement.flatMap((p) => [p.itemId, p.otherId ?? '']));
    const drag = dragRef.current;
    const mat = (it: CargoItem, extra?: number) =>
      new THREE.MeshStandardMaterial({
        color: extra ?? (it.id === selectedId ? COL.sel : it.kind === 'colli' || it.kind === 'custom' ? COL.colli : COL.pallet),
        roughness: 0.85,
      });
    const edgesFor = (mesh: THREE.Mesh, color: number) => {
      const e = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), new THREE.LineBasicMaterial({ color }));
      e.raycast = () => undefined;
      mesh.add(e);
    };

    // Kollin på flaket (i karossens koordinater → sviktar med)
    for (const it of items.filter((i) => i.loaded)) {
      const f = footprint(it);
      const lu = f.u1 - f.u0;
      const lv = f.v1 - f.v0;
      const isDrag = drag?.id === it.id && drag.moved;
      const color = bad.has(it.id) || (isDrag && !drag!.valid) ? COL.bad : isDrag && drag!.valid ? COL.good : undefined;
      const m = new THREE.Mesh(new THREE.BoxGeometry(lu - 0.02, it.height, lv - 0.02), mat(it, color));
      m.position.set(front + (f.u0 + f.u1) / 2, floorY + it.w + it.height / 2 + (isDrag ? 0.05 : 0), (f.v0 + f.v1) / 2 - W / 2);
      m.castShadow = true;
      m.receiveShadow = true;
      m.userData.itemId = it.id;
      edgesFor(m, it.id === selectedId ? 0xffffff : 0x5a3f1f);
      t.cargo.add(m);
    }
    // Kollin på kajen
    for (const d of dockLayout(items.filter((i) => !i.loaded))) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(d.lu - 0.02, d.item.height, d.lv - 0.02), mat(d.item));
      m.position.set(d.cx, 0.06 + d.item.height / 2, d.cz);
      m.castShadow = true;
      m.userData.itemId = d.item.id;
      m.userData.dock = true;
      edgesFor(m, d.item.id === selectedId ? 0xffffff : 0x5a3f1f);
      t.dock.add(m);
    }

    // Hjul, sviktning och axeltrycksskyltar
    const hud = hudItems(analysis);
    const R = 0.52;
    vehicle.axles.forEach((a, idx) => {
      const res = analysis.axles.find((x) => x.id === a.id);
      const lifted = !!res?.lifted;
      const x = a.position_mm / 1000;
      const tw = (a.trackWidth_mm ?? 2000) / 1000;
      const twin = a.twinTyres === true;
      for (const s of [-1, 1]) {
        const tyre = new THREE.Mesh(new THREE.CylinderGeometry(R, R, twin ? 0.6 : 0.38, 28), new THREE.MeshStandardMaterial({ color: COL.tyre, roughness: 0.95 }));
        tyre.rotation.x = Math.PI / 2;
        tyre.position.set(x, R + (lifted ? 0.24 : 0), (s * tw) / 2);
        tyre.castShadow = true;
        const rim = new THREE.Mesh(new THREE.CylinderGeometry(R * 0.5, R * 0.5, (twin ? 0.6 : 0.38) + 0.01, 20), new THREE.MeshStandardMaterial({ color: COL.rim, metalness: 0.6, roughness: 0.4 }));
        rim.rotation.x = Math.PI / 2;
        rim.position.copy(tyre.position);
        t.wheels.add(tyre, rim);
      }
      const item = hud.find((h) => h.key === a.id);
      const color = item && !lifted ? statusColor(item.gov.status) : '#6f7d8e';
      const tex = labelTexture(
        lifted
          ? [
              { text: a.id, color: '#8b98a8', size: 46 },
              { text: 'LYFT', color, size: 84, weight: 800 },
            ]
          : [
              { text: a.id, color: '#8b98a8', size: 46 },
              { text: item?.value != null ? `${t2(item.value)} t` : '–', color, size: 84, weight: 800 },
              { text: item?.gov.limit ? `av ${t1(item.gov.limit)} t${item.gov.technical ? ' tekn.' : ''}` : '', color: '#8b98a8', size: 40, weight: 500 },
            ],
        color,
      );
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
      // Närliggande axlar (boggi) får skyltar på olika höjd så att de inte överlappar
      const lift = idx % 2 === 0 ? 0 : 0.85;
      sprite.scale.set(1.3, 0.65, 1);
      sprite.position.set(x, floorY + 3.35 + lift, 0);
      sprite.renderOrder = 10;
      t.labels.add(sprite);
      const stalkH = 0.5 + lift;
      const stalk = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, stalkH, 8), new THREE.MeshBasicMaterial({ color }));
      stalk.position.set(x, floorY + 2.6 + stalkH / 2, 0);
      t.labels.add(stalk);
    });

    // Illustrativ sviktning: fram efter A1, bak efter boggin
    const frontItem = hud.find((h) => h.key === vehicle.axles[0]!.id);
    const rearItem = hud.find((h) => h.key.startsWith('legal.group.')) ?? hud.find((h) => h.key === vehicle.axles[1]?.id);
    const util = (h: typeof frontItem) => (h && h.value !== null && h.gov.limit ? Math.min(1.25, h.value / h.gov.limit) : 0);
    const sagF = util(frontItem) * SAG_AT_LIMIT;
    const sagR = util(rearItem) * SAG_AT_LIMIT;
    const xRear = (vehicle.axles.at(-1)!.position_mm || 1) / 1000;
    t.body.position.y = -sagF;
    t.body.rotation.z = -Math.atan((sagR - sagF) / xRear);
    t.render();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, selectedId, analysis, vehicle]);

  if (webglError) return <div className="notice err">{webglError}</div>;
  return (
    <div className="scene3d">
      <div ref={mountRef} className="scene3d-canvas" />
      <div className="scene3d-cams" role="group" aria-label="Kameravinkel">
        {(
          [
            ['snett', 'Snett'],
            ['sida', 'Sida'],
            ['bak', 'Bakifrån'],
            ['ovan', 'Ovanifrån'],
          ] as [View, string][]
        ).map(([v, label]) => (
          <button key={v} className={`btn ${view === v ? 'sel' : ''}`} onClick={() => setCamera(v)}>
            {label}
          </button>
        ))}
      </div>
      <div className="small muted scene3d-help">
        Dra med ett finger för att rotera, nyp för att zooma. Dra en pall för att lyfta den – släpp på flaket eller på kajen. Dubbeltryck roterar.
      </div>
    </div>
  );
}
