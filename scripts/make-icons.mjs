#!/usr/bin/env node
// 把 Mini App 的 icon.svg 光栅化成 iOS AppIcon 需要的全部尺寸。
//
// 这个沙箱里没有 SVG 渲染器（没有 rsvg/inkscape/ImageMagick，Pillow 也是阉割版），
// 所以这里用纯 JS 按 icon.svg 的几何逐像素算有向距离（SDF），2×2 超采样抗锯齿，
// 自己编码 PNG（Node 自带 zlib）。icon.png 只有 360px，放大到 1024 会糊，不能用。
//
//   node scripts/make-icons.mjs      → MyDays/Assets.xcassets/AppIcon.appiconset/*.png + Contents.json
//                                     + icons/icon-1024.png（看效果用）
//
// iOS 图标不能带 alpha，全部输出 RGB；圆角由 iOS 自己加，这里给全出血正方形。
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const appiconset = join(root, 'MyDays', 'Assets.xcassets', 'AppIcon.appiconset');
const previewDir = join(root, 'icons');

const BASE = 1024; // icon.svg 的 viewBox

// ---------- 小工具 ----------
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const cov = (d) => clamp01(0.5 - d); // 1px 宽的抗锯齿带

function sdCircle(px, py, cx, cy, r) {
  return Math.hypot(px - cx, py - cy) - r;
}
function sdRoundRect(px, py, x, y, w, h, r) {
  const cx = x + w / 2, cy = y + h / 2;
  const qx = Math.abs(px - cx) - (w / 2 - r);
  const qy = Math.abs(py - cy) - (h / 2 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}
function sdRing(px, py, cx, cy, r, halfWidth) {
  return Math.abs(Math.hypot(px - cx, py - cy) - r) - halfWidth;
}
// 线段胶囊：两端半圆 = stroke-linecap:round；两条取 min = stroke-linejoin:round
function sdSegment(px, py, ax, ay, bx, by, halfWidth) {
  const vx = bx - ax, vy = by - ay;
  const t = clamp01(((px - ax) * vx + (py - ay) * vy) / (vx * vx + vy * vy));
  return Math.hypot(px - (ax + vx * t), py - (ay + vy * t)) - halfWidth;
}

// 多段线性渐变：stops = [[t, [r,g,b] 或 数字], ...]
function ramp(stops, t) {
  if (t <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1], [t1, c1] = stops[i];
      const u = (t - t0) / (t1 - t0);
      return Array.isArray(c0) ? c0.map((v, k) => v + (c1[k] - v) * u) : c0 + (c1 - c0) * u;
    }
  }
  return stops[stops.length - 1][1];
}

function over(dst, rgb, a) {
  if (a <= 0) return;
  dst[0] += (rgb[0] - dst[0]) * a;
  dst[1] += (rgb[1] - dst[1]) * a;
  dst[2] += (rgb[2] - dst[2]) * a;
}

// ---------- icon.svg 的几何（1024 坐标系） ----------
// <linearGradient id="sky" x1="0.15" y1="0" x2="0.85" y2="1"> 8FA2FF → 4F6BFF(0.5) → 3038C8
const sky0 = [0.15 * BASE, 0], sky1 = [0.85 * BASE, BASE];
const skyV = [sky1[0] - sky0[0], sky1[1] - sky0[1]];
const skyL2 = skyV[0] * skyV[0] + skyV[1] * skyV[1];
const skyStops = [[0, [0x8f, 0xa2, 0xff]], [0.5, [0x4f, 0x6b, 0xff]], [1, [0x30, 0x38, 0xc8]]];
// <radialGradient id="sun" cx="1" cy="0" r="0.75"> 白 α0.5 → α0.1(0.6) → α0
const sunC = [BASE, 0], sunR = 0.75 * BASE;
const sunStops = [[0, 0.5], [0.6, 0.1], [1, 0]];
// <circle cx="1024" cy="0" r="560" stroke-width="3" stroke-opacity="0.2"/> / r="700" width="130" opacity="0.07"
// <g transform="rotate(-7 512 512)"> 内的全部元素
const ROT = (-7 * Math.PI) / 180; // SVG rotate(-7)
const cosR = Math.cos(-ROT), sinR = Math.sin(-ROT); // 逆变换用 +7°
const WHITE = [255, 255, 255];

function sample(x, y) {
  // 背景：线性渐变
  const t = ((x - sky0[0]) * skyV[0] + (y - sky0[1]) * skyV[1]) / skyL2;
  const col = ramp(skyStops, t).slice();
  // 阳光：径向渐变
  over(col, WHITE, clamp01(ramp(sunStops, Math.hypot(x - sunC[0], y - sunC[1]) / sunR)));
  // 两道光晕环
  over(col, WHITE, 0.2 * cov(sdRing(x, y, 1024, 0, 560, 1.5)));
  over(col, WHITE, 0.07 * cov(sdRing(x, y, 1024, 0, 700, 65)));

  // 旋转组内的局部坐标
  const dx = x - 512, dy = y - 512;
  const qx = 512 + dx * cosR - dy * sinR;
  const qy = 512 + dx * sinR + dy * cosR;

  // 卡片阴影
  over(col, [0x1b, 0x1f, 0x7a], 0.28 * cov(sdRoundRect(qx, qy, 222, 254, 580, 610, 128)));
  // 白色叶片 + 被叶片裁切的橙色头部
  const leaf = sdRoundRect(qx, qy, 222, 226, 580, 610, 128);
  over(col, WHITE, cov(leaf));
  over(col, [0xff, 0x6b, 0x4a], cov(Math.max(leaf, sdRoundRect(qx, qy, 222, 226, 580, 168, 0))));
  // 两个眼睛
  over(col, WHITE, cov(sdCircle(qx, qy, 400, 310, 30)));
  over(col, WHITE, cov(sdCircle(qx, qy, 624, 310, 30)));
  // 下箭头：M402 506 H622 L486 740，stroke 84，round cap/join
  const vee = Math.min(
    sdSegment(qx, qy, 402, 506, 622, 506, 42),
    sdSegment(qx, qy, 622, 506, 486, 740, 42),
  );
  over(col, [0x33, 0x40, 0xd6], cov(vee));
  return col;
}

// ---------- 渲染 1024 母图（2×2 超采样） ----------
function renderBase() {
  const out = new Uint8Array(BASE * BASE * 3);
  const acc = [0, 0, 0];
  for (let y = 0; y < BASE; y++) {
    for (let x = 0; x < BASE; x++) {
      acc[0] = acc[1] = acc[2] = 0;
      for (const [ox, oy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
        const c = sample(x + ox, y + oy);
        acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2];
      }
      const i = (y * BASE + x) * 3;
      out[i] = Math.round(acc[0] / 4);
      out[i + 1] = Math.round(acc[1] / 4);
      out[i + 2] = Math.round(acc[2] / 4);
    }
  }
  return out;
}

// ---------- 面积平均缩放（任意比例） ----------
function resize(src, sw, sh, dw, dh) {
  const out = new Uint8Array(dw * dh * 3);
  const sx = sw / dw, sy = sh / dh;
  for (let dy = 0; dy < dh; dy++) {
    const y0 = dy * sy, y1 = y0 + sy;
    for (let dx = 0; dx < dw; dx++) {
      const x0 = dx * sx, x1 = x0 + sx;
      let r = 0, g = 0, b = 0, ws = 0;
      for (let y = Math.floor(y0); y < y1 && y < sh; y++) {
        const wy = Math.min(y + 1, y1) - Math.max(y, y0);
        if (wy <= 0) continue;
        for (let x = Math.floor(x0); x < x1 && x < sw; x++) {
          const wx = Math.min(x + 1, x1) - Math.max(x, x0);
          if (wx <= 0) continue;
          const w = wx * wy, i = (y * sw + x) * 3;
          r += src[i] * w; g += src[i + 1] * w; b += src[i + 2] * w; ws += w;
        }
      }
      const o = (dy * dw + dx) * 3;
      out[o] = Math.round(r / ws); out[o + 1] = Math.round(g / ws); out[o + 2] = Math.round(b / ws);
    }
  }
  return out;
}

// ---------- PNG 编码（RGB，8bit，无 alpha） ----------
const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}
function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePNG(w, h, rgb) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0; // 8bit RGB, no interlace
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0; // filter: none
    Buffer.from(rgb.buffer, y * w * 3, w * 3).copy(raw, y * (w * 3 + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- 尺寸表（传统多尺寸 AppIcon，Xcode 13–16 都认） ----------
const SPEC = [
  ['iphone', '20x20', '2x'], ['iphone', '20x20', '3x'],
  ['iphone', '29x29', '2x'], ['iphone', '29x29', '3x'],
  ['iphone', '40x40', '2x'], ['iphone', '40x40', '3x'],
  ['iphone', '60x60', '2x'], ['iphone', '60x60', '3x'],
  ['ipad', '20x20', '1x'], ['ipad', '20x20', '2x'],
  ['ipad', '29x29', '1x'], ['ipad', '29x29', '2x'],
  ['ipad', '40x40', '1x'], ['ipad', '40x40', '2x'],
  ['ipad', '76x76', '1x'], ['ipad', '76x76', '2x'],
  ['ipad', '83.5x83.5', '2x'],
  ['ios-marketing', '1024x1024', '1x'],
];
const px = (size, scale) => Math.round(parseFloat(size) * parseInt(scale, 10));

// ---------- main ----------
const started = Date.now();
const base = renderBase();
console.log(`✓ 1024 母图渲染完成（${Date.now() - started} ms）`);

mkdirSync(appiconset, { recursive: true });
mkdirSync(previewDir, { recursive: true });

const cache = new Map();
const images = SPEC.map(([idiom, size, scale]) => {
  const n = px(size, scale);
  if (!cache.has(n)) {
    const png = encodePNG(n, n, n === BASE ? base : resize(base, BASE, BASE, n, n));
    const filename = `icon-${n}.png`;
    writeFileSync(join(appiconset, filename), png);
    cache.set(n, filename);
  }
  return { idiom, size, scale, filename: cache.get(n) };
});

writeFileSync(join(appiconset, 'Contents.json'), JSON.stringify({ images, info: { author: 'xcode', version: 1 } }, null, 2) + '\n');
writeFileSync(join(previewDir, 'icon-1024.png'), encodePNG(BASE, BASE, base));
console.log(`✓ 写入 ${cache.size} 个 PNG + Contents.json → ${appiconset}`);
console.log(`✓ 预览 → ${join(previewDir, 'icon-1024.png')}（${Date.now() - started} ms）`);
