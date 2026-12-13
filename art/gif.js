// 生成 README 用的宣传动图：node art/gif.js  → docs/media/*.gif + preview.png
// 需要 gifenc（art/ 下 npm install）。一律用公开版（不画头上的花）。
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

process.env.CLAWD_FLOWER = '0'; // 必须在 require moves.js 之前设
const { moves, meta = {}, STAGE, HAS_FLOWER } = require('./moves.js');
if (HAS_FLOWER) throw new Error('moves.js 仍带花，宣传图必须是公开版');
const { GIFEncoder } = require('gifenc');

const OUT = path.join(__dirname, '..', 'docs', 'media');
fs.mkdirSync(OUT, { recursive: true });

const BG = '#f5efe4', GROUND = '#e4d8c4', PAD = 6, HERO_PAD = 4, GAP = 2, DELAYS = [8, 9]; // gif 延迟以 1/100 秒计，8 和 9 交替，平均 85ms ≈ 11.8fps
const GROUND_Y = STAGE.ground + STAGE.oy; // 舞台里脚底边（地平线画在它下面一行）
const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));

// 调色板：背景、地平线 + 所有动作用到的颜色（≤256）
const colors = [BG, GROUND];
for (const [, frames] of Object.values(moves)) for (const f of frames) for (const r of f.r) if (!colors.includes(r[4])) colors.push(r[4]);
if (colors.length > 256) throw new Error('颜色超过 256');
const palette = colors.map(hex);
const idx = c => colors.indexOf(c);

const frameOf = (name, i) => {
  if (!moves[name]) throw new Error('没有动作: ' + name);
  const fs_ = moves[name][1];
  return fs_[i % fs_.length];
};
const seqOf = (name, n = moves[name][1].length) => Array.from({ length: n }, (_, i) => frameOf(name, i));
const play = name => moves[name][1].slice();

// 扫描一组帧的包围盒（舞台坐标，夹在舞台内），加留白，底边固定到地平线
function boxOf(frames, pad = PAD) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9;
  for (const f of frames) for (const [x, y, w, h] of f.r) {
    x0 = Math.min(x0, x + STAGE.ox); y0 = Math.min(y0, y + STAGE.oy); x1 = Math.max(x1, x + STAGE.ox + w);
  }
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(STAGE.w, x1 + pad);
  return { x0, y0, x1, y1: GROUND_Y + 1 + 1 }; // 脚底下一行是地平线，贴着它收边
}

// 把一帧画成美术像素索引图（cw×ch），放进 buf 的 (ox,oy) 处，buf 宽 bw
function drawStage(buf, bw, ox, oy, box, frame) {
  const cw = box.x1 - box.x0, ch = box.y1 - box.y0;
  for (let y = 0; y < ch; y++) buf.fill(0, (oy + y) * bw + ox, (oy + y) * bw + ox + cw);
  const gy = GROUND_Y - box.y0; // 地平线所在行（脚底边下一行）
  buf.fill(1, (oy + gy) * bw + ox, (oy + gy) * bw + ox + cw);
  for (const [x, y, w, h, c] of frame.r) {
    const ci = idx(c);
    for (let j = y + STAGE.oy; j < y + STAGE.oy + h; j++) for (let i = x + STAGE.ox; i < x + STAGE.ox + w; i++) {
      if (i < box.x0 || i >= box.x1 || j < box.y0 || j >= box.y1 || j === GROUND_Y) continue; // 不压地平线
      buf[(oy + j - box.y0) * bw + ox + i - box.x0] = ci;
    }
  }
}

function upscale(src, w, h, s) {
  const dst = Buffer.alloc(w * s * h * s), W = w * s;
  for (let y = 0; y < h; y++) {
    const row = y * s * W;
    for (let x = 0; x < w; x++) dst.fill(src[y * w + x], row + x * s, row + x * s + s);
    for (let k = 1; k < s; k++) dst.copy(dst, row + k * W, row, row + W);
  }
  return dst;
}

// 一张图 = 若干帧的索引图（已放大）；composer(i) 返回第 i 帧的美术像素图
function makeGif(name, scale, n, w, h, compose) {
  const frames = [];
  for (let i = 0; i < n; i++) {
    const art = Buffer.alloc(w * h);
    compose(i, art);
    frames.push(upscale(art, w, h, scale));
  }
  const enc = GIFEncoder();
  frames.forEach((f, i) => enc.writeFrame(f, w * scale, h * scale, { palette, delay: DELAYS[i % 2] * 10 }));
  enc.finish();
  const file = path.join(OUT, name);
  fs.writeFileSync(file, Buffer.from(enc.bytes()));
  const kb = fs.statSync(file).size / 1024;
  console.log(`${name}: ${w * scale}x${h * scale}, ${n} frames, ${kb.toFixed(0)} KB`);
  return { name, W: w * scale, H: h * scale, frames, kb };
}

// 单舞台动图：sequence 是帧对象数组
function single(name, scale, sequence, box = boxOf(sequence)) {
  const w = box.x1 - box.x0, h = box.y1 - box.y0;
  return makeGif(name, scale, sequence.length, w, h, (i, art) => drawStage(art, w, 0, 0, box, sequence[i]));
}

const idleN = n => seqOf('idle', n);
const results = [];

// hero：3×2 宫格，96 帧
{
  const names = ['walk', 'wave', 'hop', 'pet', 'giggle', 'cookie'], N = 96;
  const box = boxOf([...names.flatMap(play), ...play('idle')], HERO_PAD);
  const cw = box.x1 - box.x0, ch = box.y1 - box.y0;
  const w = cw * 3 + GAP * 2, h = ch * 2 + GAP;
  const cell = (n, i) => {
    const fr = moves[n][1];
    if (meta[n] && meta[n].loop) return fr[i % fr.length];
    return i < fr.length ? fr[i] : frameOf('idle', i - fr.length); // 非循环动作播完用 idle 补到下一轮
  };
  results.push(makeGif('hero.gif', 4, N, w, h, (i, art) => {
    art.fill(0);
    names.forEach((n, k) => drawStage(art, w, (k % 3) * (cw + GAP), Math.floor(k / 3) * (ch + GAP), box, cell(n, i)));
  }));
}

results.push(single('smash.gif', 4, [...idleN(12), ...play('smash'), ...idleN(12)]));
// 三张 AI 动图共用同一个裁剪框（三个动作全部帧的并集），尺寸一致
const aiBox = boxOf(['read', 'typing', 'search'].flatMap(play));
for (const n of ['read', 'typing', 'search']) {
  const len = moves[n][1].length, total = Math.max(48, len * 2); // 约 2 个循环
  results.push(single(`ai-${n}.gif`, 4, seqOf(n, total), aiBox));
}
results.push(single('sleep.gif', 4, [...seqOf('sleep', 36), ...play('startle'), ...idleN(12)]));
results.push(single('dizzy.gif', 4, [...play('hop'), ...play('dizzy'), ...idleN(8)]));

// preview.png：每张 gif 抽 6 帧排一行（hero 抽 3 帧），人工检查用
function png(file, w, h, rgb) {
  const t = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = b => { let c = ~0; for (const x of b) c = t[(c ^ x) & 255] ^ (c >>> 8); return (~c) >>> 0; };
  const chunk = (ty, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const body = Buffer.concat([Buffer.from(ty), d]), e = Buffer.alloc(4); e.writeUInt32BE(crc(body)); return Buffer.concat([l, body, e]); };
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]));
}
{
  const M = 8, picks = r => (r.name === 'hero.gif' ? 3 : 6);
  const rows = results.map(r => ({ r, ids: Array.from({ length: picks(r) }, (_, k) => Math.floor(k * r.frames.length / picks(r))) }));
  const W = Math.max(...rows.map(({ r, ids }) => ids.length * (r.W + M))) + M;
  const H = rows.reduce((a, { r }) => a + r.H + M, M);
  const rgb = Buffer.alloc(W * H * 3, 90);
  let y0 = M;
  for (const { r, ids } of rows) {
    ids.forEach((fi, k) => {
      const x0 = M + k * (r.W + M), f = r.frames[fi];
      for (let y = 0; y < r.H; y++) for (let x = 0; x < r.W; x++) {
        const c = palette[f[y * r.W + x]], o = ((y0 + y) * W + x0 + x) * 3;
        rgb[o] = c[0]; rgb[o + 1] = c[1]; rgb[o + 2] = c[2];
      }
    });
    y0 += r.H + M;
  }
  png(path.join(OUT, 'preview.png'), W, H, rgb);
  console.log(`preview.png: ${W}x${H}`);
}
