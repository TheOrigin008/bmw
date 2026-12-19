// The Blender export is batched by finish and labelled by moving part.
// Keep the rig API synchronous once the module (including the GLB) is loaded.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { group, box, rbox, cylZ } from './util.js';

async function loadBody() {
  const url = new URL('../assets/e36.glb', import.meta.url);
  let bytes;
  if (typeof window === 'undefined') {
    const { readFile } = await import('node:fs/promises');
    bytes = await readFile(url);
  } else {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`E36 GLB: HTTP ${response.status}`);
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  const { scene } = await new GLTFLoader().parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), ''
  );
  // Blender faces -X. glTF already converted Z-up to Y-up.
  scene.rotation.y = Math.PI;
  scene.updateMatrixWorld(true);
  return scene;
}
const source = await loadBody();

export function buildBody(car, m, spec) {
  const { trim, trimGloss, ipDark, ipMid, silver, glassM, lensM } = m;
  const hoodPivot = group(.78, .913, 0, car);
  const hood = group(0, 0, 0, hoodPivot);
  hood.rotation.z = -.107;
  const doors = {};
  const wheels = [];
  const parents = { hood };
  for (const id of ['FL', 'FR']) {
    const side = id === 'FL' ? -1 : 1;
    const d = group(.726, 0, side * .843, car);
    d.userData = {side, front: true, cur: 0, tgt: 0};
    parents['door' + id] = doors[id] = d;
    // Close the inside of the thin sheet metal, including the sill and latch edge.
    rbox(1.326,.663,.081,.026,ipDark,-.67,.577,-side*.068,d);
    rbox(1.07,.26,.025,.012,ipMid,-.675,.665,-side*.116,d);
    rbox(.38,.057,.076,.016,trim,-.715,.591,-side*.144,d);
    cylZ(.066,.066,.016,18,trimGloss,-.21,.414,-side*.117,d);
    box(1.328,.031,.087,trim,-.67,.901,-side*.067,d);
    box(.016,.634,.078,trim,-1.329,.572,-side*.053,d);
    rbox(.576,.565,.064,.022,ipDark,-.908,.613,side*.746,car);
  }
  for (const id of ['FL', 'FR', 'RL', 'RR']) {
    const steer = group(id[0] === 'F' ? spec.axleX : -spec.axleX, spec.tireR,
      id[1] === 'L' ? -spec.trackZ : spec.trackZ, car);
    const spin = group(0, 0, 0, steer);
    parents['wheel'+id] = spin;
    parents['caliper'+id] = steer;
    wheels.push({steer,spin});
  }
  const sideGlass = glassM.clone();
  sideGlass.opacity = .53;
  const overrides = { windshield: glassM, rear: sideGlass, lens: lensM,
    headL:m.headL, headR:m.headR, tailL:m.tailL, tailR:m.tailR, brake:m.brakeM, reverse:m.revM };
  car.updateMatrixWorld(true);
  source.traverse(src => {
    if (!src.isMesh) return;
    const role = src.userData.role;
    const parent = parents[role] || car;
    const obj = src.clone();
    const finish = src.material.name;
    obj.material = overrides[role] || (finish === 'Smoked glass' ? sideGlass : src.material.clone());
    obj.material.side = THREE.DoubleSide;
    obj.castShadow = !obj.material.transparent;
    obj.receiveShadow = !obj.material.transparent;
    // Transform only the mesh node. Geometry can be shared across car instances.
    obj.matrix.multiplyMatrices(parent.matrixWorld.clone().invert(), src.matrixWorld);
    obj.matrix.decompose(obj.position, obj.quaternion, obj.scale);
    parent.add(obj);
    const wheel = wheels.find(w => w.spin === parent);
    if (wheel && finish === 'Tyre') wheel.tire = obj;
    if (wheel && finish === 'Forged aluminium') wheel.rim = obj;
  });
  // Hood inner pad and reinforcements follow the hinge.
  rbox(1.05,.012,1.19,.006,ipDark,.605,.006,0,hood);
  for (const side of [-1,1]) {
    box(.97,.012,.024,trim,.595,-.004,side*.428,hood).rotation.y=side*.19;
    box(.286,.014,.028,silver,.171,-.006,side*.60,hood);
  }
  return {hoodPivot, doors, wheels};
}
