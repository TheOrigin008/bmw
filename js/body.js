// Наружные панели в координатах кузова. Подвижные детали строятся
// в тех же сечениях и затем переводятся в систему своего шарнира.
import * as THREE from 'three';
import {
  mesh,
  group,
  box,
  rbox,
  cylX,
  cylZ,
  mat,
  polygon,
  extrudeZ,
  roundedRectShape,
  labelMesh,
  canvasTex,
} from './util.js?v=19a';

export function buildBody(car, m) {
  const {
    paint,
    glassM,
    trim,
    trimGloss,
    rubber,
    chrome,
    silver,
    amberM,
    lensM,
    headL,
    headR,
    tailL,
    tailR,
    brakeM,
    revM,
    roundelM,
    ipDark,
    ipMid,
  } = m;
  paint.side = THREE.DoubleSide;
  const black = trimGloss.clone();
  black.side = THREE.DoubleSide;
  const strip = (rows, material = paint, parent = car) => {
    const geo = new THREE.BufferGeometry(),
      idx = [],
      w = rows[0].length;
    geo.setAttribute('position', new THREE.Float32BufferAttribute(rows.flat(2), 3));
    for (let i = 1; i < rows.length; i++)
      for (let j = 1; j < w; j++) {
        const k = i * w + j;
        idx.push(k - w - 1, k - w, k, k - w - 1, k, k - 1);
      }
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return mesh(geo, material, 0, 0, 0, parent, material !== glassM);
  };
  const beam = (a, b, r, material, parent = car) => {
    const p = new THREE.Vector3(...a),
      q = new THREE.Vector3(...b),
      c = p.clone().lerp(q, 0.5);
    const bar = box(r, r, p.distanceTo(q) + 0.002, material, ...c.toArray(), parent);
    bar.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), q.sub(p).normalize());
  };
  // Пол, щит и задняя полка оставляют свободными салон и сервисный проём.
  box(2, 0.12, 1.56, ipDark, -0.18, 0.3, 0, car);
  box(0.06, 0.68, 1.56, ipDark, 0.79, 0.57, 0, car);
  box(0.06, 0.59, 1.56, ipDark, -1.16, 0.63, 0, car);
  rbox(1.0, 0.63, 1.17, 0.035, paint, -1.661, 0.603, 0, car);
  box(0.154, 0.53, 1.51, paint, 2.035, 0.52, 0, car);
  rbox(0.396, 0.343, 1.524, 0.027, paint, -1.98, 0.735, 0, car);
  rbox(0.606, 0.089, 1.568, 0.026, paint, -1.886, 0.9, 0, car);
  for (const material of [tailL, tailR, brakeM, revM]) material.side = THREE.DoubleSide;
  const marker = mat('#bbc0c6', { metalness: 0.25, roughness: 0.27, side: THREE.DoubleSide });
  const smoked = glassM.clone();
  smoked.opacity = 0.78;
  smoked.color.set('#171921');
  smoked.metalness = 0.16;
  const mBadge = (parent, x, y, z, width, angle) => {
    const badge = labelMesh('M3', width, 0.037, { size: 168, color: '#eeeeee', weight: 'italic bold' });
    badge.position.set(x, y, z);
    badge.rotation.y = angle;
    parent.add(badge);
    ['#56adf1', '#25358c', '#df2437'].forEach((color, i) => {
      const stripe = box(0.011, 0.026, 0.004, mat(color), -0.051 + 0.011 * i, 0, 0, badge);
      stripe.rotation.z = -0.42;
    });
  };
  // Поперечные сечения крыши и вклеенных стёкол.
  const span = (x, y, w, h) => [-1, -0.93, -0.62, 0, 0.62, 0.93, 1].map((t) => [x, y + h * (1 - t * t), w * t]);
  strip(
    [
      [0.145, 1.306, 0.654, 0.022],
      [0.045, 1.329, 0.657, 0.023],
      [-0.5, 1.336, 0.663, 0.024],
      [-0.94, 1.326, 0.658, 0.024],
      [-1.055, 1.293, 0.655, 0.022],
    ]
      .reverse()
      .map((p) => span(...p)),
  );
  for (const [x, y, u, v] of [
    [0.78, 0.934, 0.145, 1.306],
    [-1.773, 0.94, -1.055, 1.293],
  ]) {
    const row = (t) => span(x + (u - x) * t, y + (v - y) * t, 0.775 - 0.121 * t, 0.022 * t);
    strip([row(0), row(0.06)], black);
    strip([row(0.06), row(0.955)], x > 0 ? glassM : smoked);
    strip([row(0.955), row(1)], black);
  }
  const doors = {};
  for (const s of [-1, 1]) {
    const side = s < 0 ? 'L' : 'R';
    const windowPoint = (x, y) => [x, y, s * (0.785 - 0.343 * (y - 0.934))];
    function pane(points, material, parent = car, frame = false) {
      const shape = polygon(points);
      const geo = new THREE.ShapeGeometry(shape),
        p = geo.attributes.position;
      points.forEach(([x, y], i) => {
        if (frame) beam(windowPoint(x, y), windowPoint(...points[(i + 1) % points.length]), 0.021, trimGloss, parent);
      });
      for (let i = 0; i < p.count; i++) p.setZ(i, windowPoint(p.getX(i), p.getY(i))[2]);
      geo.computeVertexNormals();
      mesh(geo, material, 0, 0, 0, parent, !frame);
    }
    pane(
      [
        [0.78, 0.934],
        [0.145, 1.306],
        [0.062, 1.283],
        [0.144, 1.25],
        [0.674, 0.934],
      ],
      paint,
    );
    pane(
      [
        [-1.773, 0.94],
        [-1.055, 1.293],
        [-0.926, 1.278],
        [-1.405, 1.027],
        [-1.396, 0.987],
        [-1.325, 0.934],
      ],
      paint,
    );
    pane(
      [
        [-1.325, 0.934],
        [-1.396, 0.987],
        [-1.405, 1.027],
        [-0.926, 1.278],
        [-0.63, 1.286],
        [-0.669, 0.934],
      ],
      smoked,
      car,
      true,
    );
    pane(
      [
        [-0.669, 0.934],
        [-0.63, 1.286],
        [-0.583, 1.286],
        [-0.619, 0.934],
      ],
      black,
    );
    pane(
      [
        [0.145, 1.306],
        [0.062, 1.283],
        [-0.926, 1.278],
        [-1.055, 1.293],
        [-0.5, 1.315],
      ],
      paint,
    );
    strip(
      [
        [0.145, 1.306],
        [0.045, 1.329],
        [-0.5, 1.336],
        [-0.94, 1.326],
        [-1.055, 1.293],
      ].map(([x, y]) => [
        [x, y, s * 0.65],
        [x, y - 0.008, s * 0.675],
        [x, 1.293 + 0.011 * x, s * 0.669],
      ]),
    );
    for (const [a, b] of [
      [
        [0.78, 0.934],
        [0.145, 1.306],
      ],
      [
        [0.145, 1.306],
        [-1.055, 1.293],
      ],
      [
        [-1.055, 1.293],
        [-1.773, 0.94],
      ],
    ])
      beam(windowPoint(...a), windowPoint(...b), 0.043, paint);
    // Поперечное сечение от кромки крыла до нижней отбортовки.
    // Радиус арки задаёт нижнюю точку каждого сечения.
    const flank = (x, h, bottom = 0.22, flare = 0) => {
      const taper = Math.max(0, Math.abs(x) - 1.77) ** 2 * 0.38;
      const row = [
        [h, 0.727],
        [h, 0.786],
        [h - 0.016, 0.819],
        [h - 0.051, 0.839],
        [h - 0.077, 0.844],
        [h - 0.088, 0.838],
        [0.533, 0.85],
        [0.46, 0.848],
        [0.295, 0.832],
        [0.21, 0.81],
      ];
      const points = row.map(([y, w]) => [x, Math.max(bottom, y), s * (w - taper)]);
      for (let i = 1; i < points.length; i++) {
        if (row[i][0] <= bottom) {
          const [a, u] = row[i - 1],
            [b, v] = row[i];
          const z = u + ((v - u) * (a - bottom)) / (a - b) + flare;
          for (let j = i; j < points.length; j++) points[j][2] = s * (z - taper);
          break;
        }
      }
      return points;
    };
    const x = 0.704,
      end = -0.622,
      mid = (x + end) / 2,
      len = x - end;
    const d = group(x, 0, s * 0.85, car),
      panel = group(-x, 0, -s * 0.85, d);
    d.userData = { side: s, front: true, cur: 0, tgt: 0 };
    doors['F' + side] = d;
    strip(
      (s > 0 ? [end, x] : [x, end]).map((u) => [...flank(u, 0.934), [u, 0.22, s * 0.74], [u, 0.934, s * 0.727]]),
      paint,
      panel,
    );
    for (const u of [x, end]) box(0.006, 0.674, 0.097, trim, u, 0.58, s * 0.793, panel);
    rbox(len - 0.003, 0.057, 0.024, 0.009, trim, mid, 0.506, s * 0.85, panel);
    rbox(0.165, 0.062, 0.015, 0.007, trimGloss, end + 0.15, 0.77, s * 0.849, panel);
    rbox(0.137, 0.028, 0.023, 0.011, ipMid, end + 0.15, 0.781, s * 0.855, panel);
    pane(
      [
        [0.674, 0.934],
        [0.144, 1.25],
        [0.062, 1.283],
        [-0.583, 1.286],
        [-0.619, 0.934],
      ],
      smoked,
      panel,
      true,
    );
    rbox(len - 0.012, 0.61, 0.058, 0.022, ipDark, mid, 0.61, s * 0.73, panel);
    rbox(len * 0.77, 0.26, 0.025, 0.012, ipMid, mid, 0.684, s * 0.697, panel);
    rbox(0.37, 0.055, 0.075, 0.016, trim, mid, 0.596, s * 0.67, panel);
    cylZ(0.066, 0.066, 0.015, 18, trimGloss, x - 0.15, 0.42, s * 0.697, panel);
    pane(
      [
        [0.671, 0.934],
        [0.495, 1.035],
        [0.495, 0.934],
      ],
      black,
      panel,
    );
    rbox(0.091, 0.054, 0.113, 0.016, trim, 0.559, 0.961, s * 0.816, panel);
    rbox(0.128, 0.098, 0.172, 0.037, paint, 0.515, 0.988, s * 0.916, panel);
    rbox(0.014, 0.081, 0.148, 0.007, trimGloss, 0.454, 0.988, s * 0.916, panel);
    rbox(0.01, 0.069, 0.136, 0.005, silver, 0.447, 0.988, s * 0.916, panel);
    for (const k of [-1, 1]) {
      const front = k > 0,
        cx = 1.35 * k,
        start = front ? 0.708 : -0.627;
      const h = (u) => (front ? 0.934 - Math.max(0, u - 0.8) * 0.093 : 0.934 - (u + 0.627) * 0.007);
      const rows = [flank(start, h(start))],
        arc = [],
        well = [];
      for (let i = 0; i <= 22; i++) {
        const a = -0.255 + (i * (Math.PI + 0.51)) / 22;
        const point = (r, w) => [cx - k * r * Math.cos(a), 0.315 + r * Math.sin(a), s * w];
        const [u, v] = point(0.372, 0);
        const row = flank(u, h(u), v, 0.006);
        rows.push(row);
        arc.push([row.at(-1), point(0.351, 0.864), point(0.339, 0.865), point(0.339, 0.815)]);
        well.push([point(0.34, 0.818), point(0.34, 0.58)]);
      }
      const stop = front ? 2.018 : -2.119;
      for (const u of [k * 1.78, k * 1.93, k * 1.988, stop]) rows.push(flank(u, h(u), 0.551));
      strip(k === s ? rows : rows.reverse());
      strip(arc);
      strip(well, black);
      const edge = cx - k * 0.302;
      box(Math.abs(edge - start), 0.057, 0.024, trim, (edge + start) / 2, 0.506, s * 0.85, car);
      if (front) rbox(0.08, 0.028, 0.013, 0.005, marker, 0.925, 0.624, s * 0.852, car);
    }
    strip(
      (s > 0 ? [-0.998, -0.933, 0.88, 0.998] : [0.998, 0.88, -0.933, -0.998]).map((u) => [
        [u, 0.259, s * 0.829],
        [u, 0.235, s * 0.854],
        [u, 0.162, s * 0.861],
        [u, 0.141, s * 0.865],
        [u, 0.128, s * 0.856],
        [u, 0.13, s * 0.73],
      ]),
    );
    rbox(1.19, 0.47, 0.055, 0.016, ipDark, -1.215, 0.687, s * 0.735, car);
  }

  // Бамперы огибают углы кузова. Передняя юбка выступает под воздухозаборниками.
  for (const k of [-1, 1]) {
    const band = (y, offset) => {
      const half = [
        [1.616 + Math.max(0, 0.54 - y) * 0.38, 0.854],
        [1.79, 0.856],
        [1.976, 0.84],
        [2.089, 0.813],
        [2.148, 0.756],
        [2.177, 0.654],
        [2.193, 0.472],
        [2.201, 0.34],
      ];
      return [
        ...half.map(([x, z]) => [k * (x + offset), y, -z - offset * 0.33]),
        [k * (2.201 + offset), y, 0],
        ...half.reverse().map(([x, z]) => [k * (x + offset), y, z + offset * 0.33]),
      ];
    };
    // Отдельные углы и середина позволяют вырезать проём под сетку.
    const wrapBand = (rows, material = paint, opening = false) => {
      if (k < 0) rows.reverse();
      strip(
        rows.map((row) => row.slice(0, 4)),
        material,
      );
      strip(
        rows.map((row) => row.slice(-4)),
        material,
      );
      if (opening) {
        strip(
          rows.map((row) => row.slice(3, 8)),
          material,
        );
        strip(
          rows.map((row) => row.slice(-8, -3)),
          material,
        );
      } else
        strip(
          rows.map((row) => row.slice(3, -3)),
          material,
        );
    };
    wrapBand([band(0.588, -0.062), band(0.57, 0.002), band(0.556, 0.008)]);
    wrapBand([band(0.556, 0.009), band(0.544, 0.014), band(0.485, 0.014), band(0.472, 0.009)], black);
    wrapBand([band(0.472, 0), band(0.404, 0)]);
    wrapBand([band(0.404, 0), band(0.201, -0.015)], paint, k > 0);
    wrapBand([
      band(0.201, -0.015),
      band(0.19, -0.014),
      band(k > 0 ? 0.16 : 0.172, 0.009),
      band(k > 0 ? 0.139 : 0.162, 0.015),
      band(0.137, -0.074),
    ]);
    wrapBand([band(0.137, -0.074), band(0.13, -0.08)], black);
  }
  const meshTex = canvasTex(512, 128, (g, w, h) => {
    g.fillStyle = '#070809';
    g.fillRect(0, 0, w, h);
    g.strokeStyle = '#35383b';
    g.lineWidth = 1.6;
    for (let i = -h; i < w + h; i += 12) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i + h, h);
      g.moveTo(i, 0);
      g.lineTo(i - h, h);
      g.stroke();
    }
  });
  const honeycomb = mat('#ffffff', { map: meshTex, roughness: 0.83 });
  const mouth = (x, top, base, w) => [
    [x, top, -w],
    [x, top, w],
    [x - 0.015, base, w],
    [x - 0.015, base, -w],
    [x, top, -w],
  ];
  strip([mouth(2.201, 0.404, 0.201, 0.34), mouth(2.177, 0.393, 0.208, 0.329)], paint);
  strip([mouth(2.177, 0.393, 0.208, 0.329), mouth(2.147, 0.386, 0.216, 0.322)], black);
  mesh(new THREE.PlaneGeometry(0.656, 0.183), honeycomb, 2.149, 0.3, 0, car).rotation.y = Math.PI / 2;
  rbox(0.026, 0.093, 0.422, 0.012, ipMid, 2.203, 0.51, 0, car);
  const nose = group(2.117, 0.686, 0, car);
  nose.rotation.z = 0.137;
  rbox(0.084, 0.225, 1.418, 0.024, paint, -0.033, 0, 0, nose);
  const lens = mat('#98a3b1', { roughness: 0.16, metalness: 0.18, transparent: true, opacity: 0.43, depthWrite: false });
  for (const s of [-1, 1]) {
    const duct = group(2.156, 0.299, s * 0.557, car);
    duct.rotation.y = s * 0.166;
    rbox(0.04, 0.137, 0.351, 0.015, trimGloss, 0, 0, 0, duct);
    rbox(0.012, 0.112, 0.187, 0.005, ipMid, 0.022, 0, s * 0.069, duct);
    rbox(0.015, 0.083, 0.162, 0.006, ipMid, 0.022, 0, s * 0.069, duct);
    const grille = group(0.019, -0.002, s * 0.124, nose);
    for (const [w, h, r, x, material] of [
      [0.235, 0.174, 0.046, 0, chrome],
      [0.216, 0.152, 0.04, 0.006, trimGloss],
    ])
      mesh(extrudeZ(roundedRectShape(w, h, r), 0.016, { curveSegments: 4 }), material, x, 0, 0, grille).rotateY(Math.PI / 2);
    for (let j = -4; j <= 4; j++)
      box(0.013, 0.146 - 0.018 * (Math.abs(j) / 4) ** 5, 0.008, ipMid, 0.017, 0, 0.022 * j, grille);
    const lamp = group(0.012, 0.007, s * 0.48, nose);
    lamp.rotation.y = s * 0.123;
    rbox(0.068, 0.175, 0.42, 0.015, trimGloss, -0.024, 0, 0, lamp);
    for (const z of [-0.099, 0.099]) {
      cylX(0.073, 0.073, 0.014, 22, silver, 0.013, 0, z, lamp);
      cylX(0.066, 0.066, 0.01, 22, trim, 0.021, 0, z, lamp);
      cylX(0.059, 0.059, 0.009, 22, s < 0 ? headL : headR, 0.027, 0, z, lamp);
    }
    rbox(0.012, 0.154, 0.401, 0.006, lens, 0.038, 0, 0, lamp);
    // Белый угловой указатель поворота продолжается на крыло.
    // Замыкаем скос крыла над и под фонарём.
    strip([
      [
        [2.011, 0.823, s * 0.736],
        [2.018, 0.805, s * 0.797],
        [2.023, 0.765, s * 0.835],
      ],
      [
        [2.103, 0.814, s * 0.728],
        [2.116, 0.791, s * 0.75],
        [2.139, 0.769, s * 0.762],
      ],
    ]);
    strip([
      [
        [2.008, 0.618, s * 0.839],
        [2.092, 0.618, s * 0.813],
        [2.15, 0.618, s * 0.753],
        [2.15, 0.618, s * 0.65],
      ],
      [
        [2.008, 0.574, s * 0.835],
        [2.093, 0.575, s * 0.805],
        [2.15, 0.575, s * 0.753],
        [2.15, 0.574, s * 0.65],
      ],
    ]);
    const wrap = [
      [2.153, 0.671],
      [2.134, 0.745],
      [2.089, 0.806],
      [2.022, 0.839],
      [1.995, 0.84],
    ];
    strip(
      wrap.map(([x, z], i) => [
        [x - 0.018, 0.775 - i * 0.006, s * (z - 0.004)],
        [x + 0.013, 0.616, s * (z + 0.009)],
      ]),
      marker,
    );
    // Единый контур фонаря от кромки багажника до боковины.
    const rearLamp = (y, h, material) => {
      const section = (v) =>
        [
          [-2.189, 0.394 + (v - 0.602) * 0.21],
          [-2.194, 0.588],
          [-2.19, 0.751],
          [-2.153, 0.801],
          [-2.086, 0.827],
          [-2.001, 0.846],
        ].map(([x, z]) => [x, v, s * z]);
      strip(s > 0 ? [section(y + h), section(y)] : [section(y), section(y + h)], material);
    };
    strip(
      [
        [-2.117, 0.814],
        [-2.166, 0.793],
        [-2.188, 0.745],
        [-2.183, 0.671],
      ].map(([x, z]) => [
        [x, 0.797, s * z],
        [x + 0.004, 0.889, s * (z - 0.016)],
        [x + 0.017, 0.936, s * (z - 0.055)],
      ]),
    );
    rearLamp(0.597, 0.078, s < 0 ? tailL : tailR);
    rearLamp(0.675, 0.067, brakeM);
    rearLamp(0.742, 0.055, revM);
    rearLamp(0.797, 0.005, black);
    cylX(0.037, 0.037, 0.199, 16, silver, -2.115, 0.161, -0.555 + s * 0.041, car);
    cylX(0.03, 0.03, 0.012, 16, trimGloss, -2.21, 0.161, -0.555 + s * 0.041, car);
    // Опоры антикрыла по краям крышки багажника.
    const support = polygon([
      [-2.13, 0.934],
      [-1.923, 0.934],
      [-2.011, 1.047],
      [-2.145, 1.068],
    ]);
    mesh(extrudeZ(support, 0.094, { bevel: 0.005, bevelSegments: 1 }), paint, 0, 0, s * 0.606, car);
  }
  rbox(0.158, 0.042, 1.307, 0.016, paint, -2.077, 1.056, 0, car).rotation.z = -0.106;
  rbox(0.03, 0.159, 0.59, 0.014, trim, -2.187, 0.69, 0, car);
  rbox(0.019, 0.132, 0.557, 0.009, ipMid, -2.197, 0.688, 0, car);
  rbox(0.058, 0.024, 0.61, 0.011, paint, -2.186, 0.777, 0, car);
  mesh(new THREE.CircleGeometry(0.044, 24), roundelM, -2.207, 0.856, 0, car).rotation.y = -Math.PI / 2;
  mBadge(car, -2.206, 0.852, 0.526, 0.102, -Math.PI / 2);

  const hoodPivot = group(0.8, 0.937, 0, car);
  const hood = group(0, 0, 0, hoodPivot);
  hood.rotation.z = -0.093;
  const hoodRow = (x, w) =>
    [-1, -0.938, -0.68, -0.65, 0, 0.65, 0.68, 0.938, 1].map((t, i) => [
      x,
      [0.001, 0.009, 0.012, 0.02, 0.025, 0.02, 0.012, 0.009, 0.001][i],
      0.732 * t + Math.sign(t) * w * (1 - Math.abs(t)),
    ]);
  strip([hoodRow(0, 0), hoodRow(1.32, -0.32)], paint, hood);
  rbox(1.32, 0.022, 1.458, 0.01, paint, 0.66, -0.01, 0, hood);
  rbox(1.18, 0.018, 1.24, 0.009, ipDark, 0.65, -0.026, 0, hood);
  for (const s of [-1, 1]) {
    beam([0.074, -0.039, 0.57 * s], [1.235, -0.039, 0.275 * s], 0.026, trim, hood);
    beam([0.1, -0.04, 0.612 * s], [0.48, -0.04, 0.612 * s], 0.022, silver, hood);
  }
  mesh(new THREE.CircleGeometry(0.045, 32), roundelM, 1.233, 0.027, 0, hood).rotation.x = -Math.PI / 2;
  return { hoodPivot, doors };
}
