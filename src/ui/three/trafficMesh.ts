/**
 * Instansierad 3D-rendering av deterministisk IDM AI-trafik (personbilar, skåpbilar & mötande lastbilar).
 *
 * Prestanda: 4 fasta InstancedMesh-pooler (kaross, hytt/rutor, bromsljus, strålkastare) = 4 draw calls
 * oavsett om 0, 8 eller 14 fordon rullar på rutten.
 */
import * as THREE from 'three';
import type { TrafficState } from '../../physics/traffic';
import type { Cache } from './models';

export interface TrafficMeshRig {
  group: THREE.Group;
  update: (state: TrafficState, isDark: boolean) => void;
}

export function buildTrafficMeshes(cache: Cache, maxCount = 24): TrafficMeshRig {
  const group = new THREE.Group();

  const bodyGeo = cache.box(1, 1, 1);
  const bodyMat = cache.m('aiTrafficBody', () => new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.42, metalness: 0.28 }));
  const glassMat = cache.std(0x1b2430, { roughness: 0.18, metalness: 0.55 });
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

  bodies.castShadow = true;
  bodies.receiveShadow = true;
  bodies.frustumCulled = false;
  cabins.frustumCulled = false;
  brakes.frustumCulled = false;
  heads.frustumCulled = false;

  bodies.count = 0;
  cabins.count = 0;
  brakes.count = 0;
  heads.count = 0;

  group.add(bodies, cabins, brakes, heads);
  group.traverse((o) => (o.raycast = () => undefined));

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  const update = (state: TrafficState, isDark: boolean) => {
    const n = Math.min(maxCount, state.vehicles.length);
    bodies.count = n;
    cabins.count = n;
    brakes.count = n;
    heads.count = n;
    headMat.emissiveIntensity = isDark ? 2.8 : 1.1;

    for (let i = 0; i < n; i++) {
      const v = state.vehicles[i]!;
      const bodyH = v.kind === 'car' ? v.height_m * 0.52 : v.height_m * 0.84;
      const wheelClearance = v.kind === 'truck' ? 0.45 : 0.24;

      // 1. Huvudkaross (framåt i lokala koordinater = −X, precis som spelarens lastbil)
      dummy.position.set(v.x, v.y + wheelClearance + bodyH / 2, v.z);
      dummy.rotation.set(0, v.heading, 0);
      dummy.scale.set(v.length_m, bodyH, v.width_m);
      dummy.updateMatrix();
      bodies.setMatrixAt(i, dummy.matrix);
      color.setHex(v.colorHex);
      bodies.setColorAt(i, color);

      // 2. Övre kupé / vindruta
      const cabLen = v.kind === 'car' ? v.length_m * 0.48 : v.kind === 'van' ? v.length_m * 0.26 : v.length_m * 0.22;
      const cabH = v.kind === 'car' ? v.height_m * 0.44 : v.height_m * 0.34;
      const cabShift = v.kind === 'car' ? 0.15 : -(v.length_m * 0.34);
      const fx = -Math.cos(v.heading);
      const fz = Math.sin(v.heading);
      dummy.position.set(
        v.x - fx * cabShift,
        v.y + wheelClearance + (v.kind === 'car' ? bodyH + cabH / 2 - 0.05 : bodyH * 0.65),
        v.z - fz * cabShift,
      );
      dummy.rotation.set(0, v.heading, 0);
      dummy.scale.set(cabLen, cabH, v.width_m * 0.88);
      dummy.updateMatrix();
      cabins.setMatrixAt(i, dummy.matrix);

      // 3. Bakre bromsljus (skalas upp tydligt när fordonet bromsar)
      const rearDist = v.length_m * 0.5 + 0.02;
      dummy.position.set(v.x - fx * rearDist, v.y + wheelClearance + bodyH * 0.45, v.z - fz * rearDist);
      dummy.rotation.set(0, v.heading, 0);
      dummy.scale.set(0.06, v.brakeLights ? 0.22 : 0.09, v.width_m * 0.82);
      dummy.updateMatrix();
      brakes.setMatrixAt(i, dummy.matrix);

      // 4. Främre strålkastare
      const frontDist = v.length_m * 0.5 + 0.02;
      dummy.position.set(v.x + fx * frontDist, v.y + wheelClearance + 0.36, v.z + fz * frontDist);
      dummy.rotation.set(0, v.heading, 0);
      dummy.scale.set(0.06, 0.18, v.width_m * 0.78);
      dummy.updateMatrix();
      heads.setMatrixAt(i, dummy.matrix);
    }

    bodies.instanceMatrix.needsUpdate = true;
    if (bodies.instanceColor) bodies.instanceColor.needsUpdate = true;
    cabins.instanceMatrix.needsUpdate = true;
    brakes.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;
  };

  return { group, update };
}
