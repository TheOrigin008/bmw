// js/sky.js — летнее небо, солнце и туман. Общее для мира-деревни (world.js) и города (city/).
//
// ЕДИНИЦЫ: метры. Создаёт: сферу неба с градиентом и диском солнца, направленный свет с тенями
// (следует за точкой действия), полусферную подсветку, туман цвета горизонта.
import * as THREE from 'three';

/**
 * o: { parent — куда добавить (по умолчанию scene), radius — радиус неба, fog: [near, far],
 *      sunDir — направление на солнце, horizon — цвет горизонта }
 * Возвращает { sky, sun, hemi, sunDir, update(focus, eye), setQuality(low) }:
 *   update(focus, eye) — свет ставится над focus (машина), сфера неба — в eye (камера).
 */
export function createSky(scene, o = {}) {
  const parent = o.parent || scene;
  const sunDir = (o.sunDir ? o.sunDir.clone() : new THREE.Vector3(0.60, 0.62, 0.30)).normalize();
  const HORIZON = new THREE.Color(o.horizon || '#cfe6ff');
  if (scene) {
    scene.background = HORIZON.clone();
    const fog = o.fog || [180, 900];
    scene.fog = new THREE.Fog(HORIZON.getHex(), fog[0], fog[1]);
  }
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(o.radius || 1500, 32, 15),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        top: { value: new THREE.Color('#2a6fd6') },
        hor: { value: HORIZON.clone() },
        sunDir: { value: sunDir.clone() },
      },
      vertexShader: /* glsl */`
        varying vec3 vDir;
        void main() { vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */`
        uniform vec3 top; uniform vec3 hor; uniform vec3 sunDir;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 col = mix(hor, top, pow(smoothstep(0.05, 0.60, h), 0.82));   // у горизонта шире полоса цвета тумана
          if (h < 0.0) col = mix(hor, vec3(0.74, 0.79, 0.84), smoothstep(0.0, -0.25, h));
          float s = max(dot(d, normalize(sunDir)), 0.0);
          col += vec3(1.0, 0.97, 0.86) * pow(s, 1400.0) * 1.4;   // диск
          col += vec3(1.0, 0.94, 0.80) * pow(s, 24.0) * 0.16;    // тёплый ореол
          gl_FragColor = vec4(col, 1.0);
        }`,
    }),
  );
  sky.frustumCulled = false;
  parent.add(sky);

  const sun = new THREE.DirectionalLight(0xfff4e0, 3.0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 40, far: 520 });
  sun.shadow.bias = -0.00025; sun.shadow.normalBias = 0.06;
  parent.add(sun); parent.add(sun.target);
  const hemi = new THREE.HemisphereLight(0xbfe0ff, 0x6f8a4a, 0.75);
  parent.add(hemi);

  function update(focus, eye) {
    // солнце следует за машиной — теневая камера всегда рядом с действием
    if (focus) {
      sun.position.set(focus.x + sunDir.x * 260, sunDir.y * 260, focus.z + sunDir.z * 260);
      sun.target.position.set(focus.x, 0, focus.z);
      sun.target.updateMatrixWorld();
    }
    // на большой карте сфера неба ходит за камерой, иначе из неё можно выехать
    if (eye) sky.position.set(eye.x, 0, eye.z);
  }
  function setQuality(low) {
    const size = low ? 1024 : 2048;
    if (sun.shadow.mapSize.x !== size) {
      sun.shadow.mapSize.set(size, size);
      if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    }
  }
  return { sky, sun, hemi, sunDir, update, setQuality };
}
