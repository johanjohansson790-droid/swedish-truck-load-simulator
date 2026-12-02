/**
 * Instansierad 3D-rendering av deterministisk IDM AI-trafik (personbilar, skåpbilar & mötande lastbilar).
 *
 * Prestanda: 5 fasta InstancedMesh-pooler (kaross/skåp, hytt/rutor, bromsljus, strålkastare, 4 hjul/fordon)
 * = 5 draw calls oavsett om 0, 8 eller 14 fordon rullar på rutten, med full 3D-backlutning (pitchRad).
 */
import * as THREE from 'three';
import type { TrafficState } from '../../physics/traffic';
import type { Cache } from './models';

export interface TrafficMeshRig {
  group: THREE.Group;
  update: (state: TrafficState, isDark: boolean) => void;
  dispose: () => void;
}

export function buildTrafficMeshes(cache: Cache, maxCount = 24): TrafficMeshRig {
  const group = new THREE.Group();

  const bodyGeo = cache.box(1, 1, 1);
  const wheelGeo = cache.cyl(0.36, 0.24, 12).clone().rotateX(Math.PI / 2);
  const bodyMat = cache.m('aiTrafficBody', () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.28 }));
  const glassMat = cache.std(0x1b2430, { roughness: 0.18, metalness: 0.55 });
  const wheelMat = cache.std(0x181b1f, { roughness: 0.88, metalness: 0.08 });
  const brakeMat = cache.m(
    'aiTrafficBrake',
    () => new THREE.MeshStandardMaterial({ color: 0xd91818, emissive: 0xff2218, emissiveIntensity: 2.2, roughness: 0.25, toneMapped: false }),
  );
  const headMat = cache.m(
    'aiTrafficHead',
    () => new THREE.MeshStandardMaterial({ color: 0xfff8e0, emissive: 0xfff2cc, emissiveIntensity: 1.8, roughness: 0.2, toneMapped: false }),
  );

  const bodies = new THREE.InstancedMesh(bodyGeo, bodyMat, maxCount);
  const cabins = new THREE.InstancedMesh(bodyGeo, glassMat, maxCount);
  const brakes = new THREE.InstancedMesh(bodyGeo, brakeMat, maxCount);
  const heads = new THREE.InstancedMesh(bodyGeo, headMat, maxCount);
  const wheels = new THREE.InstancedMesh(wheelGeo, wheelMat, maxCount * 4);

  bodies.castShadow = true;
  bodies.receiveShadow = true;
  bodies.frustumCulled = false;
  cabins.frustumCulled = false;
  brakes.frustumCulled = false;
  heads.frustumCulled = false;
  wheels.frustumCulled = false;

  bodies.count = 0;
  cabins.count = 0;
  brakes.count = 0;
  heads.count = 0;
  wheels.count = 0;

  group.add(bodies, cabins, brakes, heads, wheels);
  group.traverse((o) => (o.raycast = () => undefined));

  const dummy = new THREE.Object3D();
  dummy.rotation.order = 'YXZ';
  const color = new THREE.Color();

  const update = (state: TrafficState, isDark: boolean) => {
    const n = Math.min(maxCount, state.vehicles.length);
    bodies.count = n;
    cabins.count = n;
    brakes.count = n;
    heads.count = n;
    wheels.count = n * 4;
    headMat.emissiveIntensity = isDark ? 2.8 : 1.1;

    for (let i = 0; i < n; i++) {
      const v = state.vehicles[i]!;
      const bodyH = v.kind === 'car' ? v.height_m * 0.52 : v.kind === 'truck' ? v.height_m * 0.78 : v.height_m * 0.84;
      const wheelR = v.kind === 'truck' ? 0.5 : v.kind === 'van' ? 0.36 : 0.31;
      const wheelClearance = v.kind === 'truck' ? 0.72 : 0.24;
      const fx = -Math.cos(v.heading);
      const fz = Math.sin(v.heading);
      const lx = Math.sin(v.heading);
      const lz = Math.cos(v.heading);
      const pitch = v.pitchRad ?? 0;
      const cosP = Math.cos(pitch);
      const sinP = Math.sin(pitch);

      const setLocal = (localFwd: number, localY: number, localLeft = 0) => {
        const along = localFwd * cosP - localY * sinP;
        const up = localFwd * sinP + localY * cosP;
        dummy.position.set(v.x + fx * along + lx * localLeft, v.y + up, v.z + fz * along + lz * localLeft);
        dummy.rotation.set(0, v.heading, -pitch);
      };

      // 1. Huvudkaross / lastbilsskåp (för lastbil: separat skåp bakom hytten)
      const isTruck = v.kind === 'truck';
      const bodyLen = isTruck ? v.length_m * 0.74 : v.length_m;
      const bodyFwd = isTruck ? -v.length_m * 0.13 : 0;
      setLocal(bodyFwd, wheelClearance + bodyH / 2, 0);
      dummy.scale.set(bodyLen, bodyH, v.width_m);
      dummy.updateMatrix();
      bodies.setMatrixAt(i, dummy.matrix);
      color.setHex(isTruck ? 0xe7ebf0 : v.colorHex);
      bodies.setColorAt(i, color);

      // 2. Övre kupé / vindruta — eller separat färgad framhytt för mötande lastbil
      const cabLen = v.kind === 'car' ? v.length_m * 0.48 : v.kind === 'van' ? v.length_m * 0.26 : v.length_m * 0.23;
      const cabH = v.kind === 'car' ? v.height_m * 0.44 : isTruck ? v.height_m * 0.64 : v.height_m * 0.34;
      const cabFwd = v.kind === 'car' ? -0.15 : isTruck ? v.length_m * 0.375 : v.length_m * 0.34;
      const cabY =
        v.kind === 'car'
          ? wheelClearance + bodyH + cabH / 2 - 0.05
          : isTruck
            ? wheelClearance + cabH / 2
            : wheelClearance + bodyH * 0.65;
      setLocal(cabFwd, cabY, 0);
      dummy.scale.set(cabLen, cabH, v.width_m * (isTruck ? 0.94 : 0.88));
      dummy.updateMatrix();
      cabins.setMatrixAt(i, dummy.matrix);

      // 3. Bakre bromsljus (skalas upp tydligt när fordonet bromsar)
      const rearDist = -(v.length_m * 0.5 + 0.02);
      setLocal(rearDist, wheelClearance + bodyH * 0.42, 0);
      dummy.scale.set(0.06, v.brakeLights ? 0.22 : 0.09, v.width_m * 0.82);
      dummy.updateMatrix();
      brakes.setMatrixAt(i, dummy.matrix);

      // 4. Främre strålkastare
      const frontDist = v.length_m * 0.5 + 0.02;
      setLocal(frontDist, wheelClearance + 0.36, 0);
      dummy.scale.set(0.06, 0.18, v.width_m * 0.78);
      dummy.updateMatrix();
      heads.setMatrixAt(i, dummy.matrix);

      // 5. Fyra hjul per AI-fordon (fram/bak, vänster/höger, skalade efter fordonstyp)
      const wbHalf = v.length_m * (isTruck ? 0.33 : 0.31);
      const trackHalf = v.width_m * 0.46;
      const rScale = wheelR / 0.36;
      const wScale = isTruck ? 1.35 : 1.0;
      let wi = i * 4;
      for (const axFwd of [wbHalf, -wbHalf]) {
        for (const side of [-1, 1]) {
          setLocal(axFwd, wheelR, side * trackHalf);
          dummy.scale.set(rScale, rScale, wScale);
          dummy.updateMatrix();
          wheels.setMatrixAt(wi++, dummy.matrix);
        }
      }
    }

    bodies.instanceMatrix.needsUpdate = true;
    if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
    cabins.instanceMatrix.needsUpdate = true;
    brakes.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
    wheels.instanceMatrix.needsUpdate = true;
  };

  const dispose = () => {
    bodies.dispose();
    cabins.dispose();
    brakes.dispose();
    heads.dispose();
    wheels.dispose();
    wheelGeo.dispose();
  };

  return { group, update, dispose };
}
