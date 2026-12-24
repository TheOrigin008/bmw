// js/world.js — летняя баварская глубинка за воротами гаража.
// Небо-градиент с солнцем, солнечный свет с тенями, плоская зона ~1100×1100 м,
// дорожная сеть ~4.1 км: петля ~1.8 км + западная петля, трасса-хорда 9 м,
// перемычка и две соединительные + подъездная от ворот гаража (x=3) на восток,
// лес инстансами, поля, озеро, деревня, часовня, подсолнухи, стога, заборы, столбы.
// Сезоны: api.setSeason('summer' | 'winter') — мгновенно и обратимо (снег, бледное
// небо, близкий туман, приглушённый свет, белёсые кроны, замёрзшее озеро, снегопад).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  mat, mesh, box, rbox, cyl, cylX, torus, lathe, canvasTex, labelMesh,
  group, place, clamp, lerp, smoothstep, polygon, extrudeMeshZ, mulberry32,
} from './util.js?v=20b';

/* ---------------- локальные canvas-текстуры ---------------- */

// Трава: тёплый летний зелёный с шумом
function drawGrass(g, W, H) {
  g.fillStyle = '#7d9c49'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 2200; i++) {
    const t = Math.random();
    g.fillStyle = t < 0.45 ? `rgba(134,160,74,${0.25 + Math.random() * 0.3})`
      : t < 0.85 ? `rgba(105,134,58,${0.2 + Math.random() * 0.3})`
        : `rgba(150,168,92,${0.15 + Math.random() * 0.25})`;
    g.fillRect(Math.random() * W, Math.random() * H, 2 + Math.random() * 7, 1 + Math.random() * 4);
  }
  for (let i = 0; i < 26; i++) { // крупные мягкие пятна
    g.fillStyle = `rgba(${120 + Math.random() * 40 | 0},${145 + Math.random() * 30 | 0},${70 + Math.random() * 30 | 0},0.10)`;
    g.beginPath(); g.arc(Math.random() * W, Math.random() * H, 18 + Math.random() * 42, 0, Math.PI * 2); g.fill();
  }
}

// Асфальт: тёмно-серый шум с трещинками
function drawAsphalt(g, W, H) {
  g.fillStyle = '#64666a'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 2400; i++) {
    const v = 78 + Math.random() * 46;
    g.fillStyle = `rgba(${v},${v},${v + 3},${0.14 + Math.random() * 0.2})`;
    g.fillRect(Math.random() * W, Math.random() * H, 1 + Math.random() * 3, 1 + Math.random() * 3);
  }
  g.strokeStyle = 'rgba(45,47,50,0.35)'; g.lineWidth = 1;
  for (let i = 0; i < 8; i++) { // трещины
    g.beginPath();
    let x = Math.random() * W, y = Math.random() * H; g.moveTo(x, y);
    for (let k = 0; k < 5; k++) { x += (Math.random() - 0.5) * 30; y += (Math.random() - 0.5) * 30; g.lineTo(x, y); }
    g.stroke();
  }
}

// Пшеничное поле: жёлтые полосы рядов
function drawWheat(g, W, H) {
  g.fillStyle = '#cdb054'; g.fillRect(0, 0, W, H);
  for (let y = 0; y < H; y += 10) {
    g.fillStyle = `rgba(${150 + Math.random() * 40 | 0},${120 + Math.random() * 30 | 0},50,0.35)`;
    g.fillRect(0, y, W, 4 + Math.random() * 4);
  }
  for (let i = 0; i < 700; i++) {
    g.fillStyle = `rgba(228,200,110,${0.15 + Math.random() * 0.3})`;
    g.fillRect(Math.random() * W, Math.random() * H, 2, 3);
  }
}

// Черепица (для крыш деревни)
function drawTiles(g, W, H) {
  g.fillStyle = '#8e3a2e'; g.fillRect(0, 0, W, H);
  const rh = H / 6, rw = W / 4;
  for (let r = 0; r < 6; r++) for (let c = -1; c < 5; c++) {
    const x = c * rw + (r % 2) * rw * 0.5, y = r * rh;
    const t = 0.85 + Math.random() * 0.3;
    g.fillStyle = `rgb(${Math.round(160 * t)},${Math.round(72 * t)},${Math.round(56 * t)})`;
    g.beginPath(); g.moveTo(x, y + rh); g.lineTo(x, y + rh * 0.45);
    g.arc(x + rw / 2, y + rh * 0.45, rw / 2, Math.PI, 0, true);
    g.lineTo(x + rw, y + rh); g.closePath(); g.fill();
    g.strokeStyle = 'rgba(62,30,24,0.55)'; g.lineWidth = 2; g.stroke();
  }
}

// Гравийная обочина
function drawGravel(g, W, H) {
  g.fillStyle = '#9c9484'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 1500; i++) {
    const v = 130 + Math.random() * 60;
    g.fillStyle = `rgba(${v},${v - 8},${v - 22},${0.3 + Math.random() * 0.4})`;
    g.fillRect(Math.random() * W, Math.random() * H, 2 + Math.random() * 4, 2 + Math.random() * 3);
  }
}

/* ============================== МОДУЛЬ ============================== */

export function createWorld(scene, renderer) {
  const W = group(0, 0, 0);
  if (scene) scene.add(W);
  const rng = mulberry32(20260717);
  const R = (a = 1, b) => (b === undefined ? rng() * a : a + rng() * (b - a));
  const aniso = renderer?.capabilities?.getMaxAnisotropy?.() ?? 4;
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

  // Снег: белый с голубоватым шумом и редкими проталинами
function drawSnow(g, W, H) {
  g.fillStyle = '#eef3f8'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 2000; i++) {
    const t = Math.random();
    g.fillStyle = t < 0.45 ? `rgba(255,255,255,${0.25 + Math.random() * 0.35})`
      : t < 0.85 ? `rgba(210,224,238,${0.2 + Math.random() * 0.3})`
        : `rgba(196,212,230,${0.15 + Math.random() * 0.25})`;
    g.fillRect(Math.random() * W, Math.random() * H, 2 + Math.random() * 7, 1 + Math.random() * 4);
  }
  for (let i = 0; i < 22; i++) { // крупные мягкие голубоватые ложбины
    g.fillStyle = 'rgba(184,202,222,0.10)';
    g.beginPath(); g.arc(Math.random() * W, Math.random() * H, 16 + Math.random() * 40, 0, Math.PI * 2); g.fill();
  }
  for (let i = 0; i < 7; i++) { // редкие проталины
    g.fillStyle = `rgba(122,116,94,${0.10 + Math.random() * 0.12})`;
    g.beginPath(); g.arc(Math.random() * W, Math.random() * H, 7 + Math.random() * 16, 0, Math.PI * 2); g.fill();
  }
}

/* ---------------- сезоны: лето (исходный вид) и зима ---------------- */
// Исходные (летние) значения собраны здесь и используются при создании сцены —
// setSeason просто переключает между этими двумя конфигами.
const SEASON_SUMMER = {
  snow: false,
  skyTop: '#2a6fd6', skyHor: '#cfe6ff',
  fogColor: '#cfe6ff', fogNear: 180, fogFar: 900,
  sunColor: 0xfff4e0, sunIntensity: 3.0, hemi: 0.75,
  fieldColor: '#ffffff', rimColor: '#7fa04d',
  crownColor: '#ffffff', bushColor: '#ffffff',
  hillColor: '#79935a', shoreColor: '#b7a674',
  lakeColor: '#2b6f8f', lakeRough: 0.05,
  cloudColor: 0xffffff,
};
const SEASON_WINTER = {
  snow: true,
  skyTop: '#7d9cc4', skyHor: '#e6eef6',
  fogColor: '#e6eef6', fogNear: 120, fogFar: 700,
  sunColor: 0xdfe8f2, sunIntensity: 1.6, hemi: 0.55,
  fieldColor: '#9aa1a8', rimColor: '#dfe6ea',
  crownColor: '#dfe6ea', bushColor: '#ccd6cc',
  hillColor: '#c7d3da', shoreColor: '#cfd8de',
  lakeColor: '#b9c8d6', lakeRough: 0.6,
  cloudColor: 0xdddddd,
};

/* ---------------- небо и свет ---------------- */
  const sunDir = V3(0.60, 0.62, 0.30).normalize();
  if (scene) {
    scene.background = new THREE.Color(SEASON_SUMMER.skyHor);
    scene.fog = new THREE.Fog(SEASON_SUMMER.fogColor, SEASON_SUMMER.fogNear, SEASON_SUMMER.fogFar);
  }
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(1500, 32, 15),
    new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        top: { value: new THREE.Color(SEASON_SUMMER.skyTop) },
        hor: { value: new THREE.Color(SEASON_SUMMER.skyHor) },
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
          vec3 col = mix(hor, top, pow(smoothstep(0.0, 0.52, h), 0.82));
          if (h < 0.0) col = mix(hor, vec3(0.74, 0.79, 0.84), smoothstep(0.0, -0.25, h));
          float s = max(dot(d, normalize(sunDir)), 0.0);
          col += vec3(1.0, 0.97, 0.86) * pow(s, 1400.0) * 1.4;   // диск
          col += vec3(1.0, 0.94, 0.80) * pow(s, 24.0) * 0.16;    // тёплый ореол
          gl_FragColor = vec4(col, 1.0);
        }`,
    }),
  );
  sky.frustumCulled = false;
  W.add(sky);

  const sun = new THREE.DirectionalLight(SEASON_SUMMER.sunColor, SEASON_SUMMER.sunIntensity);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 40, far: 520 });
  sun.shadow.bias = -0.00025; sun.shadow.normalBias = 0.06;
  W.add(sun); W.add(sun.target);
  const hemi = new THREE.HemisphereLight(0xbfe0ff, 0x6f8a4a, SEASON_SUMMER.hemi);
  W.add(hemi);

  /* ---------------- дороги: петля ~2 км + подъездная ---------------- */
  const loop = new THREE.CatmullRomCurve3([
    [48, 0], [70, -150], [160, -270], [330, -312], [480, -240], [575, -85],
    [560, 95], [430, 230], [250, 285], [90, 205], [40, 82],
  ].map(([x, z]) => V3(x, 0, z)), true, 'catmullrom', 0.5);
  const drive = new THREE.CatmullRomCurve3(
    [[3.0, 0.35], [14, 0.5], [26, -0.2], [40, 0]].map(([x, z]) => V3(x, 0, z)),
  );
  // западная петля — вторая «восьмёрка» сети
  const loop2 = new THREE.CatmullRomCurve3([
    [-40, 60], [-30, 170], [-90, 260], [-200, 250], [-260, 150], [-230, 45], [-120, 25],
  ].map(([x, z]) => V3(x, 0, z)), true, 'catmullrom', 0.5);
  // трасса-хорда: длинная дорога 9 м от южного стыка петли до западной петли
  const highway = new THREE.CatmullRomCurve3([
    [70, -150], [0, -200], [-90, -240], [-200, -280], [-290, -250], [-340, -140],
    [-350, -20], [-360, 40], [-320, 130], [-260, 150],
  ].map(([x, z]) => V3(x, 0, z)));
  // перемычка петля↔петля и две короткие соединительные
  const link = new THREE.CatmullRomCurve3(
    [[90, 205], [30, 200], [-30, 170]].map(([x, z]) => V3(x, 0, z)));
  const connA = new THREE.CatmullRomCurve3(
    [[-40, 60], [-5, 78], [40, 82]].map(([x, z]) => V3(x, 0, z)));
  const connB = new THREE.CatmullRomCurve3([
    [-200, -280], [-140, -318], [-60, -330], [30, -325], [90, -310], [160, -270],
  ].map(([x, z]) => V3(x, 0, z)));
  const LOOP_LEN = loop.getLength(), DRIVE_LEN = drive.getLength();
  // уровни полотен разнесены на 8–22 мм, чтобы на примыканиях ленты не спорили по глубине
  const newRoads = [
    { c: loop2, w: 7, y: 0.03, n: 220 },
    { c: highway, w: 9, y: 0.038, n: 300 },
    { c: link, w: 7, y: 0.046, n: 60 },
    { c: connA, w: 6, y: 0.054, n: 40 },
    { c: connB, w: 6, y: 0.062, n: 130 },
  ];

  // выборки для быстрых проверок расстояния до дорог (вся сеть)
  const roadSamples = [];
  loop.getSpacedPoints(650).forEach(p => roadSamples.push([p.x, p.z]));
  drive.getSpacedPoints(50).forEach(p => roadSamples.push([p.x, p.z]));
  for (const rd of newRoads) rd.c.getSpacedPoints(rd.n).forEach(p => roadSamples.push([p.x, p.z]));
  function distRoad(x, z) {
    let d2 = 1e12;
    for (let i = 0; i < roadSamples.length; i++) {
      const dx = roadSamples[i][0] - x, dz = roadSamples[i][1] - z, dd = dx * dx + dz * dz;
      if (dd < d2) d2 = dd;
    }
    return Math.sqrt(d2);
  }
  const inGarageZone = (x, z) => x > -7 && x < 4.5 && z > -6.5 && z < 6.5;
  const inDriveZone = (x, z) => x > 3 && x < 42 && Math.abs(z) < 6;
  const LAKE = { x: 385, z: 15, rx: 100, rz: 62 };
  const inLake = (x, z, k = 1.1) => ((x - LAKE.x) / (LAKE.rx * k)) ** 2 + ((z - LAKE.z) / (LAKE.rz * k)) ** 2 < 1;

  // лента вдоль кривой (дорога, линии, обочины)
  function ribbon(curve, width, y, tileLen, offset = 0, tex = null) {
    const N = Math.max(8, Math.round(curve.getLength() / 2.2));
    const pos = [], uv = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const p = curve.getPointAt(t), tan = curve.getTangentAt(t);
      let nx = -tan.z, nz = tan.x; const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
      pos.push(p.x + nx * (width / 2 + offset), y, p.z + nz * (width / 2 + offset));
      pos.push(p.x + nx * (offset - width / 2), y, p.z + nz * (offset - width / 2));
      const u = t * curve.getLength() / tileLen;
      uv.push(u, 0, u, 1);
    }
    for (let i = 0; i < N; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  }
  const asphaltTex = canvasTex(128, 128, drawAsphalt);
  asphaltTex.wrapS = asphaltTex.wrapT = THREE.RepeatWrapping; asphaltTex.anisotropy = aniso;
  const gravelTex = canvasTex(128, 128, drawGravel);
  gravelTex.wrapS = gravelTex.wrapT = THREE.RepeatWrapping; gravelTex.anisotropy = Math.min(4, aniso);
  const roadMat = mat('#ffffff', { map: asphaltTex, roughness: 0.94, side: THREE.DoubleSide });
  const markMat = mat('#e8e4d8', { roughness: 0.7, side: THREE.DoubleSide });
  const gravelMat = mat('#ffffff', { map: gravelTex, roughness: 1, side: THREE.DoubleSide });
  // полотно + обочины
  W.add(mesh(ribbon(loop, 7, 0.02, 6), roadMat, 0, 0, 0, W, false));
  W.add(mesh(ribbon(drive, 6, 0.024, 6), roadMat, 0, 0, 0, W, false));
  for (const s of [1, -1]) {
    W.add(mesh(ribbon(loop, 1.3, 0.012, 3, s * 4.15), gravelMat, 0, 0, 0, W, false));
    W.add(mesh(ribbon(drive, 1.1, 0.016, 3, s * 3.6), gravelMat, 0, 0, 0, W, false));
  }
  // краевые линии
  for (const s of [1, -1]) {
    W.add(mesh(ribbon(loop, 0.13, 0.03, 1, s * 3.15), markMat, 0, 0, 0, W, false));
    W.add(mesh(ribbon(drive, 0.12, 0.032, 1, s * 2.7), markMat, 0, 0, 0, W, false));
  }
  // прерывистая осевая
  function dashes(curve, y, gap = 9, dash = 3.4, w = 0.15) {
    const L = curve.getLength(), pos = [], idx = [];
    const nDash = Math.floor((L - gap) / gap);
    for (let i = 0; i < nDash; i++) {
      const s0 = i * gap + gap * 0.3, s1 = Math.min(s0 + dash, L - 0.2);
      const t0 = s0 / L, t1 = s1 / L;
      const p0 = curve.getPointAt(t0), p1 = curve.getPointAt(t1);
      const tan = curve.getTangentAt((t0 + t1) / 2);
      let nx = -tan.z, nz = tan.x; const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
      const b = pos.length / 3;
      pos.push(
        p0.x + nx * w / 2, y, p0.z + nz * w / 2,
        p0.x - nx * w / 2, y, p0.z - nz * w / 2,
        p1.x + nx * w / 2, y, p1.z + nz * w / 2,
        p1.x - nx * w / 2, y, p1.z - nz * w / 2,
      );
      idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx); geo.computeVertexNormals();
    return geo;
  }
  W.add(mesh(dashes(loop, 0.03), markMat, 0, 0, 0, W, false));
  W.add(mesh(dashes(drive, 0.032), markMat, 0, 0, 0, W, false));
  // новая сеть: тот же пирог — полотно, гравийные обочины, краевые, прерывистая осевая
  for (const rd of newRoads) {
    W.add(mesh(ribbon(rd.c, rd.w, rd.y, 6), roadMat, 0, 0, 0, W, false));
    for (const s of [1, -1]) {
      W.add(mesh(ribbon(rd.c, 1.3, rd.y - 0.008, 3, s * (rd.w / 2 + 1.15)), gravelMat, 0, 0, 0, W, false));
      W.add(mesh(ribbon(rd.c, 0.13, rd.y + 0.01, 1, s * (rd.w / 2 - 0.35)), markMat, 0, 0, 0, W, false));
    }
    W.add(mesh(dashes(rd.c, rd.y + 0.01), markMat, 0, 0, 0, W, false));
  }
  // асфальтовые пятачки на примыканиях — одним merged mesh; прячут стык полотен
  // и «разрывают» разметку, как на настоящем перекрёстке
  {
    const aprons = [];
    const junc = [
      [70, -150, 0.05], [90, 205, 0.058], [-30, 170, 0.058], [-40, 60, 0.066],
      [40, 82, 0.066], [-260, 150, 0.05], [-200, -280, 0.074], [160, -270, 0.074],
    ];
    for (const [jx, jz, jy] of junc) {
      const g = new THREE.CircleGeometry(7, 36);
      g.rotateX(-Math.PI / 2);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 2.4, uv.getY(i) * 2.4);
      g.translate(jx, jy, jz);
      aprons.push(g);
    }
    W.add(mesh(mergeGeometries(aprons), roadMat, 0, 0, 0, W, false));
  }
  // отбойник на дугах трассы: сканируем кривизну, стойки + две балки по внешней стороне
  {
    const L = highway.getLength(), step = 4;
    const n = Math.floor(L / step);
    const crossAt = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const t0 = highway.getTangentAt(Math.max(0, t - 0.005)), t1 = highway.getTangentAt(Math.min(1, t + 0.005));
      crossAt.push(t0.x * t1.z - t0.z * t1.x); // знак = сторона поворота
    }
    // участки «крутых» точек (радиус < ~180 м) с допуском разрыва в 2 точки, длина ≥ 6
    const runs = [];
    let start = -1, gap = 0;
    for (let i = 0; i <= n + 1; i++) {
      const on = i <= n && Math.abs(crossAt[i]) > 0.04;
      if (on && start < 0) { start = i; gap = 0; }
      else if (start >= 0 && !on) {
        if (++gap > 2 || i > n) {
          const end = Math.min(i - gap, n);
          if (end - start >= 5) {
            let side = 0;
            for (let k = start; k <= end; k++) side += Math.sign(crossAt[k]);
            runs.push([Math.max(0, start - 3), Math.min(n, end + 3), Math.sign(side)]);
          }
          start = -1; gap = 0;
        }
      }
    }
    for (const [i0, i1, side] of runs) {
      const railM = mat('#9aa2a8', { roughness: 0.45, metalness: 0.55 });
      const posts = [], beam = [];
      for (let i = i0; i <= i1; i++) {
        const t = i / n, p = highway.getPointAt(t), tan = highway.getTangentAt(t);
        let nx = -tan.z, nz = tan.x; const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
        const bx = p.x + nx * side * 5.6, bz = p.z + nz * side * 5.6;
        const g = new THREE.CylinderGeometry(0.05, 0.06, 0.72, 6);
        g.translate(bx, 0.36, bz);
        posts.push(g);
        beam.push(V3(bx, 0, bz));
      }
      W.add(mesh(mergeGeometries(posts), mat('#8a8f94', { roughness: 0.6, metalness: 0.4 }), 0, 0, 0, W));
      for (const ry of [0.45, 0.66]) {
        const c = new THREE.CatmullRomCurve3(beam.map(p => V3(p.x, ry, p.z)));
        W.add(mesh(new THREE.TubeGeometry(c, beam.length * 2, 0.05, 5), railM, 0, 0, 0, W));
      }
    }
  }

  /* ---------------- земля, холмы, поля, озеро ---------------- */
  const grassTex = canvasTex(256, 256, drawGrass);
  grassTex.wrapS = grassTex.wrapT = THREE.RepeatWrapping; grassTex.repeat.set(120, 120); grassTex.anisotropy = aniso;
  const snowTex = canvasTex(256, 256, drawSnow); // зимний вариант той же земли
  snowTex.wrapS = snowTex.wrapT = THREE.RepeatWrapping; snowTex.repeat.set(120, 120); snowTex.anisotropy = aniso;
  const ground = mesh(new THREE.PlaneGeometry(1100, 1100), mat('#ffffff', { map: grassTex, roughness: 1 }), 150, 0, 0, W, false);
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true;

  const fieldRects = [], fieldVis = [];
  const fieldMats = [], fieldRimMats = []; // для сезонного переключения
  function addField(x, z, w, h, rot) {
    const tex = canvasTex(256, 256, drawWheat);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.repeat.set(w / 7, h / 7); tex.anisotropy = Math.min(4, aniso);
    const f = mesh(new THREE.PlaneGeometry(w, h), mat(SEASON_SUMMER.fieldColor, { map: tex, roughness: 1 }), x, 0.018, z, W, false);
    f.rotation.x = -Math.PI / 2; f.rotation.z = rot;
    fieldRects.push({ x, z, w: Math.max(w, h) * 0.75, h: Math.max(w, h) * 0.75, rot });
    fieldVis.push([x, z, w, h]);
    fieldMats.push(f.material);
    // травяная кромка чуть выше — мягкий переход
    const rim = mesh(new THREE.PlaneGeometry(w + 2.4, h + 2.4), mat(SEASON_SUMMER.rimColor, { roughness: 1 }), x, 0.014, z, W, false);
    rim.rotation.x = -Math.PI / 2; rim.rotation.z = rot; rim.castShadow = false;
    fieldRimMats.push(rim.material);
  }
  addField(-70, -450, 180, 95, 0.1);
  addField(210, -465, 210, 85, -0.08);
  addField(460, -435, 170, 95, 0.15);
  addField(-235, -70, 130, 170, 0.05);
  addField(-150, 355, 170, 110, -0.06);
  const inField = (x, z) => fieldRects.some(f => Math.abs(x - f.x) < f.w && Math.abs(z - f.z) < f.h);

  // озеро с песчаной кромкой (материалы вынесены — зимой вода замерзает)
  const lakeShoreMat = mat(SEASON_SUMMER.shoreColor, { roughness: 1 });
  const lakeWaterMat = mat(SEASON_SUMMER.lakeColor,
    { roughness: SEASON_SUMMER.lakeRough, metalness: 0.1, transparent: true, opacity: 0.94 });
  {
    const shore = mesh(new THREE.CircleGeometry(1, 48), lakeShoreMat, LAKE.x, 0.015, LAKE.z, W, false);
    shore.rotation.x = -Math.PI / 2; shore.scale.set(LAKE.rx + 7, LAKE.rz + 7, 1);
    const water = mesh(new THREE.CircleGeometry(1, 48), lakeWaterMat, LAKE.x, 0.03, LAKE.z, W, false);
    water.rotation.x = -Math.PI / 2; water.scale.set(LAKE.rx, LAKE.rz, 1);
    water.receiveShadow = true;
  }

  // дальние пологие холмы — не накрывают дороги, поля и озеро:
  // отодвигаем от препятствий, при тесноте сжимаем, в крайнем случае пропускаем
  const hillMat = mat(SEASON_SUMMER.hillColor, { roughness: 1 }); // зимой белеют
  {
    const hills = [];
    const obs = roadSamples.map(s => [s[0], s[1]]);
    for (const [fx, fz, fw, fh] of fieldVis) {
      const W2 = fw / 2 + 25, H2 = fh / 2 + 25;
      for (let k = 0; k < 12; k++) {
        const t = k / 12 * Math.PI * 2;
        obs.push([fx + Math.cos(t) * W2, fz + Math.sin(t) * H2]);
      }
    }
    for (let k = 0; k < 14; k++) {
      const t = k / 14 * Math.PI * 2;
      obs.push([LAKE.x + Math.cos(t) * LAKE.rx * 1.2, LAKE.z + Math.sin(t) * LAKE.rz * 1.2]);
    }
    for (let i = 0; i < 15; i++) {
      const a = i / 15 * Math.PI * 2 + R(-0.18, 0.18), r = R(430, 520);
      const cx0 = 170 + Math.cos(a) * r, cz0 = Math.sin(a) * r;
      const sy = R(20, 42), sx0 = R(95, 170), sz0 = R(80, 150);
      let scale = 1, ok = false, hx = cx0, hz = cz0;
      for (let attempt = 0; attempt < 5 && !ok; attempt++) {
        const sx = sx0 * scale, sz = sz0 * scale;
        hx = cx0; hz = cz0;
        for (let k = 0; k < 30; k++) {
          let minv = 1e12, ox = 0, oz = 0;
          for (const [oxp, ozp] of obs) {
            const v = ((oxp - hx) / sx) ** 2 + ((ozp - hz) / sz) ** 2;
            if (v < minv) { minv = v; ox = oxp; oz = ozp; }
          }
          if (minv >= 1.06) { ok = true; break; }
          const l = Math.sqrt(minv) || 1e-4;
          const ux = (hx - ox) / sx / l, uz = (hz - oz) / sz / l;
          const dn = Math.sqrt(1.1) - l;
          hx = clamp(hx + ux * dn * sx, -370, 670);
          hz = clamp(hz + uz * dn * sz, -520, 530);
        }
        if (!ok) scale *= 0.8;
      }
      if (!ok) continue; // не влезает — холм не рисуем
      const gg = new THREE.SphereGeometry(1, 14, 10);
      gg.scale(sx0 * scale, sy * scale, sz0 * scale);
      gg.translate(hx, -(sy * scale) * 0.22, hz);
      hills.push(gg);
    }
    const hillMesh = mesh(mergeGeometries(hills), hillMat, 0, 0, 0, W, false);
    hillMesh.receiveShadow = false;
  }

  /* ---------------- дома, часовня, знаки ---------------- */
  const houseSpots = []; // для запрета деревьев рядом
  const tileTex = canvasTex(256, 256, drawTiles);
  tileTex.wrapS = tileTex.wrapT = THREE.RepeatWrapping; tileTex.repeat.set(4, 2);
  const M = {
    cream: [mat('#f1ede0', { roughness: 0.9 }), mat('#efe5d4', { roughness: 0.9 }), mat('#e9e1cd', { roughness: 0.9 })],
    roof: mat('#ffffff', { map: tileTex, roughness: 0.85 }),
    shutter: [mat('#5a7184', { roughness: 0.7 }), mat('#7a5a3a', { roughness: 0.7 })],
    win: mat('#26323c', { roughness: 0.2, metalness: 0.4 }),
    frame: mat('#f5f3ec', { roughness: 0.6 }),
    flower: [mat('#d24a3a', { roughness: 0.8 }), mat('#e8b93c', { roughness: 0.8 })],
    woodDark: mat('#6e4a2c', { roughness: 0.8 }),
  };
  function windowWithShutters(parent, x, y, z, ry = 0, s = 1) {
    const g = group(x, y, z, parent); g.rotation.y = ry;
    box(0.78 * s, 0.9 * s, 0.06, M.frame, 0, 0, 0, g);
    box(0.6 * s, 0.72 * s, 0.05, M.win, 0, 0, 0.02, g).castShadow = false;
    const sh = M.shutter[rng() * 2 | 0];
    box(0.22 * s, 0.86 * s, 0.04, sh, -0.62 * s, 0, 0.02, g);
    box(0.22 * s, 0.86 * s, 0.04, sh, 0.62 * s, 0, 0.02, g);
    // цветочный ящик
    const fb = box(0.72 * s, 0.16 * s, 0.14 * s, M.woodDark, 0, -0.52 * s, 0.1 * s, g);
    fb.castShadow = false;
    for (let i = 0; i < 4; i++) {
      const f = cyl(0.05 * s, 0.05 * s, 0.08 * s, 6, M.flower[rng() * 2 | 0], (-0.24 + i * 0.16) * s, -0.42 * s, 0.1 * s, g);
      f.castShadow = false;
    }
    return g;
  }
  function makeHouse() {
    const H = group();
    const w = R(7.5, 9.5), d = R(5.6, 6.6), h = R(5.0, 6.0);
    const bodyM = M.cream[rng() * 3 | 0];
    rbox(w, h, d, 0.08, bodyM, 0, h / 2, 0, H);
    // двускатная красная крыша (конёк вдоль X)
    const rise = R(2.0, 2.8), slope = Math.atan2(rise, d / 2 + 0.3);
    const slabLen = Math.hypot(d / 2 + 0.3, rise) + 0.25;
    for (const s of [1, -1]) {
      const r = box(w + 0.9, 0.1, slabLen, M.roof, 0, h + rise / 2, s * (d / 2 + 0.3) / 2, H);
      r.rotation.x = s * slope;
    }
    box(w + 0.9, 0.12, 0.2, mat('#7d3a2e', { roughness: 0.85 }), 0, h + rise + 0.04, 0, H);
    const gableShape = polygon([[-(d / 2), 0], [d / 2, 0], [0, rise]]);
    for (const sx of [1, -1]) {
      const gb = extrudeMeshZ(gableShape, 0.16, bodyM, { bevel: 0.01, x: sx * (w / 2 + 0.02), y: h, z: 0, parent: H });
      gb.rotation.y = Math.PI / 2;
    }
    // окна фронтона
    for (const sx of [1, -1]) {
      windowWithShutters(H, sx * (w / 2 + 0.02), h + rise * 0.35, 0, sx > 0 ? Math.PI / 2 : -Math.PI / 2, 0.55);
    }
    // окна второго этажа и дверь на фасаде (+z)
    for (const sx of [1, -1]) windowWithShutters(H, sx * w * 0.26, h * 0.68, d / 2 + 0.02, 0, 0.8);
    box(1.0, 2.1, 0.1, M.woodDark, -w * 0.26, 1.05, d / 2 + 0.03, H); // дверь
    box(1.12, 0.14, 0.5, M.roof, -w * 0.26, 2.28, d / 2 + 0.2, H);    // козырёк
    windowWithShutters(H, w * 0.3, 1.6, d / 2 + 0.02, 0, 0.7);
    // труба
    box(0.55, 1.4, 0.55, mat('#d8d2c4', { roughness: 0.9 }), w * 0.3, h + rise * 0.8, -d * 0.18, H);
    box(0.65, 0.12, 0.65, mat('#4a4d52', { roughness: 0.7 }), w * 0.3, h + rise * 0.8 + 0.72, -d * 0.18, H);
    return H;
  }
  const houseDefs = [
    [108, -78], [132, -222], [300, -268], [492, -186], [520, 36],
    [448, 178], [242, 238], [92, 122], [26, -48],
  ];
  for (const [x, z] of houseDefs) {
    const H = makeHouse();
    H.position.set(x, 0, z);
    // повернуть фасадом к ближайшей точке дороги
    let best = roadSamples[0], bd = 1e12;
    for (const s of roadSamples) { const dd = (s[0] - x) ** 2 + (s[1] - z) ** 2; if (dd < bd) { bd = dd; best = s; } }
    H.rotation.y = Math.atan2(best[0] - x, best[1] - z);
    W.add(H);
    houseSpots.push([x, z]);
    if (distRoad(x, z) < 6.5) console.warn('world: дом ближе 6.5 м к дороге', x, z);
  }
  // часовня со шпилем
  {
    const C = group(258, 0, -232, W);
    C.rotation.y = 2.2;
    rbox(3.4, 3.4, 4.6, 0.07, mat('#f2eee2', { roughness: 0.9 }), 0, 1.7, 0, C);
    const rise = 1.7, slope = Math.atan2(rise, 2.6);
    for (const s of [1, -1]) { const r = box(4.0, 0.09, 2.9, M.roof, 0, 3.4 + rise / 2, s * 1.3, C); r.rotation.x = s * slope; }
    // башенка со шпилем и крестом
    rbox(1.5, 4.6, 1.5, 0.05, mat('#f2eee2', { roughness: 0.9 }), 0, 2.3, -1.6, C);
    const spire = cyl(0.02, 1.05, 1.9, 8, mat('#8e3a2e', { roughness: 0.8 }), 0, 5.5, -1.6, C);
    box(0.07, 0.5, 0.07, M.woodDark, 0, 6.6, -1.6, C);
    box(0.3, 0.07, 0.07, M.woodDark, 0, 6.7, -1.6, C);
    // арочный вход
    box(1.4, 2.2, 0.12, M.woodDark, 0, 1.1, 2.32, C);
    windowWithShutters(C, 0, 2.6, 2.34, 0, 0.5);
    W.add(C);
    houseSpots.push([258, -232]);
  }
  // дорожные знаки: ромб «главная дорога» у развилки + «50» на подъездной
  {
    const poleM = mat('#9aa0a6', { roughness: 0.4, metalness: 0.6 });
    const s1 = group(36, 0, 4.7, W);
    cyl(0.045, 0.05, 2.6, 8, poleM, 0, 1.3, 0, s1);
    box(0.68, 0.68, 0.05, mat('#f0f0ea', { roughness: 0.5 }), 0, 2.45, 0, s1).rotation.z = Math.PI / 4;
    box(0.58, 0.58, 0.06, mat('#f2c516', { roughness: 0.4 }), 0, 2.45, 0, s1).rotation.z = Math.PI / 4;
    s1.rotation.y = -Math.PI / 2; // к водителю, едущему от гаража
    const s2 = group(10.5, 0, 4.7, W);
    cyl(0.04, 0.05, 2.4, 8, poleM, 0, 1.2, 0, s2);
    cyl(0.33, 0.33, 0.05, 20, mat('#f0f0ea', { roughness: 0.5 }), 0, 2.3, 0, s2).rotation.x = Math.PI / 2;
    const lim = labelMesh('50', 0.5, 0.5, { bg: '#e8e8e2', color: '#b32017', size: 150, tw: 128, th: 128, rough: 0.45 });
    lim.rotation.y = -Math.PI / 2; lim.position.set(0.04, 2.3, 0); s2.add(lim);
    s2.rotation.y = -Math.PI / 2; // лицом к водителю, едущему от гаража
    // указатели направления на новых примыканиях: синий щит на двух стойках
    const poleM2 = mat('#9aa0a6', { roughness: 0.4, metalness: 0.6 });
    function dirSign(text, x, z, ry) {
      const g = group(x, 0, z, W);
      g.rotation.y = ry;
      for (const s of [-1, 1]) cyl(0.045, 0.05, 2.5, 8, poleM2, s * 0.85, 1.25, 0, g);
      const shield = labelMesh(text, 2.1, 0.52, { bg: '#18488e', color: '#f2f4f8', size: 56, tw: 512, th: 128, rough: 0.5 });
      shield.position.set(0, 2.3, 0);
      g.add(shield);
      return g;
    }
    dirSign('Ravensberg 2', 70, -160.5, -0.15);   // у южного стыка трассы, лицом к петле с севера
    dirSign('Ravensberg', 94, 200.5, 0.81);       // у начала перемычки, лицом к петле с востока
    dirSign('Ortsmitte 2', -260, 142.5, -1.89);   // у западного стыка трассы, лицом к трассе
  }

  /* ---------------- лес, кусты (InstancedMesh) ---------------- */
  const treeList = []; // {x, z, h, r}
  {
    let attempts = 0;
    while (treeList.length < 1150 && attempts < 26000) {
      attempts++;
      // кучки: центр кластера и разброс
      if (treeList.length % 47 === 0) { // новый кластер каждые ~47 деревьев
        var cx = R(-380, 670), cz = R(-520, 520);
        if (distRoad(cx, cz) < 34) { attempts += 20; continue; }
      }
      const a = R(Math.PI * 2), rr = Math.sqrt(rng()) * 20;
      const x = cx + Math.cos(a) * rr, z = cz + Math.sin(a) * rr;
      if (distRoad(x, z) < 11) continue;
      if (inGarageZone(x, z) || inDriveZone(x, z)) continue;
      if (inLake(x, z, 1.15)) continue;
      if (inField(x, z)) continue;
      if (houseSpots.some(([hx, hz]) => (hx - x) ** 2 + (hz - z) ** 2 < 100)) continue;
      treeList.push({ x, z, h: R(2.4, 4.6), r: R(1.15, 2.1) });
    }
  }
  const nTrees = treeList.length;
  const trunkGeo = new THREE.CylinderGeometry(0.1, 0.18, 1, 6); trunkGeo.translate(0, 0.5, 0);
  const crownGeo = new THREE.SphereGeometry(1, 6, 5);
    const trees = new THREE.InstancedMesh(trunkGeo, mat('#ffffff', { roughness: 0.95 }), nTrees);
  const crowns = new THREE.InstancedMesh(crownGeo, mat('#ffffff', { roughness: 0.95 }), nTrees * 3);
  {
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
    treeList.forEach((t, i) => {
      q.setFromAxisAngle(V3(0, 1, 0), R(Math.PI * 2));
      m4.compose(V3(t.x, 0, t.z), q, V3(1, t.h, 1));
      trees.setMatrixAt(i, m4);
      trees.setColorAt(i, col.setHSL(0.07, R(0.3, 0.45), R(0.22, 0.32)));
      const crownCols = [0.26, 0.29, 0.24];
      for (let k = 0; k < 3; k++) {
        const cy = t.h * (0.62 + k * 0.17);
        const cs = t.r * (1 - k * 0.16);
        m4.compose(
          V3(t.x + R(-0.5, 0.5) * k, cy, t.z + R(-0.5, 0.5) * k), q,
          V3(cs, cs * R(1.05, 1.4), cs));
        crowns.setMatrixAt(i * 3 + k, m4);
        crowns.setColorAt(i * 3 + k, col.setHSL(crownCols[k] + R(-0.02, 0.03), R(0.38, 0.55), R(0.26, 0.4)));
      }
    });
    trees.instanceMatrix.needsUpdate = true; crowns.instanceMatrix.needsUpdate = true;
    if (trees.instanceColor) trees.instanceColor.needsUpdate = true;
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
    trees.castShadow = crowns.castShadow = true;
    W.add(trees, crowns);
  }
  // кусты
  let bushes;
  {
    const list = [];
    let att = 0;
    while (list.length < 240 && att < 6000) {
      att++;
      const x = R(-380, 670), z = R(-520, 520);
      if (distRoad(x, z) < 7.5 || inGarageZone(x, z) || inDriveZone(x, z) || inLake(x, z, 1.1) || inField(x, z)) continue;
      if (houseSpots.some(([hx, hz]) => (hx - x) ** 2 + (hz - z) ** 2 < 80)) continue;
      list.push([x, z, R(0.5, 1.3), R(0.35, 0.7)]);
    }
    bushes = new THREE.InstancedMesh(crownGeo, mat('#ffffff', { roughness: 1 }), list.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
    list.forEach(([x, z, sx, sy], i) => {
      q.setFromAxisAngle(V3(0, 1, 0), R(Math.PI * 2));
      m4.compose(V3(x, sy * 0.55, z), q, V3(sx, sy, sx * R(0.8, 1.2)));
      bushes.setMatrixAt(i, m4);
      bushes.setColorAt(i, col.setHSL(0.24 + R(-0.03, 0.05), R(0.4, 0.55), R(0.28, 0.4)));
    });
    bushes.castShadow = true;
    W.add(bushes);
  }

  /* ---------------- стога, подсолнухи ---------------- */
  const hayGroup = group(0, 0, 0, W); // зимой прячется
  {
    const hayMat = mat('#c8a752', { roughness: 0.95 });
    const bales = [
      [150, -352, 0.4], [186, -368, 1.2], [244, -348, 0.2], [306, -356, 0.9], [96, -342, 0.1],
      [-118, -66, 0.7], [-142, 16, 0.3], [-104, 142, 1.4], [-60, -258, 0.5], [-206, -190, 1.1],
      [610, -296, 0.6], [566, -330, 1.3],
    ];
    for (const [x, z, ry] of bales) {
      const b = cyl(0.55, 0.55, 0.95, 12, hayMat, x, 0.55, z, hayGroup);
      b.rotation.z = Math.PI / 2; b.rotation.y = ry;
      cyl(0.2, 0.2, 0.98, 8, mat('#b18f3e', { roughness: 0.95 }), x, 0.55, z, hayGroup).rotation.z = Math.PI / 2;
    }
    const stack = group(214, 0, -362, hayGroup); // штабель из двух
    for (const [yy, zz] of [[0.5, 0], [0.5, 1.05]]) { const b = cyl(0.5, 0.5, 0.9, 12, hayMat, 0, yy, zz, stack); b.rotation.z = Math.PI / 2; }
  }
  const sunflowerGroup = group(0, 0, 0, W); // зимой прячется
  let sunflowers;
  {
    const heads = [], stems = [];
    for (let i = 0; i < 58; i++) {
      const x = 68 + R(-8, 8), z = 26 + R(-7, 7);
      if (distRoad(x, z) < 6.5) continue;
      stems.push([x, z, R(1.4, 2.1)]);
      heads.push([x, z, R(1.4, 2.1)]);
    }
    const n = stems.length;
    const stemM = new THREE.InstancedMesh(
      (() => { const g = new THREE.CylinderGeometry(0.02, 0.03, 1, 4); g.translate(0, 0.5, 0); return g; })(),
      mat('#4f7a2e', { roughness: 1 }), n);
    const headM = new THREE.InstancedMesh(
      (() => { const g = new THREE.SphereGeometry(1, 8, 6); g.scale(1, 0.32, 1); return g; })(),
      mat('#ffffff', { roughness: 0.8 }), n);
    const coreM = new THREE.InstancedMesh(new THREE.SphereGeometry(0.09, 6, 5), mat('#6e4a26', { roughness: 1 }), n);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), col = new THREE.Color();
    stems.forEach(([x, z, h], i) => {
      e.set(R(-0.08, 0.08), R(Math.PI * 2), R(-0.08, 0.08)); q.setFromEuler(e);
      m4.compose(V3(x, 0, z), q, V3(1, h, 1)); stemM.setMatrixAt(i, m4);
      m4.compose(V3(x, h * 0.98, z), q, V3(R(0.22, 0.3), 1, R(0.22, 0.3))); headM.setMatrixAt(i, m4);
      headM.setColorAt(i, col.setHSL(0.13, R(0.75, 0.9), R(0.5, 0.6)));
      m4.compose(V3(x, h * 0.99, z), q, V3(1, 1, 1)); coreM.setMatrixAt(i, m4);
    });
    stemM.instanceMatrix.needsUpdate = headM.instanceMatrix.needsUpdate = coreM.instanceMatrix.needsUpdate = true;
    headM.castShadow = true;
    sunflowers = { stemM, headM, coreM, full: n };
    sunflowerGroup.add(stemM, headM, coreM);
  }

  /* ---------------- заборы вдоль выездной дороги ---------------- */
  {
    const geos = [];
    const postG = new THREE.CylinderGeometry(0.05, 0.065, 1.1, 5); postG.translate(0, 0.55, 0);
    const railG = new THREE.BoxGeometry(1, 0.08, 0.05); railG.translate(0.5, 0, 0);
    const addPost = (x, z) => { const g = postG.clone(); g.translate(x, 0, z); geos.push(g); };
    for (const side of [1, -1]) {
      const zf = side * 4.35;
      for (let x = 5.5; x <= 38.5; x += 2.1) addPost(x, zf);
      for (const y of [0.52, 0.92]) {
        const g = railG.clone(); g.scale(33, 1, 1); g.translate(5.5, y, zf); geos.push(g);
      }
    }
    // паддок у дома близ развилки
    for (const side of [1, -1]) {
      const zf = -64 + side * 9;
      for (let x = 88; x <= 128; x += 2.1) addPost(x, zf);
      for (const y of [0.52, 0.92]) { const g = railG.clone(); g.scale(40, 1, 1); g.translate(88, y, zf); geos.push(g); }
    }
    for (let zz = -55; zz >= -73; zz -= 2.1) addPost(88, zz);
    for (let zz = -55; zz >= -73; zz -= 2.1) addPost(128, zz);
    const fence = mesh(mergeGeometries(geos), mat('#8a6a43', { roughness: 0.9 }), 0, 0, 0, W);
    fence.receiveShadow = true;
  }

  /* ---------------- столбы с проводами ---------------- */
  {
    const poleM = mat('#5e4a33', { roughness: 0.9 });
    const crossM = mat('#4a3a28', { roughness: 0.9 });
    const tops = [];
    const addPole = (x, z) => {
      cyl(0.09, 0.13, 7, 7, poleM, x, 3.5, z, W);
      const dir = tops.length ? Math.atan2(z - tops[tops.length - 1][1], x - tops[tops.length - 1][0]) : 0;
      const cr = box(1.5, 0.09, 0.09, crossM, x, 6.3, z, W);
      cr.rotation.y = dir + Math.PI / 2;
      cyl(0.05, 0.05, 0.12, 6, mat('#d8d8d2', { roughness: 0.4 }), 0, 0, 0, W).position.set(x + Math.cos(dir + Math.PI / 2) * 0.55, 6.4, z + Math.sin(dir + Math.PI / 2) * 0.55);
      cyl(0.05, 0.05, 0.12, 6, mat('#d8d8d2', { roughness: 0.4 }), 0, 0, 0, W).position.set(x - Math.cos(dir + Math.PI / 2) * 0.55, 6.4, z - Math.sin(dir + Math.PI / 2) * 0.55);
      tops.push([x, z]);
    };
    // цепь вдоль подъездной (юг) и далее по южной стороне петли
    [[8, -5.4], [17, -5.2], [26, -5.0], [35, -4.9]].forEach(([x, z]) => addPole(x, z));
    // 6 столбов вдоль южной прямой петли, с наружной стороны
    const sp = loop.getSpacedPoints(420);
    const south = sp.filter(p => p.z < -225).sort((a, b) => a.x - b.x);
    for (let i = 0; i < 6; i++) {
      const p = south[Math.min(Math.floor((i + 0.5) / 6 * south.length), south.length - 1)];
      // нормаль от центра петли наружу
      const px = p.x - 340, pz = p.z - 20; const pl = Math.hypot(px, pz) || 1;
      addPole(p.x + (px / pl) * 6.5, p.z + (pz / pl) * 6.5);
    }
    // провода с провисанием
    const wireM = mat('#2e2e30', { roughness: 0.6 });
    for (let i = 0; i < tops.length - 1; i++) {
      const [x0, z0] = tops[i], [x1, z1] = tops[i + 1];
      const dx = x1 - x0, dz = z1 - z0; const l = Math.hypot(dx, dz) || 1;
      const ox = -dz / l * 0.55, oz = dx / l * 0.55;
      for (const s of [1, -1]) {
        const a = V3(x0 + ox * s, 6.42, z0 + oz * s), b = V3(x1 + ox * s, 6.42, z1 + oz * s);
        const mid = a.clone().add(b).multiplyScalar(0.5); mid.y -= l * 0.03 + 0.25;
        const curve = new THREE.CatmullRomCurve3([a, mid, b]);
        W.add(mesh(new THREE.TubeGeometry(curve, 12, 0.018, 4), wireM, 0, 0, 0, W, false));
      }
    }
  }

  /* ---------------- облака ---------------- */
  const clouds = [];
  const cloudMat = new THREE.MeshStandardMaterial({ color: SEASON_SUMMER.cloudColor, roughness: 1, metalness: 0, emissive: 0xcdd8e8, emissiveIntensity: 0.5 });
  {
    for (let i = 0; i < 12; i++) {
      const parts = [];
      const n = 5 + (rng() * 4 | 0);
      for (let k = 0; k < n; k++) {
        const g = new THREE.SphereGeometry(1, 7, 5);
        const s = R(7, 16);
        g.scale(s, s * R(0.4, 0.6), s * R(0.7, 1.1));
        g.translate(R(-14, 14), R(-2, 2.5), R(-7, 7));
        parts.push(g);
      }
      const cl = mesh(mergeGeometries(parts), cloudMat, 0, 0, 0, W, false);
      const a = R(Math.PI * 2), r = R(220, 720);
      cl.position.set(170 + Math.cos(a) * r, R(140, 230), Math.sin(a) * r);
      cl.renderOrder = -1;
      clouds.push({ obj: cl, speed: R(1.2, 2.6) });
    }
  }

  /* ---------------- снегопад (виден только зимой) ---------------- */
  // Один BufferGeometry с ~1800 точками в кубе 120×40×120 вокруг машины;
  // позиции двигаются на CPU (дёшево), шейдер не трогаем.
  const SNOW_N = 1800, SNOW_RADIUS = 60, SNOW_TOP = 40;
  const snowArr = new Float32Array(SNOW_N * 3);
  const snowPhase = new Float32Array(SNOW_N);
  const snowGeo = new THREE.BufferGeometry();
  for (let i = 0; i < SNOW_N; i++) {
    const a = rng() * Math.PI * 2, r = (SNOW_RADIUS - 2) * Math.pow(rng(), 1.8);
    snowArr[i * 3] = Math.cos(a) * r;
    snowArr[i * 3 + 1] = rng() * SNOW_TOP;
    snowArr[i * 3 + 2] = Math.sin(a) * r;
    snowPhase[i] = rng() * Math.PI * 2;
  }
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowArr, 3));
  const snowMat = new THREE.PointsMaterial({
    color: 0xffffff, size: 0.1, sizeAttenuation: true, // хлопья 0.05–0.1 м
    transparent: true, opacity: 1, depthWrite: false,
  });
  if (typeof document !== 'undefined') { // круглый хлопья-спрайт; в node-заглушке останется квадрат
    const c = document.createElement('canvas'); c.width = c.height = 32;
    const g2 = c.getContext('2d');
    const grad = g2.createRadialGradient(16, 16, 2, 16, 16, 15);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.7, 'rgba(255,255,255,1)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g2.fillStyle = grad; g2.fillRect(0, 0, 32, 32);
    snowMat.map = new THREE.CanvasTexture(c);
    snowMat.map.colorSpace = THREE.SRGBColorSpace;
  }
  const snow = new THREE.Points(snowGeo, snowMat);
  snow.frustumCulled = false;
  snow.visible = false;
  W.add(snow);

  /* ---------------- качество, сезон и обновление ---------------- */
  let lowMode = false;
  function setQuality(q) {
    lowMode = q === 'low';
    const k = lowMode ? 0.45 : 1;
    trees.count = Math.max(1, Math.floor(nTrees * k));
    crowns.count = trees.count * 3;
    trees.castShadow = crowns.castShadow = !lowMode;
    bushes.castShadow = !lowMode;
    sunflowers.headM.count = lowMode ? Math.floor(sunflowers.full * 0.5) : sunflowers.full;
    sunflowers.stemM.count = sunflowers.headM.count;
    sunflowers.coreM.count = sunflowers.headM.count;
    clouds.forEach((c, i) => { c.obj.visible = !lowMode || i % 2 === 0; });
  }

  function update(dt, time, carPos) {
    // солнце следует за машиной — теневая камера всегда рядом с действием
    if (carPos) {
      sun.position.set(carPos.x + sunDir.x * 260, sunDir.y * 260, carPos.z + sunDir.z * 260);
      sun.target.position.set(carPos.x, 0, carPos.z);
      sun.target.updateMatrixWorld();
    }
    for (const c of clouds) {
      c.obj.position.x += dt * c.speed;
      if (c.obj.position.x > 1050) c.obj.position.x = -1050;
    }
    updateSnow(dt, time, carPos);
  }

  /* ---------------- сезоны ---------------- */
  let season = 'summer';
  let snowSeeded = false;
  // радиальное распределение с уплотнением к центру (у машины/камеры) —
  // иначе при радиусе 60 м хлопья рядом с игроком почти не встречаются
  const snowR = () => (SNOW_RADIUS - 2) * Math.pow(Math.random(), 1.8);
  function respawnFlake(i, px, pz, y) {
    const a = Math.random() * Math.PI * 2, r = snowR();
    snowArr[i * 3] = px + Math.cos(a) * r;
    snowArr[i * 3 + 1] = y;
    snowArr[i * 3 + 2] = pz + Math.sin(a) * r;
  }
  function updateSnow(dt, time, carPos) {
    if (!snow.visible || !carPos || !dt) return;
    const px = carPos.x, pz = carPos.z;
    if (!snowSeeded) { // включение зимы — мгновенно рассеять куб вокруг машины
      snowSeeded = true;
      for (let i = 0; i < SNOW_N; i++) respawnFlake(i, px, pz, Math.random() * SNOW_TOP);
    }
    for (let i = 0; i < SNOW_N; i++) {
      const i3 = i * 3, ph = snowPhase[i];
      const x = snowArr[i3] + Math.sin(time * (0.5 + ph * 0.13) + ph * 11.0) * dt * 0.7;
      const y = snowArr[i3 + 1] - dt * (1.2 + 0.25 * Math.sin(ph * 5.7)); // падение ~1.2 м/с
      const z = snowArr[i3 + 2] + Math.cos(time * (0.4 + ph * 0.11) + ph * 7.0) * dt * 0.55;
      const dx = x - px, dz = z - pz;
      // !(y >= 0.02) ловит и NaN: «испорченная» снежинка пересеивается, а не висит вечно
      if (!(y >= 0.02) || !(dx * dx + dz * dz <= SNOW_RADIUS * SNOW_RADIUS)) {
        respawnFlake(i, px, pz, SNOW_TOP - 2 + Math.random() * 2);
      } else {
        snowArr[i3] = x; snowArr[i3 + 1] = y; snowArr[i3 + 2] = z;
      }
    }
    snowGeo.attributes.position.needsUpdate = true;
  }
  function applySeason(cfg) {
    sky.material.uniforms.top.value.set(cfg.skyTop);
    sky.material.uniforms.hor.value.set(cfg.skyHor);
    if (scene) {
      if (scene.background) scene.background.set(cfg.skyHor);
      if (scene.fog) { scene.fog.color.set(cfg.fogColor); scene.fog.near = cfg.fogNear; scene.fog.far = cfg.fogFar; }
    }
    sun.color.set(cfg.sunColor); sun.intensity = cfg.sunIntensity;
    hemi.intensity = cfg.hemi;
    ground.material.map = cfg.snow ? snowTex : grassTex;
    for (const m of fieldMats) m.color.set(cfg.fieldColor);
    for (const m of fieldRimMats) m.color.set(cfg.rimColor);
    crowns.material.color.set(cfg.crownColor);   // белёсые кроны
    bushes.material.color.set(cfg.bushColor);    // кусты с лёгкой зеленцой
    hillMat.color.set(cfg.hillColor);            // дальние холмы под снегом
    lakeShoreMat.color.set(cfg.shoreColor);
    lakeWaterMat.color.set(cfg.lakeColor);       // озеро замёрзло
    lakeWaterMat.roughness = cfg.lakeRough;
    cloudMat.color.set(cfg.cloudColor);          // облака серее
    sunflowerGroup.visible = !cfg.snow;          // подсолнухи и стога спрятаны
    hayGroup.visible = !cfg.snow;
    snow.visible = cfg.snow;                     // снегопад
    if (cfg.snow) snowSeeded = false;            // пересеять вокруг текущей позиции
  }
  function setSeason(s) {
    const winter = s === 'winter';
    if ((season === 'winter') === winter) return;
    season = winter ? 'winter' : 'summer';
    applySeason(winter ? SEASON_WINTER : SEASON_SUMMER);
  }

  setQuality('high');
  return { group: W, sun, hemi, api: { update, setQuality, setSeason } };
}
