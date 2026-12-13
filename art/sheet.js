// 预览：把指定动作的指定帧拼成一张 PNG，方便看图挑毛病。
// 用法：node art/sheet.js 输出.png 动作:帧,帧,帧 [动作:帧,...]   每个动作一行；帧写 all 表示每 3 帧取一张
const fs = require('fs');
const zlib = require('zlib');
const { moves, STAGE } = require('./moves.js');

function png(file, w, h, buf) {
  const t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = ~0; for (const x of b) c = t[(c ^ x) & 255] ^ (c >>> 8); return (~c) >>> 0; };
  const chunk = (ty, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const body = Buffer.concat([Buffer.from(ty), d]), e = Buffer.alloc(4); e.writeUInt32BE(crc(body)); return Buffer.concat([l, body, e]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) buf.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}

const [out, ...rows] = process.argv.slice(2), S = 3, CW = STAGE.w, CH = STAGE.h;
const spec = rows.map(a => {
  const [n, f] = a.split(':');
  if (!moves[n]) throw new Error('没有这个动作: ' + n);
  const all = moves[n][1].length;
  return { n, f: f === 'all' ? Array.from({ length: Math.ceil(all / 3) }, (_, i) => i * 3) : f.split(',').map(Number) };
});
const cols = Math.max(...spec.map(s => s.f.length)), W = cols * CW * S, H = spec.length * CH * S, buf = Buffer.alloc(W * H * 3, 40);
spec.forEach((s, row) => s.f.forEach((fi, col) => {
  const ox = col * CW * S, oy = row * CH * S, fr = moves[s.n][1][fi];
  const px = (x, y, c) => { if (x < 0 || y < 0 || x >= CW * S || y >= CH * S) return; const k = ((oy + y) * W + ox + x) * 3; buf[k] = c[0]; buf[k + 1] = c[1]; buf[k + 2] = c[2]; };
  for (let i = 0; i < CW * S; i++) px(i, 0, [90, 90, 90]);
  for (let i = 0; i < CH * S; i++) px(0, i, [90, 90, 90]);
  if (!fr) return;
  for (const [x, y, w, h, col2] of fr.r) {
    const c = [1, 3, 5].map(i => parseInt(col2.slice(i, i + 2), 16));
    for (let j = (y + STAGE.oy) * S; j < (y + STAGE.oy + h) * S; j++) for (let i = (x + STAGE.ox) * S; i < (x + STAGE.ox + w) * S; i++) px(i, j, c);
  }
}));
png(out, W, H, buf);
console.log(W, H);
