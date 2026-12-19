// tools/lib/png.mjs — мини-кодек PNG без зависимостей (Node v24, zlib встроен).
// Читаем ровно то, что отдаёт Terrarium (8-бит RGB/RGBA/grayscale без интерлейса),
// пишем ровно то, что нужно игре (8-бит RGB, фильтр 0 на строку — height.png/cover.png).
// Никакого eval: входные байты только парсим структурно.
import zlib from 'node:zlib';

const SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// Таблица CRC32 (стандарт PNG)
const CRC = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const b = Buffer.alloc(data.length + 12);
  b.writeUInt32BE(data.length, 0);
  b.write(type, 4, 'ascii');
  data.copy(b, 8);
  b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length);
  return b;
}

/**
 * Декодирует PNG. Поддержка: bit depth 8, color types 0/2/6, без интерлейса.
 * @returns {{w:number, h:number, ch:number, px:Uint8Array}} пиксели, ch байт на пиксель
 */
export function decodePNG(buf) {
  if (!buf || buf.length < 8 || !buf.subarray(0, 8).equals(SIG)) throw new Error('png: сигнатура не PNG');
  let off = 8, w = 0, h = 0, ch = 0;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      const depth = data[8], ct = data[9], comp = data[10], filt = data[11], inter = data[12];
      if (depth !== 8) throw new Error('png: глубина ' + depth + ' не поддерживается');
      if (comp !== 0 || filt !== 0) throw new Error('png: неизвестный метод сжатия');
      if (inter !== 0) throw new Error('png: интерлейс не поддерживается');
      ch = ct === 0 ? 1 : ct === 2 ? 3 : ct === 6 ? 4 : -1;
      if (ch < 0) throw new Error('png: цветовой тип ' + ct + ' не поддерживается');
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') break;
    off += 12 + len;
  }
  if (!w || !h || !ch) throw new Error('png: нет IHDR или данных');
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = w * ch, bpp = ch;
  if (raw.length < (stride + 1) * h) throw new Error('png: обрезанные данные');
  const px = Buffer.alloc(w * h * ch);
  let rp = 0;
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const ft = raw[rp++];
    const row = px.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? row[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = raw[rp + x];
      if (ft === 1) v = (v + a) & 255;
      else if (ft === 2) v = (v + b) & 255;
      else if (ft === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (ft === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v = (v + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255;
      }
      row[x] = v;
    }
    rp += stride;
    prev = row;
  }
  return { w, h, ch, px };
}

/**
 * Кодирует RGB PNG (8 бит, color type 2, фильтр 0 на строку, deflate).
 * @param {number} w
 * @param {number} h
 * @param {Uint8Array} rgb w*h*3 байт, построчно
 * @returns {Buffer}
 */
export function encodePNG(w, h, rgb) {
  const stride = w * 3;
  if (rgb.length !== stride * h) throw new Error('png: размер буфера не совпал');
  const raw = Buffer.alloc((stride + 1) * h);
  for (let y = 0; y < h; y++) {
    const ro = y * stride, wo = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) raw[wo + x] = rgb[ro + x];
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 2;   // truecolor RGB
  ihdr[12] = 0;  // без интерлейса
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}
