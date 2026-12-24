// Gera icons/icon{16,32,48,128}.png a partir do desenho da âncora Tab Harbor (zero dependências).
// Uso: node tools/generate-icons.mjs
import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "icons");
const MASTER = 512; // renderiza em 512px e reduz por média (anti-alias)
const SSAA = 2; // amostras por eixo dentro de cada pixel do master

// --- PNG ---
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.from(type, "ascii");
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([body, data])));
  return Buffer.concat([length, body, data, crc]);
}
function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filtro None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// --- Desenho (coordenadas normalizadas 0..1) ---
function sdRoundRect(u, v, r) {
  const qx = Math.abs(u - 0.5) - (0.5 - r);
  const qy = Math.abs(v - 0.5) - (0.5 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function isAnchor(u, v) {
  const ringD = Math.abs(Math.hypot(u - 0.5, v - 0.215) - 0.082);
  if (ringD < 0.028) return true;
  if (Math.abs(u - 0.5) < 0.038 && v > 0.215 && v < 0.72) return true;
  if (Math.abs(v - 0.345) < 0.032 && Math.abs(u - 0.5) < 0.205) return true;
  const arcD = Math.abs(Math.hypot(u - 0.5, v - 0.555) - 0.195);
  if (arcD < 0.032 && v > 0.555) return true;
  if ((Math.abs(u - 0.305) < 0.038 || Math.abs(u - 0.695) < 0.038) && v > 0.44 && v < 0.6) return true;
  return false;
}
function mix(a, b, t) {
  return a.map((value, i) => Math.round(value + (b[i] - value) * t));
}

const EMERALD_LIGHT = [52, 211, 153]; // #34d399
const EMERALD_DEEP = [4, 120, 87]; // #047857
const ANCHOR_INK = [236, 253, 245]; // #ecfdf5

function sample(u, v) {
  if (sdRoundRect(u, v, 0.22) > 0) return null; // transparente fora do retângulo arredondado
  const t = (u + v) / 2;
  return isAnchor(u, v) ? ANCHOR_INK : mix(EMERALD_LIGHT, EMERALD_DEEP, t);
}

function renderMaster() {
  const pixels = Buffer.alloc(MASTER * MASTER * 4);
  for (let y = 0; y < MASTER; y += 1) {
    for (let x = 0; x < MASTER; x += 1) {
      let r = 0, g = 0, b = 0, covered = 0;
      for (let sy = 0; sy < SSAA; sy += 1) {
        for (let sx = 0; sx < SSAA; sx += 1) {
          const color = sample((x + (sx + 0.5) / SSAA) / MASTER, (y + (sy + 0.5) / SSAA) / MASTER);
          if (!color) continue;
          r += color[0]; g += color[1]; b += color[2]; covered += 1;
        }
      }
      if (!covered) continue;
      const offset = (y * MASTER + x) * 4;
      pixels[offset] = Math.round(r / covered);
      pixels[offset + 1] = Math.round(g / covered);
      pixels[offset + 2] = Math.round(b / covered);
      pixels[offset + 3] = Math.round((covered / (SSAA * SSAA)) * 255);
    }
  }
  return pixels;
}

function downsample(master, size) {
  const out = Buffer.alloc(size * size * 4);
  const ratio = MASTER / size;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      // Média ponderada por alpha (coreto para bordas suaves em PNG de alpha reto).
      let r = 0, g = 0, b = 0, a = 0, w = 0;
      const x0 = Math.floor(x * ratio), x1 = Math.max(x0 + 1, Math.floor((x + 1) * ratio));
      const y0 = Math.floor(y * ratio), y1 = Math.max(y0 + 1, Math.floor((y + 1) * ratio));
      for (let my = y0; my < y1; my += 1) {
        for (let mx = x0; mx < x1; mx += 1) {
          const offset = (my * MASTER + mx) * 4;
          const alpha = master[offset + 3];
          if (!alpha) continue;
          r += master[offset] * alpha; g += master[offset + 1] * alpha; b += master[offset + 2] * alpha;
          a += alpha; w += 1;
        }
      }
      if (!w) continue;
      const offset = (y * size + x) * 4;
      out[offset] = Math.round(r / a);
      out[offset + 1] = Math.round(g / a);
      out[offset + 2] = Math.round(b / a);
      out[offset + 3] = Math.round(a / w);
    }
  }
  return out;
}

mkdirSync(OUT, { recursive: true });
const master = renderMaster();
for (const size of [16, 32, 48, 128]) {
  writeFileSync(join(OUT, `icon${size}.png`), encodePng(size, size, downsample(master, size)));
  console.log(`icons/icon${size}.png`);
}
