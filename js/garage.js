// js/garage.js — гараж-СТО «Bayern Garage»: интерьер, двухстоечный подъёмник,
// секционные ворота, оборудование, фасад со скатной крышей.
// Метры, Y вверх, пол y=0. Ворота смотрят в +X (проём |z|<=1.8, h 2.7).
// Коридор выезда (x -3..16, |z|<1.25) внутри не загромождён.
import * as THREE from 'three';
import {
  mat, mesh, box, rbox, cyl, cylX, cylZ, torus, tube, lathe,
  canvasTex, labelMesh, group, place, clamp, lerp, smoothstep,
  polygon, extrudeMeshZ,
} from './util.js?v=20b';

export const GARAGE = { minX: -5.6, maxX: 3.0, halfW: 4.2, height: 3.7, wallT: 0.2, doorX: 3.0, doorHalfW: 1.8, doorH: 2.7 };

/* ============================== ТЕКСТУРЫ ============================== */

// Кладка: светло-бежевые блоки со швами и лёгкой грязью по низу
function drawWall(g, W, H) {
  g.fillStyle = '#cfcabb'; g.fillRect(0, 0, W, H);
  const rows = 8, bh = H / rows, bw = W / 4;
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * bw * 0.5;
    for (let c = -1; c < 5; c++) {
      const x = c * bw + off, y = r * bh;
      const t = 0.86 + Math.random() * 0.14;
      g.fillStyle = `rgb(${Math.round(214 * t)},${Math.round(208 * t)},${Math.round(192 * t)})`;
      g.fillRect(x + 2, y + 2, bw - 4, bh - 4);
      if (Math.random() < 0.25) { g.fillStyle = 'rgba(120,115,100,0.10)'; g.fillRect(x + 2, y + 2, bw - 4, bh - 4); }
    }
  }
  g.strokeStyle = 'rgba(140,134,118,0.55)'; g.lineWidth = 2;
  for (let r = 0; r <= rows; r++) { g.beginPath(); g.moveTo(0, r * bh); g.lineTo(W, r * bh); g.stroke(); }
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * bw * 0.5;
    for (let c = 0; c <= 4; c++) { const x = c * bw + off; g.beginPath(); g.moveTo(x, r * bh); g.lineTo(x, (r + 1) * bh); g.stroke(); }
  }
  // грязь: пятна и затемнение к низу
  for (let i = 0; i < 26; i++) {
    g.fillStyle = `rgba(90,85,70,${0.03 + Math.random() * 0.06})`;
    const x = Math.random() * W, y = Math.random() * H, rr = 8 + Math.random() * 40;
    g.beginPath(); g.arc(x, y, rr, 0, Math.PI * 2); g.fill();
  }
  const gr = g.createLinearGradient(0, H * 0.62, 0, H);
  gr.addColorStop(0, 'rgba(70,66,56,0)'); gr.addColorStop(1, 'rgba(70,66,56,0.34)');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
}

// Бетонный пол: плита со швами, лёгкий шум, следы
function drawFloor(g, W, H) {
  g.fillStyle = '#a9aaa6'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 2600; i++) {
    const v = 150 + Math.random() * 46;
    g.fillStyle = `rgba(${v},${v},${v - 4},${0.10 + Math.random() * 0.16})`;
    g.fillRect(Math.random() * W, Math.random() * H, 2 + Math.random() * 5, 2 + Math.random() * 5);
  }
  for (let i = 0; i < 12; i++) { // лёгкие тёмные проплешины
    g.fillStyle = `rgba(60,60,58,${0.04 + Math.random() * 0.05})`;
    g.beginPath(); g.arc(Math.random() * W, Math.random() * H, 14 + Math.random() * 46, 0, Math.PI * 2); g.fill();
  }
  g.strokeStyle = 'rgba(70,72,70,0.7)'; g.lineWidth = 3;
  g.strokeRect(1.5, 1.5, W - 3, H - 3); // шов по краю -> сетка плит при repeat
  g.strokeStyle = 'rgba(70,72,70,0.28)'; g.lineWidth = 1.5;
  g.beginPath(); g.moveTo(W / 2, 0); g.lineTo(W / 2, H); g.moveTo(0, H / 2); g.lineTo(W, H / 2); g.stroke();
}

// Секционная панель: горизонтальные филёнки
function drawPanel(g, W, H) {
  g.fillStyle = '#e7e3d8'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 500; i++) {
    g.fillStyle = `rgba(150,145,132,${Math.random() * 0.08})`;
    g.fillRect(Math.random() * W, Math.random() * H, 3, 3);
  }
  g.strokeStyle = 'rgba(120,115,102,0.75)'; g.lineWidth = 5;
  [0.06, 0.5, 0.94].forEach(t => {
    g.beginPath(); g.moveTo(0, H * t); g.lineTo(W, H * t); g.stroke();
    g.strokeStyle = 'rgba(255,255,252,0.7)'; g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, H * t + 4); g.lineTo(W, H * t + 4); g.stroke();
    g.strokeStyle = 'rgba(120,115,102,0.75)'; g.lineWidth = 5;
  });
  g.strokeStyle = 'rgba(120,115,102,0.5)';
  g.strokeRect(6, 6, W - 12, H - 12);
}

// Черепица: ряды «бордюров»
function drawShingle(g, W, H) {
  g.fillStyle = '#8e4034'; g.fillRect(0, 0, W, H);
  const rows = 7, rh = H / rows, rw = W / 5;
  for (let r = 0; r < rows; r++) {
    for (let c = -1; c < 6; c++) {
      const x = c * rw + (r % 2) * rw * 0.5, y = r * rh;
      const t = 0.85 + Math.random() * 0.3;
      g.fillStyle = `rgb(${Math.round(158 * t)},${Math.round(74 * t)},${Math.round(58 * t)})`;
      g.beginPath();
      g.moveTo(x, y + rh); g.lineTo(x, y + rh * 0.4);
      g.arc(x + rw / 2, y + rh * 0.4, rw / 2, Math.PI, 0, true);
      g.lineTo(x + rw, y + rh); g.closePath(); g.fill();
      g.strokeStyle = 'rgba(60,28,22,0.6)'; g.lineWidth = 2; g.stroke();
    }
  }
}

// Перфопанель с инструментом (плоская графика поверх перфорации)
function drawPegboard(g, W, H) {
  g.fillStyle = '#7e868d'; g.fillRect(0, 0, W, H);
  for (let y = 10; y < H; y += 18) for (let x = 10; x < W; x += 18) {
    g.fillStyle = 'rgba(40,44,48,0.6)'; g.beginPath(); g.arc(x, y, 3, 0, Math.PI * 2); g.fill();
  }
  const wrench = (x, y, len, ang) => {
    g.save(); g.translate(x, y); g.rotate(ang);
    g.fillStyle = '#2e3338'; g.fillRect(-len / 2, -7, len, 14);
    g.beginPath(); g.arc(-len / 2, 0, 17, 0, Math.PI * 2); g.arc(len / 2, 0, 14, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#e3e8ec'; g.fillRect(-len / 2, -4.5, len, 9);
    g.beginPath(); g.arc(-len / 2, 0, 13, 0, Math.PI * 2); g.arc(len / 2, 0, 10, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#7e868d';
    g.beginPath(); g.arc(-len / 2, 0, 6.5, 0, Math.PI * 2); g.arc(len / 2, 0, 5.5, 0, Math.PI * 2); g.fill();
    g.restore();
  };
  const screwdriver = (x, y, ang, color) => {
    g.save(); g.translate(x, y); g.rotate(ang);
    g.fillStyle = '#e3e8ec'; g.fillRect(-24, -4, 48, 8);
    g.fillStyle = '#2e3338'; g.fillRect(-24, -4, 48, 3);
    g.fillStyle = color; g.fillRect(-42, -6, 20, 12);
    g.restore();
  };
  const pliers = (x, y) => {
    g.save(); g.translate(x, y);
    g.fillStyle = '#e3e8ec'; g.fillRect(-5, -22, 10, 18);
    g.fillRect(-5, 4, 10, 18);
    g.fillStyle = '#d2452e'; g.fillRect(-8, -36, 16, 16); g.fillRect(-8, 20, 16, 16);
    g.restore();
  };
  for (let i = 0; i < 5; i++) wrench(60 + i * 82, 60, 70 + (i % 3) * 26, (i % 2 ? 1 : -1) * 0.06);
  for (let i = 0; i < 6; i++) wrench(46 + i * 72, 150, 56 + (i % 2) * 30, (i % 2 ? -1 : 1) * 0.05);
  screwdriver(70, 225, 0.04, '#d2452e'); screwdriver(160, 230, -0.05, '#2f66b9');
  screwdriver(250, 224, 0.03, '#d8a01f'); screwdriver(340, 230, -0.03, '#3f8f45');
  pliers(430, 90); pliers(470, 220);
}

// Плакат «BVM MOTORWERK»
function drawPoster(g, W, H) {
  g.fillStyle = '#f4f4f2'; g.fillRect(0, 0, W, H);
  g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.save(); g.translate(W * 0.30, H * 0.26); g.rotate(-0.28);
  const cols = ['#d97a1f', '#14161a', '#c9a227'];
  cols.forEach((c, i) => { g.fillStyle = c; g.fillRect(-34 + i * 26, -95, 22, 190); });
  g.restore();
  g.fillStyle = '#14161a';
  g.font = `bold ${Math.round(W * 0.22)}px Arial, Helvetica, sans-serif`; g.fillText('MW', W * 0.60, H * 0.40);
  g.font = `800 ${Math.round(W * 0.125)}px Arial, Helvetica, sans-serif`; g.fillText('MOTORWERK', W * 0.58, H * 0.56);
  g.fillStyle = '#4b5563';
  g.font = `${Math.round(W * 0.058)}px Arial, Helvetica, sans-serif`; g.fillText('WORKSHOP · BAYERN', W * 0.55, H * 0.68);
  g.strokeStyle = '#14161a'; g.lineWidth = 10; g.strokeRect(5, 5, W - 10, H - 10);
}

// Циферблат часов
function drawClock(g, W, H) {
  g.fillStyle = '#f2f1ec'; g.beginPath(); g.arc(W / 2, H / 2, W / 2 - 2, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#1d1f22';
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2, r1 = W * 0.40, r2 = W * 0.44;
    g.save(); g.translate(W / 2, H / 2); g.rotate(a);
    g.fillRect(-(i % 3 ? 2 : 4), -r2, i % 3 ? 4 : 8, r2 - r1);
    g.restore();
  }
  g.font = `bold ${Math.round(W * 0.09)}px Arial`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('BAYERN', W / 2, H * 0.32);
}

// Решётка трапа
function drawGrate(g, W, H) {
  g.fillStyle = '#23262a'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#3a3f45';
  for (let x = 6; x < W - 4; x += 16) g.fillRect(x, 6, 7, H - 12);
  g.strokeStyle = '#15171a'; g.lineWidth = 6; g.strokeRect(3, 3, W - 6, H - 6);
}

// Жёлтая разметка у колонн подъёмника
function drawMark(g, W, H) {
  g.clearRect(0, 0, W, H);
  g.strokeStyle = '#d8b21c'; g.lineWidth = 14;
  g.setLineDash([46, 30]);
  g.strokeRect(10, 10, W - 20, H - 20);
}

// Банка масла: обёртка вокруг цилиндра
function oilLabelTex(bg1, bg2, brand, accent) {
  return canvasTex(256, 128, (g, W, H) => {
    const gr = g.createLinearGradient(0, 0, W, 0); gr.addColorStop(0, bg1); gr.addColorStop(0.5, bg2); gr.addColorStop(1, bg1);
    g.fillStyle = gr; g.fillRect(0, 0, W, H);
    g.fillStyle = accent; g.fillRect(0, H * 0.60, W, H * 0.16);
    g.fillStyle = '#fff';
    g.font = `800 ${Math.round(H * 0.30)}px Arial, Helvetica, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(brand, W / 2, H * 0.36);
    g.font = `600 ${Math.round(H * 0.11)}px Arial`;
    g.fillText('5W-40 · 5 L', W / 2, H * 0.68);
    g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, H - 8, W, 8);
  });
}

// Картонная коробка с надписью — фронтальная наклейка
function boxLabel(text, color, bg = '#f6f3ea') {
  return labelMesh(text, 0.34, 0.16, { bg, color, size: 64, tw: 256, th: 120, rough: 0.8 });
}

/* ============================== МОДУЛЬ ============================== */

export function createGarage(scene) {
  const G = group(0, 0, 0);
  if (scene) scene.add(G);

  /* --- материалы --- */
  const texWall = canvasTex(512, 512, drawWall);
  const texFloor = canvasTex(512, 512, drawFloor);
  texFloor.wrapS = texFloor.wrapT = THREE.RepeatWrapping; texFloor.repeat.set(6, 6);
  const texShingle = canvasTex(256, 256, drawShingle);
  texShingle.wrapS = texShingle.wrapT = THREE.RepeatWrapping; texShingle.repeat.set(8, 3);
  const texPanel = canvasTex(256, 128, drawPanel);
  const texPeg = canvasTex(512, 320, drawPegboard);
  const texGrate = canvasTex(128, 128, drawGrate);
  const texMark = canvasTex(128, 128, drawMark, { srgb: true });

  const wallMat = (w, h) => {
    const t = texWall.clone(); t.needsUpdate = true;
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(Math.max(1, w / 2.4), Math.max(1, h / 2.4));
    return mat('#ffffff', { map: t, roughness: 0.92, transparent: true, opacity: 1 });
  };
  const M = {
    plinth: mat('#4d5850', { roughness: 0.85 }),
    floor: mat('#ffffff', { map: texFloor, roughness: 0.55, metalness: 0.02 }),
    ceil: mat('#d7d7d2', { roughness: 0.9 }),
    steel: mat('#9ba2a8', { roughness: 0.38, metalness: 0.75 }),
    steelDark: mat('#4e545b', { roughness: 0.45, metalness: 0.7 }),
    liftBlue: mat('#1d5cb5', { roughness: 0.32, metalness: 0.2 }),
    rubber: mat('#1e2022', { roughness: 0.95 }),
    wood: mat('#b98d55', { roughness: 0.7 }),
    woodDark: mat('#8a6a43', { roughness: 0.75 }),
    red: mat('#b32017', { roughness: 0.42, metalness: 0.15 }),
    yellow: mat('#dcae1e', { roughness: 0.6 }),
    black: mat('#1c1e21', { roughness: 0.6, metalness: 0.3 }),
    white: mat('#e8e6df', { roughness: 0.6 }),
    cardboard: mat('#b78d59', { roughness: 0.9 }),
    glass: mat('#bcd6e4', { roughness: 0.06, metalness: 0, transparent: true, opacity: 0.32 }),
    roof: mat('#ffffff', { map: texShingle, roughness: 0.85 }),
    panel: mat('#ffffff', { map: texPanel, roughness: 0.6 }),
    darkGlass: mat('#1c2a33', { roughness: 0.15, metalness: 0.3, transparent: true, opacity: 0.75 }),
  };

  /* ================== 1. ОБОЛОЧКА: стены, окно, калитка ================== */
  // Стена -Z (сзади) с окном (проём x -1.4..0.2, y 1.1..2.3)
  const fadeWalls = [];   // {group, axis:'x'|'z', outward:+1|-1} — растворяются, когда камера у стены/снаружи
  const wallZback = group(0, 0, -4.3, G);
  const wz = [ // [w, h, x, y]
    [2.4, 3.7, -4.6, 1.85], [5.0, 3.7, 0.7, 1.85], // слева/справа от окна
    [1.6, 1.1, -0.6, 0.55], [1.6, 1.4, -0.6, 3.0],  // под/над окном
  ];
  wz.forEach(([w, h, x, y]) => box(w, h, 0.2, wallMat(w, h), x, y, 0, wallZback));
  fadeWalls.push({ group: wallZback, axis: 'z', outward: -1 });
  // Стена +Z
  const wallZfront = group(0, 0, 4.3, G);
  box(9.0, 3.7, 0.2, wallMat(9, 3.7), -1.3, 1.85, 0, wallZfront);
  fadeWalls.push({ group: wallZfront, axis: 'z', outward: +1 });
  // Стена -X с дверью-калиткой (проём z -2.55..-1.6, h 2.1)
  function setFade(w, opacity) {
    w.group.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) { m.transparent = true; m.opacity = opacity; }
    });
  }
  const wallXback = group(-5.7, 0, 0, G);
  const wx = [ // [w(по z), h, z, y]
    [1.65, 3.7, -3.375, 1.85], [5.8, 3.7, 1.3, 1.85], [0.95, 1.6, -2.075, 2.9],
  ];
  wx.forEach(([w, h, z, y]) => box(0.2, h, w, wallMat(w, h), 0, y, z, wallXback));
  fadeWalls.push({ group: wallXback, axis: 'x', outward: -1 });
  // Фасад +X: простенки и балка над проёмом
  const facade = group(3.1, 0, 0, G);
  box(0.2, 3.7, 2.4, wallMat(2.4, 3.7), 0, 1.85, -3.0, facade);
  box(0.2, 3.7, 2.4, wallMat(2.4, 3.7), 0, 1.85, 3.0, facade);
  box(0.2, 1.0, 3.6, wallMat(3.6, 1.0), 0, 3.2, 0, facade);
  fadeWalls.push({ group: facade, axis: 'x', outward: +1 });

  // Тёмный нижний пояс по interior (у фасада — короче, не заходит в проём)
  [[8.6, -1.3, -4.18, 0], [8.6, -1.3, 4.18, 0], [8.4, -5.58, 0, 1], [2.4, 2.98, -3.0, 1], [2.4, 2.98, 3.0, 1]]
    .forEach(([len, x, z, rot]) => {
      const t = rot ? box(0.03, 0.95, len, M.plinth, x, 0.475, z, G) : box(len, 0.95, 0.03, M.plinth, x, 0.475, z, G);
      t.castShadow = false;
    });

  // Окно на стене -Z: рама, стекло, подоконник
  {
    const wf = group(-0.6, 1.7, -4.18, wallZback);
    const frame = mat('#d8d5cc', { roughness: 0.5 });
    box(1.7, 0.08, 0.1, frame, 0, 0.63, 0.02, wf); box(1.7, 0.08, 0.1, frame, 0, -0.63, 0.02, wf);
    box(0.08, 1.34, 0.1, frame, -0.81, 0, 0.02, wf); box(0.08, 1.34, 0.1, frame, 0.81, 0, 0.02, wf);
    box(0.05, 1.26, 0.06, frame, 0, 0, 0.03, wf); box(1.54, 0.05, 0.06, frame, 0, 0, 0.03, wf);
    const gl1 = mesh(new THREE.PlaneGeometry(0.76, 1.2), M.glass, -0.39, 0, 0.02, wf, false);
    const gl2 = mesh(new THREE.PlaneGeometry(0.76, 1.2), M.glass, 0.39, 0, 0.02, wf, false);
    gl1.rotation.y = Math.PI; gl2.rotation.y = Math.PI;
    box(1.78, 0.06, 0.16, mat('#c2beb2', { roughness: 0.6 }), 0, -0.68, 0.05, wf);
  }
  // Дверь-калитка на стене -X
  {
    const df = group(-5.58, 0, -2.075, wallXback);
    const frame = mat('#6f777d', { roughness: 0.5, metalness: 0.4 });
    box(0.08, 2.16, 0.07, frame, 0.01, 1.06, -0.52, df);
    box(0.08, 2.16, 0.07, frame, 0.01, 1.06, 0.52, df);
    box(0.08, 0.07, 1.04, frame, 0.01, 2.14, 0, df);
    const leaf = box(0.05, 2.05, 0.94, mat('#3d6aa8', { roughness: 0.4, metalness: 0.25 }), 0.01, 1.03, 0, df);
    leaf.castShadow = false;
    box(0.03, 0.2, 0.03, M.steel, 0.05, 1.02, 0.38, df); // ручка
    box(0.02, 0.5, 0.06, M.black, 0.045, 1.5, 0, df);    // накладка замка
  }

  /* ================== 2. ПОЛ И ПОТОЛОК ================== */
  {
    const fl = mesh(new THREE.PlaneGeometry(8.6, 8.4), M.floor, -1.3, 0, 0, G);
    fl.rotation.x = -Math.PI / 2;
    // тёмные масляные пятна — отдельные «декали»
    const stainTex = canvasTex(128, 128, (g, W, H) => {
      const gr = g.createRadialGradient(W / 2, H / 2, 4, W / 2, H / 2, W / 2 - 4);
      gr.addColorStop(0, 'rgba(38,36,32,0.5)'); gr.addColorStop(0.7, 'rgba(48,45,40,0.28)'); gr.addColorStop(1, 'rgba(48,45,40,0)');
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
    });
    const stainMat = mat('#000000', { map: stainTex, transparent: true, roughness: 0.25, depthWrite: false });
    const rnd = (() => { let a = 1234567; return () => { a = (a * 16807) % 2147483647; return a / 2147483647; }; })();
    for (let i = 0; i < 7; i++) {
      const s = 0.5 + rnd() * 1.1;
      const st = mesh(new THREE.PlaneGeometry(s, s * (0.6 + rnd() * 0.5)), stainMat,
        -4.6 + rnd() * 7.4, 0.012 + i * 0.0015, -3.4 + rnd() * 6.8, G, false);
      st.rotation.x = -Math.PI / 2; st.rotation.z = rnd() * 6.28;
    }
    // трап под машиной + жёлтая окантовка
    const grate = mesh(new THREE.PlaneGeometry(0.52, 0.52), mat('#ffffff', { map: texGrate, roughness: 0.7, metalness: 0.4 }), 0.55, 0.014, 0, G, false);
    grate.rotation.x = -Math.PI / 2;
    [[0.62, 0.05], [0.62, -0.05]].forEach(([dx, dz]) => box(0.72, 0.012, 0.05, M.yellow, 0.55 + dx * 0, 0.008, dz * 1.0 + (dz > 0 ? 0.30 : -0.30), G).castShadow = false);
    box(0.05, 0.012, 0.65, M.yellow, 0.55 - 0.31, 0.008, 0, G).castShadow = false;
    box(0.05, 0.012, 0.65, M.yellow, 0.55 + 0.31, 0.008, 0, G).castShadow = false;
    // разметка вокруг колонн подъёмника
    for (const sz of [1, -1]) {
      const mk = mesh(new THREE.PlaneGeometry(1.15, 1.15), mat('#ffffff', { map: texMark, transparent: true, roughness: 0.6, depthWrite: false }), 0, 0.013, sz * 1.5, G, false);
      mk.rotation.x = -Math.PI / 2; mk.rotation.z = 0.1 * sz;
    }
    // стык плит — продольная линия
    box(8.5, 0.006, 0.02, mat('#6d6f6d', { roughness: 0.8 }), -1.3, 0.006, 2.1, G).castShadow = false;
  }
  // Потолок + стальные балки
  {
    const ceil = mesh(new THREE.PlaneGeometry(8.6, 8.4), M.ceil, -1.3, 3.7, 0, G, false);
    ceil.rotation.x = Math.PI / 2; ceil.castShadow = false;
    const ibeam = (len, x, z, alongZ) => {
      const bg = group(x, 3.52, z, G);
      const mm = M.steelDark;
      if (alongZ) {
        box(0.03, 0.26, len, mm, 0, 0, 0, bg);
        box(0.15, 0.02, len, mm, 0, 0.13, 0, bg); box(0.15, 0.02, len, mm, 0, -0.13, 0, bg);
      } else {
        box(len, 0.26, 0.03, mm, 0, 0, 0, bg);
        box(len, 0.02, 0.15, mm, 0, 0.13, 0, bg); box(len, 0.02, 0.15, mm, 0, -0.13, 0, bg);
      }
      bg.traverse(o => { if (o.isMesh) o.castShadow = false; });
      return bg;
    };
    [-4.4, -2.2, 0, 2.2].forEach(x => ibeam(8.4, x, 0, true));
    ibeam(8.6, 0, -3.4, false); ibeam(8.6, 0, 3.4, false);
  }

  /* ================== 3. ДВУХСТОЕЧНЫЙ ПОДЪЁМНИК ================== */
  const columns = [];
  const lift = { carriages: [], arms: [], armData: [] };
  {
    for (const sz of [1, -1]) {
      const LG = group(0,0,0,G);
      columns.push({side:sz, group:LG});
      const z = sz * 1.5;
      // колонна, основание, анкеры
      box(0.5, 0.1, 0.62, M.steelDark, 0, 0.05, z, LG);
      rbox(0.26, 2.95, 0.36, 0.02, M.liftBlue, 0, 1.63, z, LG);
      box(0.3, 0.06, 0.4, mat('#1550a0', { roughness: 0.35 }), 0, 3.12, z, LG);
      for (const [ax, az] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) cyl(0.014, 0.014, 0.05, 8, M.steel, ax * 0.17, 0.11, z + az * 0.2, LG);
      // «ступень» профиля и шланги гидравлики
      box(0.3, 2.5, 0.05, mat('#1550a0', { roughness: 0.35 }), sz * -0.0, 1.55, z - sz * 0.185, LG).castShadow = false;
      tube([[0.14, 0.3, z + sz * 0.16], [0.15, 1.2, z + sz * 0.17], [0.13, 2.2, z + sz * 0.16], [0.14, 2.9, z + sz * 0.15]], 0.018, M.black, { parent: LG });
      // пульт на дальней колонне
      if (sz > 0) {
        const cb = rbox(0.16, 0.34, 0.1, 0.015, mat('#2b2e33', { roughness: 0.5 }), 0.14, 1.15, z - 0.24, LG);
        cyl(0.02, 0.02, 0.03, 10, mat('#3fae4a', { emissive: '#1d5a22', roughness: 0.3 }), 0.14, 1.25, z - 0.295, LG).rotation.x = Math.PI / 2;
        cyl(0.02, 0.02, 0.03, 10, mat('#c33', { emissive: '#5a1410', roughness: 0.3 }), 0.14, 1.17, z - 0.295, LG).rotation.x = Math.PI / 2;
        cb.castShadow = false;
      }
      // каретка (двигается по liftH)
      const car = group(0, 0.62, z - sz * 0.32, LG);
      rbox(0.3, 0.62, 0.28, 0.02, M.steel, 0, 0, 0, car);
      box(0.24, 0.08, 0.3, M.steelDark, 0, 0.36, 0, car);
      lift.carriages.push(car);
      // 2 руки на колонну: передняя (x+0.72) и задняя (x-0.72)
      for (const sx of [1, -1]) {
        const pivot = group(0, 0.18, z - sz * 0.32, LG); // шарнир на каретке; y двигается в update
        const work = Math.atan2(sz * 0.32, sx * 0.72);
        const fold = -sz * Math.PI / 2;
        const len = Math.hypot(0.72, 0.32);
        const armBar = box(len, 0.07, 0.09, M.steel, len / 2, 0, 0, pivot);
        box(len * 0.55, 0.045, 0.06, M.steelDark, len * 0.72, 0.055, 0, pivot);
        const pad = rbox(0.17, 0.05, 0.13, 0.01, M.steelDark, len - 0.02, 0.045, 0, pivot);
        cyl(0.062, 0.07, 0.03, 12, M.rubber, len - 0.02, 0.085, 0, pivot);
        cylX(0.028, 0.028, 0.2, 10, M.steelDark, 0, 0, 0, pivot); // ось шарнира
        lift.arms.push(pivot);
        lift.armData.push({ pivot, fold, work, sz, sx, z });
        pad.castShadow = true;
      }
    }
  }

  /* ================== 4. СЕКЦИОННЫЕ ВОРОТА ================== */
  const door = { group: null, panels: [] };
  {
    const DG = group(0, 0, 0, G);
    door.group = DG;
    const ph = 2.7 / 4, px = 2.97;
    // траектория: вертикаль у проёма -> дуга -> горизонт под потолком
    const R = .55, bend = GARAGE.doorH, end = bend + Math.PI * R / 2;
    door.point = (d) => {
      if (d <= bend) return new THREE.Vector2(px, d);
      if (d >= end) return new THREE.Vector2(px - R - (d - end), bend + R);
      const a = (d - bend) / R;
      return new THREE.Vector2(px - R + R * Math.cos(a), bend + R * Math.sin(a));
    };
    door.travel = end;
    door.height = ph;
    const panelTex = texPanel.clone(); panelTex.needsUpdate = true;
    for (let i = 0; i < 4; i++) {
      const pg = group(0, 0, 0, DG);
      const pm = rbox(0.07, ph - 0.006, 3.56, 0.015, M.panel, 0, 0, 0, pg);
      pm.material = mat('#ffffff', { map: panelTex, roughness: 0.55 });
      if (i === 3) { // верхняя панель — со «стеклами»
        for (const s of [1, -1]) {
          box(0.082, 0.4, 1.25, mat('#d8d5cc', { roughness: 0.5 }), 0, 0.05, s * 0.85, pg);
          box(0.09, 0.34, 1.15, M.darkGlass, 0, 0.05, s * 0.85, pg).castShadow = false;
        }
      }
      if (i === 0) { // ручка и накладка на нижней панели
        box(0.05, 0.05, 0.34, M.steelDark, -0.05, 0.08, 0, pg);
        box(0.035, 0.14, 0.09, M.black, -0.045, 0.08, 0, pg);
        box(0.02, 0.09, 3.5, M.rubber, -0.045, -0.3, 0, pg);
      }
      door.panels.push(pg);
    }

    // рама проёма
    const fr = mat('#cfd2cc', { roughness: 0.5, metalness: 0.3 });
    box(0.14, 2.8, 0.09, fr, 2.94, 1.35, -1.845, DG);
    box(0.14, 2.8, 0.09, fr, 2.94, 1.35, 1.845, DG);
    box(0.14, 0.12, 3.78, fr, 2.94, 2.76, 0, DG);
    // направляющие: вертикаль + горизонталь
    for (const s of [1, -1]) {
      box(0.09, 2.7, 0.07, M.steel, 2.97, 1.4, s * 1.83, DG);
      box(3.3, 0.07, 0.09, M.steel, 0.8, 3.25, s * 1.83, DG);
      box(0.35, 0.06, 0.09, M.steel, 2.42, 3.25, s * 1.83, DG); // уголок
      box(0.05, 0.35, 0.05, M.steel, 0.8, 3.52, s * 1.83, DG);  // подвес к потолку
    }
    // вал с пружинами
    cylZ(0.055, 0.055, 3.9, 14, M.steel, 2.66, 3.52, 0, DG);
    box(0.3, 0.24, 0.06, M.steelDark, 2.99, 3.52, 0, DG);
    for (const s of [1, -1]) {
      const pts = [];
      for (let k = 0; k <= 60; k++) {
        const a = k / 60 * Math.PI * 2 * 6, zz = s * (0.32 + k / 60 * 0.42);
        pts.push([2.66 + Math.cos(a) * 0.075, 3.52 + Math.sin(a) * 0.075, zz]);
      }
      tube(pts, 0.013, mat('#3a3f45', { roughness: 0.4, metalness: 0.8 }), { parent: DG, radial: 6, seg: 70 });
      cylZ(0.1, 0.1, 0.07, 14, M.steelDark, 2.66, 3.52, s * 1.92, DG); // барабан
    }
  }

  /* ================== 5. ОБОРУДОВАНИЕ ================== */
  const eq = group(0, 0, 0, G);
  // --- верстак с тисками (у стены -X) ---
  {
    const B = group(-5.22, 0, 3.0, eq);
    box(0.66, 0.06, 2.0, M.wood, 0, 0.92, 0, B);                    // столешница
    box(0.62, 0.05, 1.8, M.woodDark, 0, 0.3, 0, B);                 // нижняя полка
    for (const sz of [1, -1]) { box(0.6, 0.06, 0.06, M.steelDark, 0, 0.62, sz * 0.95, B); }
    for (const [zz, xx] of [[0.95, 1], [0.95, -1], [-0.95, 1], [-0.95, -1]]) box(0.06, 0.9, 0.06, M.steelDark, xx * 0.27, 0.45, zz, B);
    box(0.6, 0.36, 1.7, mat('#3c4650', { roughness: 0.6, metalness: 0.3 }), 0, 0.63, 0, B); // ящики
    for (let i = 0; i < 3; i++) box(0.52, 0.02, 0.03, M.steel, 0.2, 0.52 + i * 0.11, 0, B);
    // тиски
    const vice = group(-0.1, 0.98, 0.55, B);
    box(0.16, 0.1, 0.24, M.steelDark, 0, 0.05, 0, vice);
    box(0.1, 0.16, 0.06, M.steelDark, -0.1, 0.18, 0.08, vice); box(0.1, 0.16, 0.06, M.steelDark, -0.1, 0.18, -0.08, vice);
    cylX(0.014, 0.014, 0.3, 8, M.steel, 0.05, 0.16, 0, vice);
    cyl(0.02, 0.02, 0.02, 10, M.black, 0.2, 0.16, 0, vice).rotation.z = Math.PI / 2;
    // предметы на столе
    box(0.12, 0.14, 0.12, M.cardboard, 0.1, 1.02, -0.5, B);
    cyl(0.035, 0.035, 0.16, 10, mat('#d2452e', { roughness: 0.4 }), -0.05, 1.03, -0.75, B); // баллончик
    cyl(0.05, 0.06, 0.08, 10, M.steel, 0.15, 0.99, 0.3, B);
  }
  // --- перфопанель над верстаком ---
  {
    const pb = mesh(new THREE.PlaneGeometry(1.9, 1.18), mat('#ffffff', { map: texPeg, roughness: 0.65, metalness: 0.25 }), -5.57, 2.1, 3.0, eq, false);
    pb.rotation.y = Math.PI / 2;
    // пара объёмных ключей для глубины
    for (const [zz, len] of [[2.6, 0.34], [3.3, 0.28]]) {
      const wr = group(-5.5, 2.15, zz, eq);
      box(0.03, 0.03, len, M.steel, 0, 0, 0, wr);
      cylZ(0.05, 0.05, 0.03, 12, M.steel, 0, 0, -len / 2 + 0.02, wr);
      cylZ(0.042, 0.042, 0.03, 12, M.steel, 0, 0, len / 2 - 0.02, wr);
    }
  }
  // --- красный инструментальный шкаф, 7 ящиков (у стены +Z) ---
  {
    const C = group(-1.7, 0, 3.9, eq);
    rbox(1.0, 0.9, 0.62, 0.02, M.red, 0, 0.47, 0, C);
    box(1.04, 0.05, 0.66, M.steelDark, 0, 0.94, 0, C); // столешка
    const hs = [0.10, 0.13, 0.13, 0.13, 0.16, 0.16, 0.22]; // 7 ящиков снизу вверх
    let y = 0.06;
    hs.forEach(h => {
      const fr = box(0.92, h - 0.015, 0.03, mat('#a01c14', { roughness: 0.42 }), 0, y + h / 2, -0.325, C);
      box(0.3, 0.025, 0.02, M.steel, 0, y + h / 2, -0.345, C);
      box(0.86, 0.015, 0.012, M.steel, 0, y + h - 0.008, -0.332, C);
      y += h;
    });
    // ручка сверху и колёса
    box(0.5, 0.03, 0.03, M.red, 0, 1.0, -0.28, C);
    for (const [xx, zz] of [[-0.4, -0.22], [0.4, -0.22], [-0.4, 0.22], [0.4, 0.22]]) cyl(0.04, 0.04, 0.03, 10, M.black, xx, 0.045, zz, C).rotation.x = Math.PI / 2;
    // предметы сверху
    cyl(0.035, 0.035, 0.15, 10, mat('#2f66b9', { roughness: 0.4 }), -0.3, 1.05, 0.05, C);
    box(0.2, 0.06, 0.14, M.rubber, 0.25, 1.0, -0.05, C);
    cyl(0.012, 0.012, 0.3, 6, M.steel, 0.1, 1.02, 0.15, C).rotation.z = 1.2;
  }
  // --- стеллаж с коробками (у стены -Z) ---
  {
    const S = group(-3.7, 0, -3.93, eq);
    for (const xx of [1, -1]) for (const zz of [1, -1]) cyl(0.03, 0.03, 1.9, 8, M.steel, xx * 1.05, 0.95, zz * 0.2, S);
    [0.35, 0.95, 1.55].forEach(y => box(2.2, 0.05, 0.5, M.woodDark, 0, y, 0, S));
    // коробки с брендами
    const put = (x, y, z, w, h, d, label, color) => {
      const b = box(w, h, d, M.cardboard, x, y + h / 2, z, S);
      if (label) { const lb = boxLabel(label, color); lb.position.set(x, y + h * 0.62, z + d / 2 + 0.006); S.add(lb); }
      return b;
    };
    put(-0.75, 0.375, 0.05, 0.5, 0.34, 0.38, 'MANN', '#1d4f9e');
    put(-0.15, 0.375, -0.02, 0.42, 0.3, 0.34, 'BOSCH', '#b32017');
    put(0.4, 0.375, 0.04, 0.36, 0.28, 0.36, 'FILTRON', '#2f7d3c');
    put(-0.55, 0.975, 0.03, 0.6, 0.3, 0.4, 'MANN', '#1d4f9e');
    put(0.25, 0.975, -0.04, 0.44, 0.34, 0.36);
    put(0.05, 1.575, 0.02, 0.5, 0.3, 0.38, 'FILTRON', '#2f7d3c');
    put(-0.5, 1.575, -0.03, 0.34, 0.26, 0.34);
  }
  // --- канистры масла, 6 шт (у стеллажа) ---
  {
    const brands = [
      ['Castrol', '#d8b34a', '#caa02c', '#1a3a1c'],
      ['Mobil', '#c9ccd1', '#b8bcc2', '#b32017'],
      ['Liqui Moly', '#2b4d9e', '#1d3a80', '#c8102e'],
      ['Motul', '#b32017', '#9c1a12', '#f2d54a'],
      ['Castrol', '#d8b34a', '#caa02c', '#1a3a1c'],
      ['Liqui Moly', '#2b4d9e', '#1d3a80', '#c8102e'],
    ];
    const spots = [[-2.35, -3.62, 0.3], [-2.1, -3.45, -0.4], [-1.85, -3.6, 0.8], [-1.62, -3.38, -0.2], [-2.5, -3.35, -0.9], [-1.4, -3.55, 1.3]];
    brands.forEach(([name, c1, c2, acc], i) => {
      const [x, z, ry] = spots[i];
      const can = group(x, 0, z, eq);
      const body = lathe([[0.052, 0], [0.085, 0.015], [0.085, 0.17], [0.06, 0.2], [0.034, 0.215], [0.034, 0.24]], 16, mat(c1, { roughness: 0.35, metalness: 0.1 }), 0, 0, 0, can);
      body.material = mat(c2, { roughness: 0.35 });
      const lab = cyl(0.0855, 0.0855, 0.13, 16, mat('#ffffff', { map: oilLabelTex(c1, c2, name, acc), roughness: 0.4 }), 0, 0.095, 0, can);
      lab.castShadow = false;
      cyl(0.02, 0.02, 0.05, 8, mat('#d9d9d2', { roughness: 0.4 }), 0.028, 0.26, 0, can); // носик-крышка
    });
  }
  // --- бочка отработки с воронкой ---
  {
    const B = group(0.5, 0, -3.72, eq);
    const drum = lathe([[0.27, 0.02], [0.29, 0.05], [0.29, 0.82], [0.27, 0.86], [0.24, 0.88]], 20, mat('#4a6a8a', { roughness: 0.5, metalness: 0.3 }), 0, 0, 0, B);
    cyl(0.288, 0.288, 0.03, 20, mat('#3e5a76', { roughness: 0.5 }), 0, 0.28, 0, B).castShadow = false;
    cyl(0.288, 0.288, 0.03, 20, mat('#3e5a76', { roughness: 0.5 }), 0, 0.6, 0, B).castShadow = false;
    const fun = lathe([[0.16, 0.3], [0.155, 0.26], [0.035, 0.12], [0.035, 0.02]], 16, mat('#c23a28', { roughness: 0.45 }), 0, 0.88, 0, B);
    // грязные следы у бочки
  }
  // --- штабель шин + одна у стены ---
  const tireGeo = (() => {
    const s = new THREE.Shape(); s.absarc(0, 0, 0.31, 0, Math.PI * 2, false);
    const h = new THREE.Path(); h.absarc(0, 0, 0.185, 0, Math.PI * 2, true);
    s.holes.push(h);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.15, bevelEnabled: true, bevelThickness: 0.045, bevelSize: 0.04, bevelSegments: 3, curveSegments: 22 });
    g.rotateX(-Math.PI / 2);
    return g;
  })();
  {
    const tm = mat('#232527', { roughness: 0.94 });
    for (let i = 0; i < 4; i++) { const t = mesh(tireGeo, tm, -4.95, 0.11 + i * 0.2, -3.0, eq); t.rotation.y = i * 0.5; }
    const lean = mesh(tireGeo, tm, 1.55, 0.32, -4.02, eq);
    lean.rotation.set(-1.25, 0, 0.08); // прислонена к стене -Z
  }
  // --- упоры колёс ---
  for (const sz of [1, -1]) {
    const shape = polygon([[-0.16, 0], [0.16, 0], [0.1, 0.1], [-0.1, 0.1]]);
    const ch = extrudeMeshZ(shape, 0.16, M.yellow, { bevel: 0.015, x: 0.7, y: 0.05, z: sz * 1.32, parent: eq });
    ch.rotation.y = Math.PI / 2;
  }
  // --- компрессор (угол у фасада) ---
  {
    const K = group(2.35, 0, -3.55, eq);
    const tank = cylX(0.2, 0.2, 0.75, 18, M.red, 0, 0.42, 0, K);
    cylX(0.06, 0.06, 0.14, 12, M.red, 0.36, 0.42, 0, K); cylX(0.06, 0.06, 0.14, 12, M.red, -0.36, 0.42, 0, K);
    cyl(0.13, 0.13, 0.26, 14, M.black, -0.1, 0.68, 0, K);
    cyl(0.05, 0.05, 0.2, 10, M.steelDark, 0.12, 0.7, 0, K);
    box(0.16, 0.12, 0.1, mat('#2b2e33', { roughness: 0.5 }), 0.3, 0.68, 0, K);
    for (const xx of [1, -1]) { const w = cyl(0.08, 0.08, 0.04, 12, M.rubber, xx * 0.22, 0.08, 0.16, K); w.rotation.x = Math.PI / 2; }
    box(0.05, 0.18, 0.05, M.steelDark, -0.28, 0.09, -0.14, K); box(0.05, 0.18, 0.05, M.steelDark, 0.28, 0.09, -0.14, K);
    cyl(0.02, 0.02, 0.05, 8, M.steel, 0, 0.42, 0.21, K).rotation.x = Math.PI / 2; // штуцер
  }
  // --- катушка с пневмошлангом (на фасаде изнутри) + шланг к компрессору ---
  {
    const R = group(2.94, 1.7, -2.5, eq);
    box(0.05, 0.4, 0.16, M.steelDark, 0.05, 0, 0, R);
    const drum = cylX(0.16, 0.16, 0.22, 16, M.black, 0, 0, 0, R);
    cylX(0.17, 0.17, 0.02, 16, M.red, 0.09, 0, 0, R); cylX(0.17, 0.17, 0.02, 16, M.red, -0.09, 0, 0, R);
    const hosePts = [[2.88, 1.7, -2.42], [2.8, 1.2, -2.8], [2.7, 0.35, -3.15], [2.55, 0.25, -3.4], [2.42, 0.3, -3.5]];
    tube(hosePts, 0.014, M.black, { parent: eq, radial: 8 });
  }
  // --- огнетушитель (у фасада, у ворот) ---
  {
    const F = group(3.02, 1.15, 2.35, eq);
    cyl(0.07, 0.075, 0.42, 14, M.red, 0, 0.21, 0, F);
    cyl(0.03, 0.05, 0.06, 10, M.black, 0, 0.46, 0, F);
    box(0.1, 0.03, 0.03, M.black, 0.02, 0.5, 0, F);
    tube([[0, 0.44, 0], [0.05, 0.3, 0.02], [0.06, 0.12, 0.02]], 0.011, M.black, { parent: F, radial: 6 });
    box(0.02, 0.12, 0.08, M.steelDark, 0.045, 0.3, 0, F);
  }
  // --- ведро с опилками ---
  {
    const V = group(-3.15, 0, 3.6, eq);
    lathe([[0.12, 0], [0.15, 0.02], [0.155, 0.26], [0.165, 0.27]], 16, mat('#9aa0a6', { roughness: 0.4, metalness: 0.5 }), 0, 0, 0, V);
    lathe([[0.1, 0.14], [0.14, 0.2], [0.15, 0.235]], 16, mat('#c9a35e', { roughness: 0.95 }), 0, 0.01, 0, V).castShadow = false;
    torus(0.16, 0.012, M.steel, 0, 0.3, 0, V, 0);
  }
  // --- метла у угла ---
  {
    const Br = group(-5.42, 0, -3.25, eq);
    Br.rotation.z = -0.16; Br.rotation.y = 0.5;
    cyl(0.016, 0.02, 1.3, 8, M.wood, 0, 0.75, 0, Br);
    box(0.3, 0.06, 0.08, mat('#2b4d9e', { roughness: 0.6 }), 0, 0.12, 0, Br);
    box(0.28, 0.16, 0.07, mat('#d8b34a', { roughness: 0.95 }), 0, 0.03, 0, Br);
  }
  // --- часы (стена -X) ---
  let clockMinute = null;
  {
    const CL = group(-5.56, 2.85, 0.7, eq);
    const rim = torus(0.24, 0.025, M.black, 0, 0, 0, CL, 0); rim.rotation.y = Math.PI / 2;
    const face = mesh(new THREE.PlaneGeometry(0.46, 0.46), mat('#ffffff', { map: canvasTex(128, 128, drawClock), roughness: 0.5 }), -0.012, 0, 0, CL, false);
    face.rotation.y = Math.PI / 2;
    const hh = box(0.015, 0.02, 0.16, M.black, -0.03, 0.04, 0, CL); hh.rotation.x = 1.1;
    const mh = box(0.012, 0.02, 0.22, M.black, -0.035, 0, 0, CL); mh.rotation.x = -0.6;
    clockMinute = mh;
    cyl(0.02, 0.02, 0.02, 10, M.red, -0.045, 0, 0, CL).rotation.z = Math.PI / 2;
  }
  // --- плакат «MOTORWERK» (стена -Z) ---
  {
    const texP = canvasTex(320, 440, drawPoster);
    const p = mesh(new THREE.PlaneGeometry(0.85, 1.17), mat('#ffffff', { map: texP, roughness: 0.7 }), 1.9, 2.0, -4.08, eq, false);
    box(0.9, 1.22, 0.02, mat('#2b2e33', { roughness: 0.5 }), 1.9, 2.0, -4.1, eq);
  }
  // --- ящик с инструментом у подъёмника ---
  {
    const TB = group(-1.9, 0, 1.9, eq);
    rbox(0.42, 0.2, 0.22, 0.02, M.red, 0, 0.1, 0, TB);
    box(0.4, 0.02, 0.06, M.steel, 0, 0.2, 0, TB);
    box(0.34, 0.03, 0.16, M.steel, 0, 0.05, 0, TB);
  }

  /* ================== 6. СВЕТ ================== */
  const fixMat = mat('#eef2f8', { emissive: '#dfe8ff', emissiveIntensity: 2.4, roughness: 0.4 });
  const lampMat = mat('#fff3d6', { emissive: '#ffe9b8', emissiveIntensity: 1.6, roughness: 0.4 });
  const fixtures = [];
  for (const sz of [1, -1]) for (const x of [-4.3, -2.5, -0.7, 1.1]) {
    const F = group(x, 3.52, sz * 2.05, G);
    rbox(1.5, 0.06, 0.17, 0.015, mat('#c9ccd1', { roughness: 0.5, metalness: 0.4 }), 0, 0.02, 0, F);
    const tubeM = box(1.4, 0.02, 0.1, fixMat, 0, -0.02, 0, F);
    tubeM.castShadow = false;
    fixtures.push(tubeM);
    cyl(0.006, 0.006, 0.14, 4, M.steelDark, -0.5, 0.11, 0, F).castShadow = false;
    cyl(0.006, 0.006, 0.14, 4, M.steelDark, 0.5, 0.11, 0, F).castShadow = false;
  }
  const pLights = [
    new THREE.PointLight(0xeaf2ff, 55, 12, 2),
    new THREE.PointLight(0xeaf2ff, 55, 12, 2),
    new THREE.PointLight(0xeaf2ff, 50, 12, 2),
  ];
  place(pLights[0], -3.2, 3.35, -1.6, 0, 0, 0); G.add(pLights[0]);
  place(pLights[1], -3.2, 3.35, 1.6, 0, 0, 0); G.add(pLights[1]);
  place(pLights[2], 1.5, 3.35, 0, 0, 0, 0); G.add(pLights[2]);
  const spot = new THREE.SpotLight(0xf2f6ff, 70, 10, 0.85, 0.5, 2);
  spot.position.set(0.4, 3.6, 0);
  spot.castShadow = true;
  spot.shadow.mapSize.set(1024, 1024);
  spot.shadow.bias = -0.0004;
  G.add(spot); G.add(spot.target); spot.target.position.set(0, 0.8, 0);
  let lightsOn = true;

  /* ================== 7. НАРУЖНОСТЬ ================== */
  {
    // вывеска
    box(0.07, 0.72, 3.3, mat('#17335e', { roughness: 0.5 }), 3.21, 3.2, 0, G);
    const sign = labelMesh('BAYERN GARAGE', 3.1, 0.58, { bg: '#17335e', color: '#f2f4f8', size: 110, tw: 1024, th: 192, rough: 0.4, metal: 0.1 });
    sign.rotation.y = Math.PI / 2; sign.position.set(3.26, 3.2, 0); G.add(sign);
    // настенные светильники у ворот
    const lamps = [];
    for (const s of [1, -1]) {
      const L = box(0.1, 0.16, 0.28, lampMat, 3.22, 2.85, s * 2.35, G);
      box(0.14, 0.2, 0.34, mat('#3a3f45', { roughness: 0.5 }), 3.13, 2.85, s * 2.35, G);
      lamps.push(L);
    }
    // скатная крыша
    const eavesY = 3.95, ridgeY = 5.25, halfZ = 4.75;
    const slope = Math.atan2(ridgeY - eavesY, halfZ);
    for (const s of [1, -1]) {
      const r = box(9.9, 0.1, 4.95, M.roof, -1.35, (eavesY + ridgeY) / 2, s * halfZ / 2, G);
      r.rotation.x = s * slope; r.castShadow = true;
    }
    // конёк и ветровые доски
    box(9.9, 0.09, 0.18, mat('#6e3026', { roughness: 0.8 }), -1.35, ridgeY + 0.03, 0, G);
    for (const s of [1, -1]) {
      box(9.9, 0.16, 0.05, mat('#e2ded2', { roughness: 0.7 }), -1.35, eavesY + 0.02, s * (halfZ + 0.02), G);
    }
    // фронтоны
    const gableShape = polygon([[-halfZ, 0], [halfZ, 0], [0, ridgeY - 3.7]]);
    for (const x of [-5.7, 3.3]) {
      const gb = extrudeMeshZ(gableShape, 0.2, mat('#d9d5c8', { roughness: 0.9 }), { bevel: 0.01, x, y: 3.7, z: 0, parent: G });
      gb.rotation.y = Math.PI / 2;
    }
    // труба
    const chim = group(-3.4, 0, -1.5, G);
    box(0.52, 1.6, 0.52, mat('#9c5a48', { roughness: 0.9 }), 0, 4.6, 0, chim);
    box(0.62, 0.1, 0.62, mat('#7d453a', { roughness: 0.9 }), 0, 5.42, 0, chim);
    box(0.4, 0.12, 0.4, mat('#3a3f45', { roughness: 0.7 }), 0, 5.5, 0, chim);
    // водосток по углу
    const dp = group(-5.88, 0, 4.42, G);
    cyl(0.05, 0.05, 3.9, 10, mat('#d5d5cd', { roughness: 0.5, metalness: 0.3 }), 0, 1.95, 0, dp);
    cyl(0.05, 0.05, 0.5, 10, mat('#d5d5cd', { roughness: 0.5, metalness: 0.3 }), 0.12, 3.98, -0.12, dp).rotation.z = Math.PI / 2;
    for (const y of [1.0, 2.6]) torus(0.06, 0.014, mat('#b9b9b0', { roughness: 0.6 }), 0, y, 0, dp, 0);
    // бетонный апроник перед воротами
    const aprTex = canvasTex(256, 256, drawFloor);
    aprTex.wrapS = aprTex.wrapT = THREE.RepeatWrapping; aprTex.repeat.set(3, 3);
    const apr = box(4.0, 0.07, 8.0, mat('#ffffff', { map: aprTex, roughness: 0.7 }), 5.2, 0.0, 0, G);
    apr.receiveShadow = true;
    // порог под воротами
    box(0.25, 0.05, 3.7, M.steel, 2.95, 0.025, 0, G);
  }

  /* ================== ОБНОВЛЕНИЕ / API ================== */
  // Подъёмник: площадки на 0.20 + h; руки: при 0 убраны вдоль колонн, при подъёме — под машину.
  function applyLift() {
    const h = liftH;
    const e = smoothstep(clamp(h / 0.3, 0, 1));
    for (const c of lift.carriages) c.position.y = 0.62 + h;
    for (const a of lift.arms) a.position.y = 0.2 + h - 0.02;
    for (const d of lift.armData) d.pivot.rotation.y = lerp(d.fold, d.work, e);
  }
  function applyDoor() {
    if (door.last === doorT) return;
    door.last = doorT;
    let d = doorT * door.travel;
    let a = door.point(d);
    for (const pg of door.panels) {
      // Шарниры соседних секций совпадают. На дуге длина хорды равна высоте секции.
      let lo = d + door.height, hi = lo + .15;
      for (let i=0; i<14; i++) {
        const mid = (lo + hi) / 2;
        if (door.point(mid).distanceTo(a) < door.height) lo = mid;
        else hi = mid;
      }
      d = lo;
      const b = door.point(d);
      pg.position.set((a.x+b.x)/2, (a.y+b.y)/2, 0);
      pg.rotation.z = Math.atan2(a.x-b.x, b.y-a.y);
      a = b;
    }
  }
  let doorT = 0, doorTarget = 0, liftH = 0, liftTarget = 0;

  const api = {
    setView(position) {
      // В режиме осмотра убираем только ближнюю стойку, перекрывающую машину.
      for (const column of columns) column.group.visible = !position || position.z*column.side < 1.12;
      // стены растворяются, когда камера подходит вплотную или выходит наружу:
      // свободный облёт гаража без «уголка» и стен перед носом
      if (!position) for (const w of fadeWalls) setFade(w, 1);
      else for (const w of fadeWalls) {
        const d = (position[w.axis] - w.group.position[w.axis]) * w.outward;   // + = камера снаружи стены
        setFade(w, clamp((0.35 - d) / 0.9, 0.1, 1));   // ближе к стене — прозрачнее, снаружи — прозрачна
      }
    },
    setDoor(t) { doorTarget = clamp(t, 0, 1); },
    get doorT() { return doorT; },
    get clearance() { return door.point(doorT * door.travel).y; },
    setLift(h) { liftTarget = clamp(h, 0, 1.25); },
    get liftH() { return liftH; },
    setLights(on) {
      lightsOn = on;
      pLights.forEach(l => { l.intensity = on ? (l === pLights[2] ? 50 : 55) : 0; });
      spot.intensity = on ? 70 : 0;
      fixMat.emissiveIntensity = on ? 2.4 : 0.05;
      lampMat.emissiveIntensity = on ? 1.6 : 0;
    },
    update(dt, time) {
      // плавное движение
      const dRate = 0.22, lRate = 0.5;
      doorT += clamp(doorTarget - doorT, -dRate * dt, dRate * dt);
      liftH += clamp(liftTarget - liftH, -lRate * dt, lRate * dt);
      applyDoor(); applyLift();
      if (clockMinute) clockMinute.rotation.x = -time * 0.01;
    },
  };
  applyDoor(); applyLift();
  return { group: G, api };
}
