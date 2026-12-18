// js/city/heightfield.js — растры карты: рельеф (height.png, 16 бит в каналах R и G) и тип
// местности (cover.png, класс в R). Отсюда физика и меши берут одну и ту же высоту.
//
// grid:  узлы (i, j) в точках x0 + i·step, z0 + j·step, i ∈ [0, nx], j ∈ [0, nz]
// cover: ячейка (i, j) — квадрат [x0 + i·step, x0 + (i+1)·step) × то же по z
import { smoothstep } from '../util.js';

/** Катмалл-Ром по четырём узлам */
function cr(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (3 * p1 - p0 - 3 * p2 + p3) * t3);
}

export function createHeightfield() {
  const H = {
    x0: 0, z0: 0, nx: 0, nz: 0, step: 12,
    cx0: 0, cz0: 0, cnx: 0, cnz: 0, cstep: 6,
    h: null,       // Float32Array высот, (nx+1)·(nz+1), метров (пол гаража = 0)
    cover: null,   // Uint8Array классов COVER, cnx·cnz
    flat: false,

    setup(manifest) {
      const g = manifest.grid, c = manifest.cover;
      Object.assign(H, { x0: g.x0, z0: g.z0, nx: g.nx, nz: g.nz, step: g.step, cx0: c.x0, cz0: c.z0, cnx: c.nx, cnz: c.nz, cstep: c.step, flat: !!manifest.flat });
      H.h = new Float32Array((g.nx + 1) * (g.nz + 1));
      H.cover = new Uint8Array(c.nx * c.nz);
      return H;
    },

    /** высоты из декодированного растра: value = R·256 + G, высота = value·hScale − hOff */
    decodeHeights(rgba, width, height, hScale, hOff, stride = 4) {
      const nx1 = H.nx + 1, nz1 = H.nz + 1;
      if (width !== nx1 || height !== nz1) throw new Error(`height.png ${width}×${height}, ожидалось ${nx1}×${nz1}`);
      const h = H.h;
      for (let j = 0; j < nz1; j++) for (let i = 0; i < nx1; i++) {
        const k = (j * width + i) * stride;
        h[j * nx1 + i] = (rgba[k] * 256 + rgba[k + 1]) * hScale - hOff;
      }
    },
    setHeights(float32) { H.h.set(float32); },

    /** класс местности из растра (R) */
    decodeCover(rgba, width, height, stride = 4) {
      if (width !== H.cnx || height !== H.cnz) throw new Error(`cover.png ${width}×${height}, ожидалось ${H.cnx}×${H.cnz}`);
      for (let k = 0, n = width * height; k < n; k++) H.cover[k] = rgba[k * stride];
    },
    setCover(uint8) { H.cover.set(uint8); },

    /** высота узла с клампом на краях */
    node(i, j) {
      const nx1 = H.nx + 1;
      i = i < 0 ? 0 : i > H.nx ? H.nx : i;
      j = j < 0 ? 0 : j > H.nz ? H.nz : j;
      return H.h[j * nx1 + i];
    },

    /** рельеф в произвольной точке: бикубический Катмалл-Ром (гладкие склоны — подвеске и камере приятно) */
    at(x, z) {
      if (!H.h) return 0;
      if (H.flat) return 0;
      const fx = (x - H.x0) / H.step, fz = (z - H.z0) / H.step;
      let i = Math.floor(fx), j = Math.floor(fz);
      // у краёв остаёмся в крайней ячейке — экстраполяция Катмалл-Рома туда-сюда безопасна
      if (i < 1) i = 1; else if (i > H.nx - 2) i = H.nx - 2;
      if (j < 1) j = 1; else if (j > H.nz - 2) j = H.nz - 2;
      const tx = fx - i, tz = fz - j;
      const nx1 = H.nx + 1, h = H.h, b = j * nx1 + i;
      const r0 = cr(h[b - nx1 - 1], h[b - nx1], h[b - nx1 + 1], h[b - nx1 + 2], tx);
      const r1 = cr(h[b - 1], h[b], h[b + 1], h[b + 2], tx);
      const r2 = cr(h[b + nx1 - 1], h[b + nx1], h[b + nx1 + 1], h[b + nx1 + 2], tx);
      const r3 = cr(h[b + 2 * nx1 - 1], h[b + 2 * nx1], h[b + 2 * nx1 + 1], h[b + 2 * nx1 + 2], tx);
      return cr(r0, r1, r2, r3, tz);
    },

    /** класс местности в точке (0, если растр не загружен) */
    coverAt(x, z) {
      if (!H.cover) return 0;
      const i = Math.floor((x - H.cx0) / H.cstep), j = Math.floor((z - H.cz0) / H.cstep);
      if (i < 0 || j < 0 || i >= H.cnx || j >= H.cnz) return 0;
      return H.cover[j * H.cnx + i];
    },

    /** за краем рельефа? 0 — внутри, дальше — расстояние за краем, м */
    outside(x, z) {
      const minX = H.x0, maxX = H.x0 + H.nx * H.step, minZ = H.z0, maxZ = H.z0 + H.nz * H.step;
      const dx = x < minX ? minX - x : x > maxX ? x - maxX : 0;
      const dz = z < minZ ? minZ - z : z > maxZ ? z - maxZ : 0;
      return Math.hypot(dx, dz);
    },

    /** мягкий подъём за краем выпеченного района: машина не может уехать в пустоту */
    edgeWall(dist) { return smoothstep(Math.min(dist / 40, 1)) * (3 + dist * 0.8); },
  };
  return H;
}

/** Декодер PNG-пикселей для браузера: загрузить картинку и снять RGBA через canvas */
export async function loadPixels(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Не удалось загрузить ${url} (HTTP ${res.status})`);
  const blob = await res.blob();
  const urlObj = URL.createObjectURL(blob);
  try {
    // createImageBitmap с отключенным управлением цветом: значения каналов остаются байтовыми
    // (это данные, а не картинка) — важно для 16-битных высот в R и G
    const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const cv = document.createElement('canvas');
    cv.width = bmp.width; cv.height = bmp.height;
    const g = cv.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0);
    bmp.close?.();
    return { data: g.getImageData(0, 0, cv.width, cv.height).data, width: cv.width, height: cv.height };
  } finally { URL.revokeObjectURL(urlObj); }
}
