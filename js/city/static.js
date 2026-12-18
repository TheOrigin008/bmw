// js/city/static.js — индекс статических препятствий на сетке 16 м: стены зданий, заборы,
// столбы, деревья, опоры мостов, стены гаража. Формат фигур — тот, что понимает js/vehicle.js:
//   { kind: 'seg', ax, az, bx, bz, y0, y1, t }  вертикальный отрезок стены (XZ), полутолщина t
//   { kind: 'box', min: [x, y, z], max: [x, y, z] }  параллелепипед
//   { kind: 'cyl', x, z, y0, y1, r }           вертикальный цилиндр
export function createStaticIndex(cell = 16) {
  const cells = new Map();
  let count = 0, stamp = 1;
  const key = (cx, cz) => (cx + 32768) * 65536 + (cz + 32768);
  function bounds(s) {
    if (s.kind === 'seg') { const t = s.t || 0.1; return [Math.min(s.ax, s.bx) - t, Math.min(s.az, s.bz) - t, Math.max(s.ax, s.bx) + t, Math.max(s.az, s.bz) + t]; }
    if (s.kind === 'box') return [s.min[0], s.min[2], s.max[0], s.max[2]];
    return [s.x - s.r, s.z - s.r, s.x + s.r, s.z + s.r];
  }
  const api = {
    get size() { return count; },
    cell,
    /** зарегистрировать фигуру; возвращает её же (с полем _keys для снятия) */
    add(shape) {
      const [x0, z0, x1, z1] = bounds(shape);
      const keys = [];
      for (let cx = Math.floor(x0 / cell); cx <= Math.floor(x1 / cell); cx++)
        for (let cz = Math.floor(z0 / cell); cz <= Math.floor(z1 / cell); cz++) {
          const k = key(cx, cz);
          let a = cells.get(k);
          if (!a) cells.set(k, a = []);
          a.push(shape); keys.push(k);
        }
      shape._keys = keys; count++;
      return shape;
    },
    remove(shape) {
      if (!shape || !shape._keys) return;
      for (const k of shape._keys) { const a = cells.get(k); if (!a) continue; const i = a.indexOf(shape); if (i >= 0) a.splice(i, 1); }
      shape._keys = null; count--;
    },
    /** все фигуры, задевающие квадрат [x−r, x+r]²; массив переиспользуется — не хранить */
    query(x, z, r) {
      const out = api._out; out.length = 0;
      const st = ++stamp;
      for (let cx = Math.floor((x - r) / cell); cx <= Math.floor((x + r) / cell); cx++)
        for (let cz = Math.floor((z - r) / cell); cz <= Math.floor((z + r) / cell); cz++) {
          const a = cells.get(key(cx, cz));
          if (!a) continue;
          for (let i = 0; i < a.length; i++) { const s = a[i]; if (s._q !== st) { s._q = st; out.push(s); } }
        }
      return out;
    },
    _out: [],
  };
  return api;
}

/** Стены гаража и ворота как фигуры (те же размеры, что GAR в driving.js) */
export function garageShapes(GAR) {
  const w = GAR.wall, y1 = 3.4;
  const boxes = [
    [GAR.minX - w, GAR.minX, GAR.minZ - w, GAR.maxZ + w],              // задняя
    [GAR.minX - w, GAR.maxX + w, GAR.maxZ, GAR.maxZ + w],              // стена +Z
    [GAR.minX - w, GAR.maxX + w, GAR.minZ - w, GAR.minZ],              // стена −Z
    [GAR.maxX, GAR.maxX + w, GAR.minZ, -GAR.gateHalf],                 // простенок слева от ворот
    [GAR.maxX, GAR.maxX + w, GAR.gateHalf, GAR.maxZ],                  // простенок справа
  ].map((b) => ({ kind: 'box', min: [b[0], -1, b[2]], max: [b[1], y1, b[3]] }));
  const gate = { kind: 'box', min: [GAR.maxX, -1, -GAR.gateHalf], max: [GAR.maxX + w, GAR.gateH, GAR.gateHalf] };
  return { boxes, gate };
}
