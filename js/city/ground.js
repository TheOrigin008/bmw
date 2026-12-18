// js/city/ground.js — опорная поверхность под колёсами: рельеф + подъём полотна дорог и тротуаров
// + полотна мостов. Этот модуль — единственный источник правды о высоте для js/vehicle.js.
import { SURF, COVER, ROAD_LIFT } from './defs.js';

/**
 * o: { paveAt(x, z) → SURF | −1 } — плоские площадки (стоянки, пешеходные зоны) из тайла.
 * heightAt(x, z, yMax): высшая поверхность не выше yMax (мост над машиной не мешает), м.
 * typeAt(x, z): SURF под точкой.
 */
export function createGround(H, roads, o = {}) {
  const paveAt = o.paveAt || (() => -1);
  return {
    H, roads,
    heightAt(x, z, yMax = 1e9) {
      let h = H.at(x, z);
      const out = H.outside(x, z);
      if (out > 0) h += H.edgeWall(out);                  // за краем карты — виртуальные холмы, не уехать
      const l = roads.lift(x, z);
      if (l > 0) h += l;
      const d = roads.deck(x, z, yMax);
      if (d !== null && d + ROAD_LIFT > h) h = d + ROAD_LIFT;
      return h;
    },
    typeAt(x, z) {
      const s = roads.surface(x, z);
      if (s >= 0) return s;
      const p = paveAt(x, z);
      if (p >= 0) return p;
      return H.coverAt(x, z) === COVER.WATER ? SURF.BED : SURF.GRASS;
    },
  };
}
