// js/props.js — реквизит сервиса: тележка, канистры, ёмкость, пульт подъёмника, кран-балка, струи масла
import * as THREE from 'three';
import { mat, mesh, rbox, box, cyl, torus, tube, canvasTex, polygon, extrudeZ, group } from './util.js?v=19a';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
export const OIL_DARK = 0x241505;
export const OIL_FRESH = 0xc98a1c;

/* ============================ СТРУЯ МАСЛА ============================ */
function flowTexture() {
  return canvasTex(32, 128, (g, w, h) => {
    g.fillStyle = '#d9d9d9'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#6f6f6f';
    for (let i = 0; i < 10; i++) g.fillRect(Math.random() * w, 0, 1.5 + Math.random() * 3, h);
  }, { repeat: [1, 4] });
}

/**
 * Струя жидкости: вытянутый цилиндр с бегущими вниз полосами + брызги в точке падения.
 * update() вызывается каждый кадр всегда, пока струя видна или живы брызги, — поэтому после
 * перекрытия струи в воздухе ничего не зависает (баг прошлой версии).
 */
export class Stream {
  constructor(scene, color = OIL_DARK) {
    this.scene = scene;
    this.tex = flowTexture();
    this.mat = new THREE.MeshPhysicalMaterial({ color, roughness: 0.1, metalness: 0, map: this.tex, transparent: true, opacity: 0.96, side: THREE.DoubleSide, clearcoat: 1, clearcoatRoughness: 0.05, emissive: 0x120a02 });
    const geo = new THREE.CylinderGeometry(0.011, 0.015, 1, 10, 1, true);
    geo.translate(0, -0.5, 0);                       // верх струи в origin
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.visible = false; this.mesh.castShadow = false; scene.add(this.mesh);
    this.drops = [];
    const dg = new THREE.SphereGeometry(0.0075, 6, 5);
    for (let i = 0; i < 30; i++) {
      const m = new THREE.Mesh(dg, this.mat); m.visible = false; m.castShadow = false; scene.add(m);
      this.drops.push({ m, v: new THREE.Vector3(), life: 0 });
    }
    this.acc = 0; this.rate = 0; this.land = new THREE.Vector3();
  }
  /** прямая струя из from в to; thickness — относительная толщина */
  set(from, to, thickness = 1) {
    this.mesh.visible = true; this.mesh.position.copy(from);
    const dir = to.clone().sub(from); const len = Math.max(0.01, dir.length());
    this.mesh.scale.set(thickness, len, thickness);
    this.mesh.quaternion.setFromUnitVectors(V(0, -1, 0), dir.normalize());
    this.tex.repeat.set(1, Math.max(1, Math.round(len * 6)));
    this.land.copy(to);
    return this;
  }
  set thickness(t) { this.mesh.scale.x = this.mesh.scale.z = t; }
  get thickness() { return this.mesh.scale.x; }
  /** цвет жидкости, hex-строка */
  set color(hex) { this.mat.color.set(hex); }
  hide() { this.mesh.visible = false; this.rate = 0; }
  update(dt) {
    if (this.mesh.visible) this.tex.offset.y -= dt * 2.6;
    if (this.rate > 0) {
      this.acc += dt * this.rate;
      while (this.acc >= 1) {
        this.acc -= 1;
        const d = this.drops.find((d) => d.life <= 0); if (!d) break;
        d.m.visible = true; d.m.position.copy(this.land); d.m.scale.setScalar(0.6 + Math.random() * 0.9);
        d.v.set((Math.random() - 0.5) * 0.45, 0.25 + Math.random() * 0.45, (Math.random() - 0.5) * 0.45);
        d.life = 0.3 + Math.random() * 0.25;
      }
    }
    for (const d of this.drops) if (d.life > 0) {   // брызги долетают свой век даже после перекрытия струи
      d.v.y -= 7 * dt; d.m.position.addScaledVector(d.v, dt); d.life -= dt;
      if (d.life <= 0) d.m.visible = false;
    }
  }
  get alive() { return this.mesh.visible || this.drops.some((d) => d.life > 0); }
  /** убрать все меши из сцены и освободить ресурсы */
  dispose() {
    this.hide(); this.rate = 0;
    [this.mesh, ...this.drops.map((d) => d.m)].forEach((m) => {
      this.scene.remove(m);
      m.geometry.dispose(); this.mat.dispose();
    });
  }
}

/* ============================ КАНИСТРА ============================ */
/** Канистра масла. liters — объём (задаёт размер), origin — центр дна, этикетка смотрит в +Z, горловина сверху справа (+X). */
export function makeCanister(liters, { brand = 'CASTROL', label = '5W-40', color = '#c9a227' } = {}) {
  const g = new THREE.Group();
  const k = Math.cbrt(liters / 5);
  const H = 0.33 * k, W = 0.235 * k, D = 0.165 * k;      // высота, ширина (по профилю), толщина
  const plastic = mat(color, { roughness: 0.38 });
  // профиль сбоку: скошенный верхний угол у горловины, скруглённые рёбра через bevel
  const s = polygon([[-W / 2, 0], [W / 2, 0], [W / 2, H * 0.74], [W / 2 - 0.03, H], [-W / 2 + 0.07, H], [-W / 2, H * 0.88]]);
  mesh(extrudeZ(s, D, { bevel: 0.018, bevelSegments: 4 }), plastic, 0, 0, 0, g);
  tube([[-W / 2 + 0.05, H, 0], [-W / 2 + 0.06, H + 0.055, 0], [-W / 2 + 0.11, H + 0.055, 0], [-W / 2 + 0.12, H, 0]], 0.009, plastic, { parent: g }); // ручка
  const neckX = W / 2 - 0.025;
  cyl(0.028, 0.03, 0.022, 16, plastic, neckX, H + 0.011, 0, g);
  cyl(0.03, 0.03, 0.026, 16, mat('#1a1a1c', { roughness: 0.5 }), neckX, H + 0.034, 0, g);   // крышка
  // этикетка на широкой грани
  const tex = canvasTex(256, 320, (g2, w, h) => {
    g2.fillStyle = '#0f1c3a'; g2.fillRect(0, 0, w, h);
    g2.fillStyle = '#1f8a3b'; g2.fillRect(0, 0, w, 34);
    g2.fillStyle = '#ffffff'; g2.textAlign = 'center';
    g2.font = 'bold 44px Arial'; g2.fillText(brand, w / 2, 100);
    g2.fillStyle = '#ffcf3a'; g2.font = 'bold 78px Arial'; g2.fillText(label, w / 2, 200);
    g2.fillStyle = '#ffffff'; g2.font = 'bold 40px Arial'; g2.fillText(`${liters.toFixed(1).replace('.', ',')} Л`, w / 2, 262);
    g2.font = '22px Arial'; g2.fillText('СИНТЕТИЧЕСКОЕ', w / 2, 298);
  });
  mesh(new THREE.PlaneGeometry(W * 0.76, H * 0.6), mat('#ffffff', { map: tex, roughness: 0.5 }), -0.012, H * 0.4, D / 2 + 0.019, g, false);
  const spout = group(neckX + 0.02, H + 0.05, 0, g);     // откуда льётся
  g.userData = { spout, liters, height: H, width: D };
  return g;
}

/* ============================ ЁМКОСТЬ ДЛЯ ОТРАБОТКИ ============================ */
export function makePan() {
  const g = new THREE.Group();
  const steel = mat('#8d939b', { roughness: 0.45, metalness: 0.5 });
  const W = 0.70, D = 0.50, H = 0.13, T = 0.025;
  rbox(W, 0.02, D, 0.01, steel, 0, 0.01, 0, g);                        // дно
  rbox(W, H, T, 0.012, steel, 0, H / 2, D / 2 - T / 2, g);             // четыре стенки — ёмкость открыта сверху
  rbox(W, H, T, 0.012, steel, 0, H / 2, -D / 2 + T / 2, g);
  rbox(T, H, D - 2 * T, 0.012, steel, W / 2 - T / 2, H / 2, 0, g);
  rbox(T, H, D - 2 * T, 0.012, steel, -W / 2 + T / 2, H / 2, 0, g);
  tube([[-W / 2, H * 0.75, -0.08], [-W / 2 - 0.06, H * 0.95, 0], [-W / 2, H * 0.75, 0.08]], 0.008, steel, { parent: g });
  tube([[W / 2, H * 0.75, -0.08], [W / 2 + 0.06, H * 0.95, 0], [W / 2, H * 0.75, 0.08]], 0.008, steel, { parent: g });
  const pool = mesh(new THREE.CircleGeometry(0.215, 40), new THREE.MeshPhysicalMaterial({ color: OIL_DARK, roughness: 0.06 }), 0, 0.022, 0, g, false);
  pool.rotation.x = -Math.PI / 2; pool.scale.set(0.001, 0.001, 1);
  g.userData.pool = pool; g.userData.surfaceY = 0.034;
  return g;
}

/* ============================ ТЕЛЕЖКА ============================ */
export function makeCart() {
  const g = new THREE.Group();
  const red = mat('#b3261e', { roughness: 0.45, metalness: 0.2 });
  const drawer = mat('#c9362b', { roughness: 0.45 });
  const dark = mat('#1c1f24', { roughness: 0.6, metalness: 0.3 });
  const W = 0.62, D = 0.44, TOP = 1.02;
  rbox(W + 0.04, 0.03, D + 0.04, 0.012, dark, 0, TOP - 0.015, 0, g);                        // столешница
  rbox(W, 0.40, D, 0.03, red, 0, 0.82, 0, g);                                               // шкафчик с ящиками (смотрят в +Z)
  for (let i = 0; i < 3; i++) {
    const y = 0.69 + i * 0.125;
    rbox(W - 0.05, 0.105, 0.012, 0.006, drawer, 0, y, D / 2 + 0.006, g);
    rbox(0.22, 0.016, 0.02, 0.008, dark, 0, y + 0.03, D / 2 + 0.02, g);
  }
  rbox(W - 0.04, 0.02, D - 0.06, 0.008, dark, 0, 0.23, 0, g);                               // нижний поддон — тут стоят канистры
  for (const [w, d, x, z] of [[W - 0.04, 0.012, 0, D / 2 - 0.03], [W - 0.04, 0.012, 0, -D / 2 + 0.03], [0.012, D - 0.06, W / 2 - 0.02, 0], [0.012, D - 0.06, -W / 2 + 0.02, 0]]) {
    rbox(w, 0.05, d, 0.004, dark, x, 0.265, z, g);                                          // бортик поддона
  }
  for (const [x, z] of [[-W / 2 + 0.03, -D / 2 + 0.03], [W / 2 - 0.03, -D / 2 + 0.03], [-W / 2 + 0.03, D / 2 - 0.03], [W / 2 - 0.03, D / 2 - 0.03]]) {
    cyl(0.014, 0.014, TOP - 0.05, 10, dark, x, TOP / 2 + 0.01, z, g);                        // стойки
  }
  tube([[-W / 2, TOP - 0.01, -D / 2 - 0.1], [-W / 2, TOP + 0.2, -D / 2 - 0.1], [W / 2, TOP + 0.2, -D / 2 - 0.1], [W / 2, TOP - 0.01, -D / 2 - 0.1]], 0.012, dark, { parent: g });
  for (const [x, z] of [[-W / 2 + 0.07, -D / 2 + 0.07], [W / 2 - 0.07, -D / 2 + 0.07], [-W / 2 + 0.07, D / 2 - 0.07], [W / 2 - 0.07, D / 2 - 0.07]]) {
    cyl(0.05, 0.05, 0.03, 14, dark, x, 0.05, z, g).rotation.x = Math.PI / 2;
  }
  g.userData.top = V(0, TOP, 0);      // столешница: сюда кладут крышку и фильтр
  g.userData.shelf = V(0, 0.24, 0);   // поддон: тут стоят канистры
  return g;
}

/* ============================ ПУЛЬТ ПОДЪЁМНИКА ============================ */
export function makeLiftPost() {
  const g = new THREE.Group();
  const dark = mat('#23272d', { roughness: 0.5, metalness: 0.4 });
  const yellow = mat('#e0a800', { roughness: 0.45 });
  rbox(0.34, 0.03, 0.30, 0.01, dark, 0, 0.015, 0, g);
  rbox(0.09, 1.02, 0.07, 0.02, yellow, 0, 0.54, 0, g);
  rbox(0.28, 0.22, 0.22, 0.03, yellow, 0, 1.16, 0, g);                                    // корпус, кнопки сверху
  const up = cyl(0.04, 0.04, 0.018, 20, mat('#19b84a', { roughness: 0.35, emissive: '#0a5a20', emissiveIntensity: 0.5 }), -0.065, 1.278, 0, g);
  const down = cyl(0.04, 0.04, 0.018, 20, mat('#d22c1e', { roughness: 0.35, emissive: '#5a0d08', emissiveIntensity: 0.4 }), 0.065, 1.278, 0, g);
  g.userData = { up, down };
  return g;
}

/* ============================ КРАН-БАЛКА (свап) ============================ */
/** Кран-балка под потолком над моторным отсеком: балка вдоль Z, тележка, цепь, крюк. Изначально скрыта. */
export function makeHoist(scene, { x = 1.36, beamY = 3.0 } = {}) {
  const g = new THREE.Group(); g.visible = false; scene.add(g);
  const steel = mat('#e0a000', { roughness: 0.5, metalness: 0.2 });
  const dark = mat('#2a2d33', { roughness: 0.5, metalness: 0.5 });
  box(0.16, 0.22, 8.2, steel, x, beamY, 0, g);
  for (const z of [-3.6, 0, 3.6]) box(0.08, 0.6, 0.08, steel, x, beamY + 0.41, z, g);
  const trolley = group(x, beamY - 0.15, 0, g);
  rbox(0.30, 0.12, 0.34, 0.02, dark, 0, 0, 0, trolley);
  const chain = cyl(0.011, 0.011, 1, 6, dark, x, beamY - 0.7, 0, g);
  const hook = group(x, beamY - 1.2, 0, g);
  box(0.07, 0.09, 0.05, dark, 0, 0, 0, hook);
  torus(0.03, 0.009, dark, 0, -0.07, 0, hook, 0);
  return {
    group: g, beamY, x, trolley, chain, hook,
    show(v) { g.visible = v; },
    /** цепь от тележки вниз до точки (мировые координаты) */
    follow(p) {
      const topY = beamY - 0.21, len = Math.max(0.08, topY - p.y);
      trolley.position.z = p.z;
      chain.position.set(x, p.y + len / 2, p.z); chain.scale.y = len;
      hook.position.set(x, p.y - 0.06, p.z);
    },
  };
}

/** Поддон с двигателем на полу (куда откладывается снятый мотор). */
export function makePallet() {
  const g = new THREE.Group();
  const wood = mat('#9a7447', { roughness: 0.85 });
  for (const z of [-0.38, 0, 0.38]) box(1.0, 0.045, 0.12, wood, 0, 0.1, z, g);
  for (let i = 0; i < 5; i++) box(0.14, 0.022, 0.9, wood, -0.42 + i * 0.21, 0.135, 0, g);
  for (const x of [-0.42, 0, 0.42]) for (const z of [-0.38, 0.38]) box(0.12, 0.08, 0.12, wood, x, 0.04, z, g);
  return g;
}

/** Картонная коробка с запчастью (фильтр внутри). click «взять» — крышка откидывается, фильтр показывается. */
export function makeCarton(label = 'ЗАПЧАСТЬ', partColor = '#e8e8e8', partShape = 'pane') {
  const g = new THREE.Group();
  const carton = mat('#b98a54', { roughness: 0.9 });
  const W = 0.34, H = 0.16, D = 0.26;
  rbox(W, H, D, 0.008, carton, 0, H / 2, 0, g);
  // скотч сверху
  box(0.07, 0.004, D + 0.004, mat('#c9c2ae', { roughness: 0.7 }), 0, H + 0.001, 0, g, false);
  // крышка на задней кромке
  const lid = box(W + 0.01, 0.006, D + 0.01, carton, 0, 0, 0, g, true);
  lid.geometry = lid.geometry.clone();
  lid.geometry.translate(0, 0, -(D + 0.01) / 2);
  lid.position.set(0, H + 0.003, D / 2);
  // этикетка на фронт-грани
  const tex = canvasTex(256, 128, (g2, w, h) => {
    g2.fillStyle = '#d7cdb8'; g2.fillRect(0, 0, w, h);
    g2.fillStyle = '#233'; g2.fillRect(10, 10, w - 20, 44);
    g2.fillStyle = '#e8e4d8'; g2.font = 'bold 30px Arial'; g2.textAlign = 'center';
    g2.fillText('BMW OE', w / 2, 42);
    g2.fillStyle = '#233'; g2.font = 'bold 26px Arial';
    g2.fillText(label, w / 2, 92);
    g2.font = '18px Arial'; g2.fillText('original part', w / 2, 116);
  });
  mesh(new THREE.PlaneGeometry(W * 0.9, H * 0.8), mat('#ffffff', { map: tex, roughness: 0.8 }), 0, H * 0.5, D / 2 + 0.004, g, false);
  // запчасть внутри (показывается после открытия)
  const part = partShape === 'cyl'
    ? cyl(0.045, 0.045, 0.11, 14, mat(partColor, { roughness: 0.5 }), 0, H + 0.055, 0, g)
    : box(0.24, 0.035, 0.17, mat(partColor, { roughness: 0.55 }), 0, H + 0.03, 0, g);
  part.visible = false;
  g.userData = { lid, part, open: false };
  return g;
}

/** Фильтрующий элемент воздушного фильтра (оранжевый старый / синий новый). */
export function makeAirFilter(color = '#c96a1e') {
  const g = new THREE.Group();
  box(0.23, 0.032, 0.16, mat(color, { roughness: 0.7 }), 0, 0, 0, g);
  box(0.235, 0.008, 0.165, mat('#2a2d31', { roughness: 0.6 }), 0, -0.02, 0, g);
  box(0.235, 0.008, 0.165, mat('#2a2d31', { roughness: 0.6 }), 0, 0.02, 0, g);
  return g;
}

/** Топливный фильтр — металлический цилиндр со штуцерами. */
export function makeFuelFilter(color = '#9aa0a6') {
  const g = new THREE.Group();
  cyl(0.042, 0.042, 0.11, 14, mat(color, { roughness: 0.45, metalness: 0.55 }), 0, 0, 0, g);
  cyl(0.016, 0.016, 0.05, 8, mat('#3a3f45', { roughness: 0.5, metalness: 0.6 }), 0, 0.075, 0, g);
  cyl(0.016, 0.016, 0.05, 8, mat('#3a3f45', { roughness: 0.5, metalness: 0.6 }), 0, -0.075, 0, g);
  return g;
}
