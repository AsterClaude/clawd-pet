// 从 ui/art.js 的 idle 第 0 帧渲染 1024px 方形 PNG，再交给 `npx tauri icon` 生成全套图标。
// 用法：node scripts/make-icon.js && npx tauri icon scripts/icon-1024.png
// 不依赖任何包：PNG 用 zlib 自己编码，保持纯色块的像素风（最近邻放大）。
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

global.window = {};
require('../ui/art.js');
const blocks = window.CLAWD_ART.moves.idle.frames[0];

const SIZE = 1024;
// 取包围盒，四周留一点边，再取整数倍放大，保证像素边缘干净
let x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
for (const [x, y, w, h] of blocks) {
  x0 = Math.min(x0, x); y0 = Math.min(y0, y);
  x1 = Math.max(x1, x + w); y1 = Math.max(y1, y + h);
}
const pad = 3;
const span = Math.max(x1 - x0, y1 - y0) + pad * 2;
const k = Math.floor(SIZE / span);
const offX = Math.floor((SIZE - (x1 - x0) * k) / 2) - x0 * k;
const offY = Math.floor((SIZE - (y1 - y0) * k) / 2) - y0 * k;

const rgba = Buffer.alloc(SIZE * SIZE * 4); // 全 0 = 透明
for (const [x, y, w, h, col] of blocks) {
  const r = parseInt(col.slice(1, 3), 16), g = parseInt(col.slice(3, 5), 16), b = parseInt(col.slice(5, 7), 16);
  for (let py = y * k + offY; py < (y + h) * k + offY; py++) {
    for (let px = x * k + offX; px < (x + w) * k + offX; px++) {
      const o = (py * SIZE + px) * 4;
      rgba[o] = r; rgba[o + 1] = g; rgba[o + 2] = b; rgba[o + 3] = 255;
    }
  }
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = buf => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0); ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; ihdr[9] = 6; // 8 位 RGBA
const raw = Buffer.alloc((SIZE * 4 + 1) * SIZE); // 每行前一个过滤字节 0
for (let y = 0; y < SIZE; y++) rgba.copy(raw, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
]);
const out = path.join(__dirname, 'icon-1024.png');
fs.writeFileSync(out, png);
console.log('写出', out, (png.length / 1024).toFixed(1) + 'KB', 'k=' + k);
