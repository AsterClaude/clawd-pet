// Clawd 的自创小动作。沿用官方的像素约定：身体 16×12、腿高 4、脚底中心 (27, 37)、12fps、平涂、整数像素。
// 帧格式和官方动画转换后的一致：{ r: [[x, y, w, h, color]], f: null }（花直接画进 r 里）。
const C = {
  body: '#d97757', shade: '#c0694d', eye: '#000000', grey: '#8b8b8b', dark: '#5f5e5a',
  red: '#c6613f', cream: '#ebdbbc', gold: '#f2b84b', blue: '#8fb4d9', cookie: '#d9a35b', chip: '#7a4a2b',
  paper: '#f6f2e8', lens: '#d6e8f5',
};
// 头上的紫菀只给 Cake 的本地版：CLAWD_FLOWER=1 时才画（art/build.js --flower 会设）。公开版没有花。
const HAS_FLOWER = process.env.CLAWD_FLOWER === '1';
const FLOWER = ['..T..', '.PPP.', 'TPYPT', '.PPP.', '..T..'];
const BLOOM = ['...T...', '..TPT..', '.TPPPT.', 'TPPYPPT', '.TPPPT.', '..TPT..', '...T...'];
const TINT = { T: '#DCCDFB', P: '#B79CF2', Y: '#FFD76A' };

const SPR = {
  heart: ['.#.#.', '#####', '.###.', '..#..'],
  note: ['..##', '..#.', '..#.', '###.', '##..'],
  bang: ['##', '##', '##', '..', '##'],
  star: ['..#..', '..#..', '#####', '..#..', '..#..'],
  spark: ['.#.', '###', '.#.'],
  anger: ['#..#', '.##.', '.##.', '#..#'],
  cookie: ['..oooo..', '.oooooo.', 'oodooooo', 'oooooodo', 'ooooodoo', 'odoooooo', '.ooodoo.', '..oooo..'],
  wingsOpen: ['bb...bb', 'bwbkbwb', '.bbkbb.', '.bb.bb.'],
  wingsShut: ['..b.b..', '..bkb..', '..bkb..', '...k...'],
  z: ['####', '..#.', '.#..', '####'],
  zs: ['###', '.#.', '###'],
  ring: ['..###..', '.#...#.', '#.....#', '#.....#', '#.....#', '.#...#.', '..###..'],
};
const BUB = ['.#.', '#.#', '.#.'], BUBL = ['.##.', '#..#', '#..#', '.##.'];   // 小泡泡 / 大泡泡（中间留空点高光）
const BALL = ['.rcb.', 'rrcbb', 'rrcbb', 'rrcbb', '.rcb.'];                  // 沙滩球：r 红 c 奶白 b 蓝
// 文件道具：o 描边、w 纸、f 折角、g 字行
const FILE = ['ooooooo...', 'owwwwwofo.', 'owwwwwoffo', 'owwwwwoooo', 'owggggwwwo', 'owwwwwwwwo', 'owgggggwwo', 'owwwwwwwwo', 'owggggggwo', 'owwwwwwwwo', 'owwwwwwwwo', 'oooooooooo'];
const FLAT = ['oooooooooooo', 'owgwwggwgwwo', 'owwgwwwwgwwo', 'oooooooooooo'];

function pen() {
  const r = [];
  const R = (c, x, y, w = 1, h = 1) => { if (w > 0 && h > 0) r.push([Math.round(x), Math.round(y), w, h, c]); };
  const art = (rows, x, y, tint) => rows.forEach((row, j) => [...row].forEach((ch, i) => {
    if (ch !== '.' && ch !== ' ') R(typeof tint === 'string' ? tint : tint[ch], x + i, y + j);
  }));
  return { r, R, art };
}

const SHAPE = { '-1': [14, 13], 0: [16, 12], 1: [18, 11], 2: [18, 10] };   // 宽高：拉长 / 常态 / 压扁
function clawd(g, p = {}) {
  const { dx = 0, dy = 0, sq = 0, armL = 0, armR = 0, armLX = 0, armRX = 0, legs = [4, 4, 4, 4], eyes = 'open', lx = 0, ly = 0, lean = 0, turn = 0, flower = {} } = p;
  const [w, h] = SHAPE[sq];
  const cx = 27 + dx, bot = 33 + dy, top = bot - h, x0 = cx - w / 2;
  const sh = y => Math.round(lean * Math.max(0, Math.min(1, Math.floor((bot - y) / 4) / 3)));
  const slab = (c, x, y, wd, ht) => { for (let j = 0; j < ht; j++) g.R(c, x + sh(y + j), y + j, wd, 1); };

  (sq < 0 ? [-7, -3, 1, 5] : [-8, -4, 2, 6]).forEach((x, i) => g.R((turn > 0 && i < 2) || (turn < 0 && i > 1) ? C.shade : C.body, cx + x, bot, 2, legs[i]));
  slab(C.body, x0, top, w, h);
  if (turn) slab(C.shade, turn > 0 ? x0 : x0 + w - 3, top, 3, h);

  const arm = (off, ox, side) => {
    if (off === null) return;
    const y = top + 4 + off, ht = y < top ? 6 : 4;
    const near = turn && side === -turn;               // 转身时背面那只手贴在身侧
    const x = side < 0 ? x0 - 4 + (near ? 2 : 0) : x0 + w - (near ? 2 : 0);
    const lean2 = sh(y + 2), half = ht >> 1;           // 整只手一起歪，免得断成两截
    g.R(C.body, x + lean2, y + half, 4, ht - half);
    g.R(C.body, x + lean2 + ox, y, 4, half);            // ox 只掰上半截：挥手是弯的，不是飘的
    if (near) g.R(C.shade, (side < 0 ? x + 3 : x) + lean2, y, 1, ht);
  };
  arm(armL, armLX, -1);
  arm(armR, armRX, 1);

  const ey = top + 2 + ly, shift = sh(ey);
  [cx - 6 + lx + (turn > 0 ? 3 : turn * 2), cx + 4 + lx + (turn < 0 ? -3 : turn * 2)].forEach((ex, i) => {
    const x = Math.max(x0, Math.min(x0 + w - 2, ex)) + shift, E = C.eye;
    if (eyes === 'open') g.R(E, x, ey, 2, 2);
    else if (eyes === 'wide') g.R(E, x, ey - 1, 2, 3);
    else if (eyes === 'shut') g.R(E, x, ey + 1, 2, 1);
    else if (eyes === 'happy') { g.R(E, x - 1, ey + 1); g.R(E, x, ey, 2, 1); g.R(E, x + 2, ey + 1); }
    else if (eyes === 'squeeze') { const a = i ? x + 1 : x, b = i ? x : x + 1; g.R(E, a, ey - 1); g.R(E, b, ey); g.R(E, a, ey + 1); }
    else if (eyes === 'swirl') { g.R(E, x - 1, ey - 1); g.R(E, x + 1, ey - 1); g.R(E, x, ey); g.R(E, x - 1, ey + 1); g.R(E, x + 1, ey + 1); }   // 摔晕的 ×× 眼
  });

  if (flower !== false && HAS_FLOWER) {
    const fx = cx + 3 + sh(top) + turn + (flower.dx || 0), fy = top - 4 + (flower.dy || 0);
    if (flower.big) g.art(BLOOM, fx - 1, fy - 2, TINT);
    else g.art(FLOWER, fx, fy, TINT);
  }
  return { cx, top, bot, x0, w };
}

const seq = (n, fn) => Array.from({ length: n }, (_, t) => { const g = pen(); fn(g, t); return { r: g.r, f: null }; });
const span = (t, a, b) => t >= a && t < b;
const ramp = (t, a, b) => Math.max(0, Math.min(1, (t - a) / (b - a)));
const mix = (u, from, to) => from + (to - from) * u;
const dust = (g, t, from, left = 17, right = 37) => {                      // 落地扬起的两团灰
  const k = t - from;
  if (k < 0 || k > 5) return;
  const s = k < 2 ? 3 : k < 4 ? 2 : 1;
  g.R(C.grey, left - s - k * 2, 37 - s, s, s);
  g.R(C.grey, right + k * 2, 37 - s, s, s);
};
const dome = (g, x, y, halfW, h) => {                                      // 红白条纹伞面
  for (let j = 0; j < h; j++) {
    const s = (h - 1 - j) / h, hw = Math.round(halfW * Math.sqrt(1 - s * s)), seg = (2 * hw) / 5;
    for (let k = 0; k < 5; k++) {
      const a = Math.round(k * seg), b = Math.round((k + 1) * seg);
      g.R(k % 2 ? C.cream : C.red, x - hw + a, y + j, b - a, 1);
    }
  }
};
const line = (g, c, x1, y1, x2, y2, s = 1) => {
  const n = Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1)) || 1;
  for (let i = 0; i <= n; i++) g.R(c, x1 + ((x2 - x1) * i) / n, y1 + ((y2 - y1) * i) / n, s, s);
};
const hand = (g, x, y) => { g.R(C.shade, x, y, 4, 4); g.R(C.body, x + 1, y + 1, 2, 2); };   // 离开身子的小手，和吃饼干那只一样带描边
const paper = (g, x, y, lines = true) => g.art(FILE, x, y, { o: C.dark, w: C.paper, f: C.grey, g: lines ? C.grey : C.paper });
const poof = (g, x, y, k) => {                                              // 一团烟：k = 0..4 由小变大再散
  const r = [1, 3, 4, 4, 3][k];
  if (r === undefined) return;
  for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
    const d = i * i + j * j;
    if (d <= r * r && (k < 3 || (i + j + k) % 2 === 0)) g.R(d < (r - 1) * (r - 1) ? C.cream : C.grey, x + i, y + j);
  }
};
// 玩具锤：红色锤头、金色两端
const hammerH = (g, x, y) => { g.R(C.red, x, y, 9, 5); g.R(C.gold, x, y, 2, 5); g.R(C.gold, x + 7, y, 2, 5); g.R(C.cream, x + 3, y + 1, 3, 1); };
const hammerV = (g, x, y) => { g.R(C.red, x, y, 5, 9); g.R(C.gold, x, y, 5, 2); g.R(C.gold, x, y + 7, 5, 2); g.R(C.cream, x + 1, y + 3, 1, 3); };
const hammerD = (g, x, y) => { g.R(C.red, x, y, 6, 6); g.R(C.gold, x, y, 2, 2); g.R(C.gold, x + 4, y + 4, 2, 2); g.R(C.cream, x + 2, y + 1, 2, 1); };
// 迷你 Clawd（召唤出来的小帮手），脚底在 y+7
const mini = (g, x, y, step, waving) => {
  g.R(C.body, x, y, 8, 5); g.R(C.eye, x + 1, y + 1, 1, 2); g.R(C.eye, x + 6, y + 1, 1, 2);
  [0, 2, 5, 7].forEach((lx, i) => g.R(C.body, x + lx, y + 5, 1, step && i % 2 === step - 1 ? 1 : 2));
  if (HAS_FLOWER) g.art(['.T.', 'TYT', '.T.'], x + 4, y - 3, TINT);
  if (waving) g.R(C.body, x + 8, y - 2, 2, 3); else g.R(C.body, x + 8, y + 2, 1, 2);
  g.R(C.body, x - 1, y + 2, 1, 2);
};

const moves = {
  idle: ['发呆', seq(48, (g, t) => clawd(g, {
    eyes: t === 22 || t === 23 || t === 45 ? 'shut' : 'open', lx: span(t, 30, 40) ? 1 : 0,
    flower: { dx: span(t, 8, 11) ? 1 : 0 },
  }))],

  look: ['东张西望', seq(48, (g, t) => {
    const turn = span(t, 6, 18) ? -1 : span(t, 24, 36) ? 1 : 0;
    const bump = [4, 5, 18, 19, 22, 23, 36, 37].includes(t);
    clawd(g, { turn, sq: bump ? 1 : 0, lx: span(t, 12, 18) ? -1 : span(t, 30, 36) ? 1 : 0, eyes: t === 41 || t === 42 ? 'shut' : 'open' });
  })],

  wave: ['招手', seq(30, (g, t) => {
    if (t < 3 || t > 26) return clawd(g, { sq: t === 1 || t === 28 ? 1 : 0 });
    const hi = Math.floor(t / 3) % 2;
    clawd(g, { eyes: 'happy', lean: 1, armR: hi ? -8 : -7, armRX: hi ? 2 : 0, armL: 1 });
  })],

  hop: ['开心蹦', seq(26, (g, t) => {
    const air = [-3, -6, -8, -9, -9, -8, -6, -3];
    if (t < 3) clawd(g, { sq: t ? 2 : 1, armL: 2, armR: 2, eyes: t ? 'shut' : 'open' });
    else if (t === 3) clawd(g, { sq: -1, armL: -4, armR: -4 });
    else if (t < 12) clawd(g, { dy: air[t - 4], armL: -7, armR: -7, eyes: 'happy', legs: [3, 4, 4, 3] });
    else if (t < 15) clawd(g, { sq: 2, armL: 1, armR: 1, eyes: 'happy' });
    else clawd(g, { dy: t < 17 ? -1 : 0, eyes: t < 22 ? 'happy' : 'open' });
    dust(g, t, 12);
  })],

  pet: ['摸摸头', seq(36, (g, t) => {
    const low = t % 8 < 4;
    clawd(g, { sq: low ? 1 : 0, eyes: 'happy', armL: -2, armR: -2, flower: { dx: low ? 1 : 0 } });
    if (span(t, 4, 24)) g.art(SPR.heart, 40, 18 - (t - 4) * 0.7, C.red);
    if (span(t, 16, 36)) g.art(SPR.heart, 8, 20 - (t - 16) * 0.7, C.red);
  })],

  cookie: ['吃饼干', seq(54, (g, t) => {
    const bites = [16, 26, 36].filter(b => t >= b).length, gone = t >= 42;
    const nom = [14, 15, 24, 25, 34, 35, 40, 41].includes(t), holding = span(t, 8, 42);
    const arms = holding ? null : 0;
    clawd(g, {
      sq: nom || t === 8 || t === 9 ? 1 : 0, armL: arms, armR: arms,
      eyes: t < 8 ? 'wide' : nom ? 'shut' : gone ? 'happy' : 'open', ly: t < 5 ? -1 : 0,
    });
    if (!gone) {
      const y = t < 8 ? mix(ramp(t, 0, 7), -3, 27) : nom ? 26 : 27;
      SPR.cookie.forEach((row, j) => [...row].forEach((ch, i) => {
        if (ch === '.' || j < bites * 2 + (bites && i % 3 === 0 ? 1 : 0)) return;
        g.R(ch === 'd' ? C.chip : C.cookie, 23 + i, y + j);
      }));
    }
    if (holding) for (const x of [19, 30]) { g.R(C.shade, x, 29, 5, 5); g.R(C.body, x + 1, 30, 3, 3); }
    for (const b of [16, 26, 36]) {
      const k = t - b;
      if (k < 0 || k > 5) continue;
      g.R(C.cookie, 20 - k, 29 + k * k * 0.3); g.R(C.cookie, 33 + k, 28 + k * k * 0.35); g.R(C.chip, 24 - k * 0.5, 31 + k);
    }
    if (span(t, 42, 52)) g.art(SPR.spark, 41, 18, C.gold);
  })],

  sneeze: ['打喷嚏', seq(54, (g, t) => {
    let fly = null;
    if (span(t, 16, 29)) { const u = ramp(t, 16, 28); fly = [mix(u, 30, 6), mix(u, 17, 32) - 14 * Math.sin(Math.PI * u)]; }
    else if (span(t, 29, 40)) fly = [6, 32];
    else if (span(t, 40, 47)) { const u = ramp(t, 40, 47); fly = [mix(u, 6, 30), mix(u, 32, 17) - 12 * Math.sin(Math.PI * u)]; }
    const p = { flower: fly ? false : {} };
    if (t < 10) Object.assign(p, { eyes: t < 6 ? 'open' : 'shut', flower: { dx: t % 4 < 2 ? 1 : 0 } });
    else if (t < 16) Object.assign(p, { eyes: 'squeeze', lean: -2, sq: t < 12 ? 0 : -1 });
    else if (t < 20) Object.assign(p, { eyes: 'squeeze', lean: 3, sq: 2, armL: -3, armR: -3 });
    else if (t < 24) Object.assign(p, { eyes: 'shut', sq: 1 });
    else if (t < 34) Object.assign(p, { eyes: 'wide', turn: -1 });
    else if (t < 40) Object.assign(p, { turn: -1, sq: 1 });
    else if (t < 47) Object.assign(p, { lx: -1, ly: -1 });
    else Object.assign(p, { eyes: 'happy', sq: t < 49 ? 1 : 0, flower: { dy: t < 49 ? 1 : 0 } });
    clawd(g, p);
    if (fly && HAS_FLOWER) g.art(FLOWER, fly[0], fly[1], TINT);
    const k = t - 16;
    if (k >= 0 && k < 6) [[0, -0.6], [2, 0.2], [1, 0.9], [4, -0.1], [3, 0.6]].forEach(([a, s]) => g.R(C.grey, 38 + a + k * 2, 28 + s * k * 2));
  })],

  water: ['给花浇水', seq(54, (g, t) => {
    const pour = span(t, 4, 30), bloom = span(t, 30, 48);
    clawd(g, {
      armR: pour ? -8 : 0, armRX: pour ? 1 : 0, eyes: bloom ? 'happy' : 'open', lx: pour ? 1 : 0, ly: pour ? -1 : 0,
      sq: t === 30 || t === 31 ? 1 : 0, flower: { big: bloom, dx: pour && t % 6 < 3 ? 1 : 0 },
    });
    if (pour) {
      g.R(C.grey, 37, 10, 8, 6); g.R(C.dark, 37, 15, 8, 1); g.R(C.dark, 39, 8, 5, 1); g.R(C.dark, 44, 9, 1, 3);
      line(g, C.grey, 37, 13, 34, 10); g.R(C.dark, 33, 9, 2, 3);
      if (t >= 8) for (let i = 0; i < 3; i++) { const k = (t + i * 2) % 6; g.R(C.blue, 33 - i - k * 0.2, 12 + k, 1, 2); }
    }
    if (bloom) {
      const k = Math.floor(t / 3) % 3;
      if (k !== 0) g.art(SPR.spark, 23, 12, C.gold);
      if (k !== 1) g.art(SPR.spark, 39, 15, C.gold);
      if (k !== 2) g.art(SPR.spark, 36, 6, C.gold);
    }
  })],

  butterfly: [HAS_FLOWER ? '蝴蝶停花上' : '蝴蝶停头上', seq(66, (g, t) => {
    let x, y;
    const perch = HAS_FLOWER ? 14 : 17;                                    // 有花停花上，没花就停头顶
    if (t < 22) { const u = ramp(t, 0, 22); x = mix(u, 48, 29); y = mix(u, 2, perch) + Math.sin(t * 0.9) * 2 * (1 - u); }
    else if (t < 46) { x = 29; y = perch; }
    else { const u = ramp(t, 46, 62); x = mix(u, 29, 2); y = mix(u, perch, -3) + Math.sin(t * 0.9) * 2 * u; }
    const p = {};
    if (t < 22) Object.assign(p, { lx: 1, ly: -1 });
    else if (t < 46) Object.assign(p, { lx: 1, ly: -1, eyes: t === 36 || t === 37 ? 'shut' : 'wide' });
    else if (t < 60) Object.assign(p, { lx: t < 52 ? 0 : -1, ly: -1 });
    else Object.assign(p, { eyes: 'happy' });
    clawd(g, p);
    const sitting = span(t, 22, 46);
    const open = sitting ? t % 10 < 6 : t % 4 < 2;
    if (t < 62) g.art(open ? SPR.wingsOpen : SPR.wingsShut, x, y, { b: C.blue, w: C.cream, k: C.grey });
  })],

  umbrella: ['撑伞听雨', seq(48, (g, t) => {
    clawd(g, { armR: -7, eyes: span(t % 48, 16, 40) ? 'happy' : 'open', lean: span(t % 24, 6, 18) ? 1 : 0 });
    line(g, C.grey, 37, 11, 37, 18);
    g.R(C.dark, 29, 2, 1, 2);
    dome(g, 29, 4, 17, 8);
    [[2, 0], [7, 17], [10, 31], [50, 8], [53, 26], [47, 35], [4, 22]].forEach(([x, o]) => {
      const y = ((t * 3 + o) % 42) - 5;
      g.R(C.blue, x, y, 1, 2);
      if (y > 33) { g.R(C.blue, x - 2, 36); g.R(C.blue, x + 2, 36); }
    });
    [[20, 3], [26, 11], [36, 7], [41, 14]].forEach(([x, o]) => { const y = ((t * 2 + o) % 12) - 5; if (y < 2) g.R(C.blue, x, y, 1, 2); });
  })],

  dance: ['跳舞', seq(48, (g, t) => {
    const c = t % 12, left = c < 6, mid = c % 6 >= 3;
    clawd(g, mid
      ? { sq: 1, dx: left ? -1 : 1, armL: -1, armR: -1, eyes: 'happy' }
      : { dx: left ? -3 : 3, lean: left ? -2 : 2, armL: left ? -7 : 1, armR: left ? 1 : -7, legs: left ? [4, 4, 3, 3] : [3, 3, 4, 4], eyes: 'happy' });
    const a = t % 24, b = (t + 12) % 24;
    if (a < 18) g.art(SPR.note, 2 + (a % 8 < 4 ? 1 : 0), 18 - a * 0.8, C.grey);
    if (b < 18) g.art(SPR.note, 49 - (b % 8 < 4 ? 1 : 0), 18 - b * 0.8, C.grey);
  })],

  sweep: ['扫地', seq(48, (g, t) => {
    const off = [0, 1, 3, 5, 6, 6, 6, 5, 3, 2, 1, 0][t % 12];
    clawd(g, { turn: 1, lean: off > 3 ? 1 : 0, sq: t % 12 > 8 ? 1 : 0, armR: null, eyes: span(t, 36, 44) ? 'happy' : 'open', ly: 1 });
    const bx = 38 + off;
    line(g, C.grey, 37, 23, bx + 2, 32);
    g.R(C.dark, bx, 32, 5, 2); g.R(C.cream, bx - 1, 34, 7, 2); g.R(C.cream, bx - 1, 36); g.R(C.cream, bx + 1, 36); g.R(C.cream, bx + 3, 36); g.R(C.cream, bx + 5, 36);
    g.R(C.body, 35, 26, 5, 4);                                    // 握着扫帚的手
    const k = (t % 12) - 3;
    if (k >= 0 && k < 5) { const s = k < 3 ? 2 : 1; g.R(C.grey, 47 + k, 35 - k, s, s); g.R(C.grey, 45 + k * 2, 33 - k, 1, 1); }
  })],

  think: ['想到啦', seq(54, (g, t) => {
    if (t < 30) {
      clawd(g, { lx: 1, ly: -1, legs: [4, 4, 4, t % 8 < 4 ? 3 : 4], eyes: t === 18 || t === 19 ? 'shut' : 'open' });
      [[39, 15, 6], [43, 12, 14], [48, 9, 22]].forEach(([x, y, from]) => { if (t >= from) g.R(C.grey, x, y, 2, 2); });
    } else {
      clawd(g, { dy: t < 34 ? -3 : t < 36 ? -1 : 0, sq: span(t, 36, 38) ? 1 : 0, eyes: t < 36 ? 'wide' : 'happy', armL: -6, armR: -6 });
      if (t < 48) g.art(SPR.bang, 41, t < 33 ? 9 : 10, C.gold);
    }
  })],

  ask: ['举手问你', seq(36, (g, t) => {
    const c = t % 12 < 6;
    clawd(g, { dy: t % 6 < 3 ? -2 : 0, armL: c ? -8 : -3, armR: c ? -3 : -8, eyes: 'wide', legs: t % 6 < 3 ? [3, 4, 4, 3] : [4, 4, 4, 4] });
    if (t % 12 < 9) g.art(SPR.bang, 42, 8, C.gold);
  })],

  done: ['撒花庆祝', seq(48, (g, t) => {
    const air = [-3, -6, -8, -9, -9, -9, -8, -8, -7, -6, -4, -2];
    if (t < 4) clawd(g, { sq: t < 2 ? 1 : 2, armL: 2, armR: 2 });
    else if (t < 16) clawd(g, { dy: air[t - 4], armL: -8, armR: -8, eyes: 'happy', legs: [3, 4, 4, 3] });
    else if (t < 19) clawd(g, { sq: 2, eyes: 'happy', armL: 1, armR: 1 });
    else if (span(t, 24, 30)) clawd(g, { dy: [-2, -4, -4, -3, -2, -1][t - 24], armL: -7, armR: -7, eyes: 'happy' });
    else clawd(g, { armL: t < 40 ? -6 : 0, armR: t < 40 ? -6 : 0, eyes: 'happy' });
    dust(g, t, 16);
    const hues = [TINT.P, TINT.T, TINT.Y, C.red, C.cream];
    for (let i = 0; i < 22; i++) {
      const y = -6 - ((i * 7) % 17) + (t - 5) * (1 + (i % 3) * 0.35);
      if (t < 5 || y < -3 || y > 35) continue;
      const x = ((i * 23) % 51) + 2 + (Math.floor((t + i) / 3) % 2);
      g.R(hues[i % 5], x, y, (t + i) % 4 < 2 ? 2 : 1, (t + i) % 4 < 2 ? 1 : 2);
    }
  })],

  pout: ['赌气', seq(42, (g, t) => {
    if (t < 4) return clawd(g, { sq: 1, eyes: 'shut' });
    if (t < 33) {
      const stomp = t % 10 < 2;
      clawd(g, { turn: -1, lean: -2, eyes: 'shut', armL: 2, armR: 2, sq: stomp ? 1 : 0, legs: [4, 4, t % 10 >= 8 ? 2 : 4, 4] });
      if (t % 8 < 5) g.art(SPR.anger, 38, t % 8 < 2 ? 11 : 12, C.red);
      dust(g, t, 10, 18, 36); dust(g, t, 20, 18, 36);
    } else clawd(g, { turn: t < 39 ? -1 : 0, eyes: 'open', lx: t < 39 ? 3 : 0 });
  })],

  star: ['接住星星', seq(60, (g, t) => {
    const caught = t >= 30, bloom = span(t, 30, 50);
    const p = { flower: { big: bloom } };
    if (t < 8) Object.assign(p, { lx: 1, ly: -1 });
    else if (!caught) Object.assign(p, { lx: 1, ly: -1, eyes: 'wide', armL: t > 22 ? -6 : 0, armR: t > 22 ? -6 : 0, sq: t > 26 ? 1 : 0 });
    else Object.assign(p, { dy: t < 34 ? -3 : t < 36 ? -1 : 0, eyes: 'happy', armL: t < 50 ? -6 : 0, armR: t < 50 ? -6 : 0 });
    clawd(g, p);
    if (t < 8) g.art(t % 4 < 2 ? SPR.star : SPR.spark, t % 4 < 2 ? 46 : 47, t % 4 < 2 ? 0 : 1, C.gold);
    else if (!caught) {
      const u = ramp(t, 8, 30), x = mix(u * u, 46, 30), y = mix(u * u, 0, 15);
      g.art(SPR.star, x, y, C.gold);
      if (u > 0.3) { g.R(C.cream, x + 6, y - 1, 2, 1); g.R(C.cream, x + 9, y - 3); }
    } else if (t < 52) {
      const k = t - 30;
      if (k < 6) [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([a, b]) => g.R(C.gold, 32 + a * (3 + k * 2), 17 + b * (2 + k * 2), 2, 2));
      else { if (t % 6 < 4) g.art(SPR.spark, 23, 12, C.gold); if (t % 6 > 1) g.art(SPR.spark, 40, 11, C.gold); }
    }
  })],

  // ———— 桌面上用的：走路、被拎、下落 ————
  walk: ['横着走', seq(24, (g, t) => {
    // 8 帧一步：身子抬 1 格时着地的腿伸长 1 格，抬起的腿离地 1~2 格；朝右画，朝左由桌宠镜像
    const k = t % 8, up = k !== 0 && k !== 4, lift = k === 2 || k === 6 ? 3 : 4;
    const legs = !up ? [4, 4, 4, 4] : k < 4 ? [lift, 5, lift, 5] : [5, lift, 5, lift];
    clawd(g, { dy: up ? -1 : 0, legs, lx: 1, eyes: t === 13 ? 'shut' : 'open', armL: k < 4 ? 1 : 0, armR: k < 4 ? 0 : 1, flower: { dx: k >= 2 && k < 6 ? -1 : 0 } });
  })],

  stretch: ['伸懒腰', seq(48, (g, t) => {
    if (t < 4) clawd(g, { sq: t < 2 ? 0 : 1, eyes: t < 2 ? 'open' : 'shut' });
    else if (t < 30) {
      const lean = span(t, 14, 20) ? -2 : span(t, 20, 26) ? 2 : 0;
      clawd(g, { sq: -1, dy: -1, legs: [5, 5, 5, 5], armL: -8, armR: -8, eyes: 'shut', lean, flower: { dy: -1 } });
      if (span(t, 6, 14)) g.R(C.dark, 26, 24, 2, t % 4 < 2 ? 2 : 3);            // 哈欠
    } else if (t < 34) clawd(g, { sq: 2, armL: 2, armR: 2, eyes: 'shut' });
    else clawd(g, { eyes: 'happy', sq: t < 36 ? 1 : 0 });
    if (span(t, 36, 46) && t % 6 < 4) g.art(SPR.spark, 40, 14, C.gold);
  })],

  carried: ['被拎起来', seq(24, (g, t) => {
    const kick = Math.floor(t / 3) % 2, k = t % 24;
    clawd(g, {
      sq: -1, dy: -2, legs: kick ? [6, 4, 6, 4] : [4, 6, 4, 6], armL: -5, armR: -5, armLX: kick ? -1 : 0, armRX: kick ? 0 : 1,
      eyes: k < 18 ? 'wide' : 'open', flower: { dx: kick ? 1 : 0 },
    });
    if (span(k, 4, 14)) g.R(C.blue, 37, 15 + (k - 4) * 0.5, 1, 2);            // 一滴汗
  })],

  fall: [HAS_FLOWER ? '花花竹蜻蜓' : '撑伞飘下来', seq(12, (g, t) => {
    // 有花：头上的紫菀转成竹蜻蜓；没花：撑开红白小伞。桌宠据此把下落速度压得很小
    if (!HAS_FLOWER) {
      const s = t % 12 < 6 ? 0 : 1;
      clawd(g, { dy: -1, legs: [5, 5, 5, 5], armL: -8, armR: -8, eyes: 'happy', lean: s ? 1 : -1 });
      dome(g, 27 + s, 7, 14, 6);
      line(g, C.grey, 14 + s, 12, 16, 16); line(g, C.grey, 40 + s, 12, 38, 16);
      for (const [wx, o] of [[8, 8], [46, 2]]) g.R(C.grey, wx, 34 - ((t * 3 + o * 3) % 24), 1, 3);
      return;
    }
    const b = clawd(g, { dy: -1, legs: [5, 5, 5, 5], armL: -2, armR: -2, armLX: -1, armRX: 1, eyes: 'happy', flower: false });
    const x = b.cx + 5, y = b.top - 3, p = t % 4;
    g.R(TINT.P, x, y + 1, 1, 2);                                           // 花茎
    const half = [6, 3, 1, 3][p];
    g.R(TINT.P, x - half, y, half * 2 + 1, 1);
    if (p === 0) { g.R(TINT.T, x - half - 1, y); g.R(TINT.T, x + half + 1, y); }
    if (p === 1) { g.R(TINT.T, x - 5, y - 1, 2, 1); g.R(TINT.T, x + 4, y + 1, 2, 1); }
    if (p === 3) { g.R(TINT.T, x - 5, y + 1, 2, 1); g.R(TINT.T, x + 4, y - 1, 2, 1); }
    g.R(TINT.Y, x, y);
    for (const [wx, o] of [[11, 0], [43, 5], [8, 8], [46, 2]]) g.R(C.grey, wx, 34 - ((t * 3 + o * 3) % 24), 1, 3);  // 往上掠过的风
  })],

  land: ['落地', seq(14, (g, t) => {
    if (t < 3) clawd(g, { sq: 2, dy: 1, legs: [3, 3, 3, 3], armL: 2, armR: 2, eyes: 'shut', flower: { dy: 2 } });
    else if (t < 5) clawd(g, { sq: 1, eyes: 'shut', flower: { dy: 1 } });
    else if (t < 7) clawd(g, { sq: -1, dy: -1, legs: [5, 5, 5, 5], eyes: 'happy', flower: { dy: -1 } });
    else clawd(g, { eyes: t < 12 ? 'happy' : 'open' });
    dust(g, t, 0);
  })],

  sleep: ['打盹', seq(48, (g, t) => {
    const deep = t % 24 < 12;
    clawd(g, { dy: 2, legs: [2, 2, 2, 2], sq: deep ? 2 : 1, eyes: 'shut', armL: 2, armR: 2, flower: { dx: 1, dy: deep ? 1 : 0 } });
    for (const o of [0, 16, 32]) {
      const k = (t + o) % 48;
      if (k < 30) g.art(k < 12 ? SPR.zs : SPR.z, 38 + k * 0.3 + (Math.floor(k / 6) % 2), 20 - k * 0.6, C.grey);
    }
  })],

  // ———— 跟着 AI 干活演的 ————
  typing: ['敲电脑', seq(36, (g, t) => {
    const k = Math.floor(t / 2) % 2;
    clawd(g, { armL: k ? 1 : 0, armR: k ? 0 : 1, ly: 1, eyes: t === 20 || t === 21 ? 'shut' : 'open', sq: t % 12 === 0 ? 1 : 0 });
    g.R(C.grey, 18, 28, 19, 7); g.R(C.dark, 18, 34, 19, 1);                 // 屏幕背面
    if (HAS_FLOWER) g.art(FLOWER, 25, 29, TINT);                           // 背面的小紫菀标
    else g.art(SPR.star, 25, 29, C.gold);
    g.R(C.dark, 15, 35, 25, 2);                                            // 底座
    for (const [x, o] of [[12, 0], [41, 7], [14, 11], [39, 15]]) {          // 两边冒出来的代码碎屑，别挡脸
      const a = (t + o) % 18;
      if (a < 10) g.R(a % 3 ? C.blue : C.cream, x + (a % 4 < 2 ? 0 : 1), 27 - a, 2, 1);
    }
  })],

  // 回合在进行、又没有具体工具事件时，laptop 和 ponder 轮流演。
  // 和 typing 的区别：typing 的电脑立在身前，只见屏幕背面；这里坐在地上，电脑是侧视的，两只手轮流敲。
  laptop: ['坐着敲电脑', seq(72, (g, t) => {
    const rest = span(t, 48, 62), k = Math.floor(t / 2) % 2;               // 敲一阵，停下来看看屏幕，再接着敲
    const bob = !rest && t % 12 < 2 ? 1 : 0;                                 // 敲得起劲，身子跟着一沉
    g.R(C.grey, 47, 35, 1, 1); g.R(C.dark, 37, 36, 11, 1); g.R(C.grey, 37, 35, 10, 1);   // 底座
    for (let j = 0; j < 8; j++) { const x = 47 + (j >> 1); g.R(C.lens, x, 34 - j); g.R(C.grey, x + 1, 34 - j); }   // 往后仰的屏幕，亮面朝 Clawd
    g.R(C.shade, 35, rest ? 32 : 31 + k, 7, 3);                            // 远处那只手
    clawd(g, { turn: 1, sq: 1 + bob, dy: 2, legs: [2, 2, 2, 2], lx: -1, ly: rest ? 0 : 1, armL: null, armR: null, eyes: t === 54 || t === 55 ? 'shut' : 'open' });
    g.R(C.body, 32, rest ? 31 : 32 - k, 7, 3);  // 近处这只手，从身前伸出去
  })],

  ponder: ['挠头想事情', seq(72, (g, t) => {
    const tap = t % 12 < 3, n = Math.floor(t / 8) % 4, up = Math.floor(t / 18) % 2;
    clawd(g, { lx: up ? 1 : 0, ly: -1, armR: -5, armRX: -(Math.floor(t / 3) % 2 && t % 36 < 18), legs: [4, 4, 4, tap ? 3 : 4], eyes: t === 34 || t === 35 ? 'shut' : 'open' });
    g.R(C.cream, 41, 17, 2, 2); g.R(C.cream, 43, 13, 3, 3);                // 往上冒的想法泡泡
    g.R(C.cream, 43, 4, 13, 7); g.R(C.cream, 42, 5, 15, 5); g.R(C.cream, 45, 3, 9, 9);
    for (let i = 0; i < n; i++) g.R(C.dark, 45 + i * 4, 7, 2, 2);          // 点点点
  })],

  read: ['戴眼镜看书', seq(48, (g, t) => {
    const k = t % 24, flip = span(k, 20, 24);
    clawd(g, { armL: null, armR: null, lx: flip ? 0 : k < 10 ? -1 : 1, ly: 1, eyes: t === 30 || t === 31 ? 'shut' : 'open', flower: { dx: k === 0 ? 1 : 0 } });
    for (const x of [19, 29]) {                                            // 圆眼镜
      g.R(C.dark, x + 1, 23, 4, 1); g.R(C.dark, x + 1, 26, 4, 1); g.R(C.dark, x, 24, 1, 2); g.R(C.dark, x + 5, 24, 1, 2);
    }
    g.R(C.dark, 25, 24, 4, 1);
    g.R(C.red, 16, 34, 23, 1); g.R(C.red, 16, 28, 1, 6); g.R(C.red, 38, 28, 1, 6);   // 书皮
    g.R(C.paper, 17, 28, 10, 6); g.R(C.paper, 28, 28, 10, 6); g.R(C.dark, 27, 28, 1, 6);
    for (const y of [30, 32]) { g.R(C.grey, 19, y, 6, 1); g.R(C.grey, 30, y, 6, 1); }
    if (flip) {
      const p = k - 20;
      if (p === 0) g.R(C.paper, 28, 27, 10, 2);
      else if (p === 1) g.R(C.paper, 27, 25, 2, 8);
      else if (p === 2) g.R(C.paper, 17, 27, 10, 2);
    }
    hand(g, 13, 29); hand(g, 38, 29);
  })],

  write: ['羽毛笔写字', seq(36, (g, t) => {
    const i = Math.floor(t / 12), u = ramp(t % 12, 0, 9), lens = [4, 5, 6];
    clawd(g, { turn: 1, armR: null, lx: 1, ly: 1, lean: 1, eyes: t % 12 === 11 ? 'happy' : 'open' });
    paper(g, 40, 25, false);
    for (let j = 0; j < 3; j++) {                                          // 已经写好的行 + 正在写的行
      const n = j < i ? lens[j] : j === i ? Math.round(u * lens[j]) : 0;
      if (n) g.R(C.grey, 42, 29 + j * 2, n, 1);
    }
    const tx = 42 + Math.round(u * lens[i]), ty = 29 + i * 2 - (t % 2 && u < 1 ? 1 : 0);
    line(g, C.dark, tx, ty, tx + 4, ty - 12);                               // 笔杆
    for (let s = 5; s <= 11; s++) { g.R(TINT.P, tx + Math.round(s / 3) - 1, ty - s); if (s > 6) g.R(TINT.T, tx + Math.round(s / 3) + 1, ty - s); }
    hand(g, tx, ty - 5);
    if (t % 12 === 10) g.art(SPR.spark, 51, 24, C.gold);
  })],

  search: ['拿放大镜找', seq(36, (g, t) => {
    let x, y, turn = 0;
    if (t < 24) {
      x = Math.round(27 + 17 * Math.cos((t / 24) * 2 * Math.PI)); y = 28 + (t % 6 < 3 ? 0 : -1);
      turn = x < 22 ? -1 : x > 32 ? 1 : 0;
    } else { x = 32; y = 24; }
    clawd(g, { turn, lx: turn, ly: t < 24 ? 1 : 0, armL: x < 27 ? null : 0, armR: x >= 27 ? null : 0, eyes: t === 10 ? 'shut' : 'open' });
    const side = x >= 27 ? 1 : -1;
    g.R(C.lens, x - 2, y - 2, 5, 5); g.R(C.lens, x - 3, y - 1, 7, 3); g.R(C.lens, x - 1, y - 3, 3, 7);
    if (t >= 24) { g.R(C.eye, x - 1, y - 2, 3, 4); g.R(C.paper, x - 1, y - 2); }  // 放大镜后面的大眼睛
    g.art(SPR.ring, x - 3, y - 3, C.dark);
    const hx = t < 24 ? x - side * 6 : x + 3, hy = y + 3;
    line(g, C.chip, x - side * 3, y + 2, hx + (t < 24 ? 0 : 1), hy, 2);
    hand(g, t < 24 ? hx - (side > 0 ? 3 : 0) : hx, hy);
  })],

  web: ['望远镜看看', seq(36, (g, t) => {
    const s = Math.round(Math.sin((t / 36) * 2 * Math.PI) * 2);
    clawd(g, { turn: 1, lean: -1, armL: null, armR: null, eyes: 'shut', ly: -1 });
    const ex = 46, ey = 11 + s;
    line(g, C.gold, 34, 21, ex, ey, 3);                                    // 镜筒
    line(g, C.chip, 38, 18 + Math.round(s / 3), 39, 20 + Math.round(s / 3), 1);
    g.R(C.dark, 32, 20, 3, 4);                                             // 目镜
    g.R(C.blue, ex + 1, ey, 2, 3);                                         // 物镜
    hand(g, 35, 23); hand(g, 39, 17 + Math.round(s / 2));
    [[54, 2, 0], [60, 10, 4], [50, -6, 8], [66, -2, 2]].forEach(([x, y, o]) => {
      if ((t + o) % 12 < 8) g.art((t + o) % 12 < 4 ? SPR.spark : ['#'], x, y, C.gold);
    });
    if (t >= 16) {                                                         // 看到的小星球
      const px = 58, py = -9;
      g.R(C.blue, px - 2, py - 1, 5, 3); g.R(C.blue, px - 1, py - 2, 3, 5);
      g.R(TINT.T, px - 4, py, 9, 1);
    }
  })],

  smash: ['抡锤砸文件', seq(60, (g, t) => {
    // 0–33 变出文件、掏锤、蓄力（桌宠允许在这段里取消）；34 砸中；之后烟消云散
    const H = 34;
    if (t < 9) clawd(g, { turn: 1, lx: 1, eyes: t < 3 ? 'open' : 'wide', sq: t === 8 ? 1 : 0 });
    else if (t < 16) clawd(g, { turn: 1, lx: 1, armR: 0, eyes: 'happy' });
    else if (t < 30) clawd(g, { turn: 1, lx: 1, armR: -8, lean: -1, dx: t % 4 < 2 ? 0 : -1, eyes: 'squeeze' });
    else if (t < H) clawd(g, { turn: 1, lx: 1, armR: t < 32 ? -4 : 0, lean: 1, eyes: 'wide' });
    else if (t < 46) clawd(g, { turn: 1, lx: 1, armR: 0, sq: t < 36 ? 1 : 0, eyes: t < 37 ? 'shut' : 'happy' });
    else clawd(g, { eyes: 'happy', armL: t % 4 < 2 ? -1 : 0, armR: t % 4 < 2 ? 0 : -1, sq: t === 46 ? 1 : 0 });

    if (t < 2) poof(g, 47, 30, t + 1);
    else if (t < H) paper(g, 42, 25);
    else if (t < 44) g.art(FLAT, 41, 33, { o: C.dark, w: C.paper, g: C.grey });
    else poof(g, 47, 34, t - 44);

    if (span(t, 9, 16)) { line(g, C.cookie, 37, 15, 37, 26, 2); hammerH(g, 33, 10); }
    else if (span(t, 16, 30)) { line(g, C.cookie, 37, 16, 34, 6, 2); hammerH(g, 30, 1); }
    else if (span(t, 30, 32)) { line(g, C.cookie, 38, 21, 45, 13, 2); hammerD(g, 43, 7); }
    else if (span(t, 32, H)) { line(g, C.cookie, 38, 25, 45, 24, 2); hammerV(g, 46, t === 32 ? 14 : 18); }
    else if (span(t, H, 44)) { line(g, C.cookie, 38, 26, 45, 27, 2); hammerV(g, 46, t === 36 ? 22 : 24); }
    else if (t < 48) poof(g, 48, 26, t - 44);

    if (span(t, 16, 30) && t % 4 < 2) { g.R(C.gold, 23, 1); g.R(C.gold, 36, 0); }   // 蓄力时锤子边上闪一下
    if (span(t, H, H + 2)) {                                                // 砸中：冲击线
      [[-6, -1], [7, -1], [-5, -4], [6, -4]].forEach(([a, b]) => g.R(C.dark, 47 + a, 32 + b, 2, 1));
    }
    if (span(t, H, H + 12)) {                                              // 碎纸片
      const k = t - H;
      [[-1.4, -2.2], [1.6, -2.6], [-0.6, -3], [2.4, -1.4], [-2.2, -1.2]].forEach(([vx, vy], i) => {
        const y = 32 + vy * k + 0.35 * k * k;
        if (y < 37) g.R(i % 2 ? C.paper : C.grey, 47 + vx * k, y, 2, 1);
      });
    }
    if (span(t, H, H + 8) && t % 4 < 2) { g.art(SPR.spark, 39, 20, C.gold); g.art(SPR.spark, 54, 22, C.gold); }
    if (span(t, 50, 58) && t % 6 < 4) g.art(SPR.spark, 41, 16, C.gold);
  })],

  summon: ['召唤小帮手', seq(48, (g, t) => {
    if (t < 9) clawd(g, { armL: -7, armR: -7, eyes: 'squeeze', dx: t % 2 ? 1 : 0 });
    else if (t < 24) clawd(g, { eyes: 'happy', sq: t < 11 ? 1 : 0 });
    else clawd(g, { eyes: 'happy', armR: t < 34 ? (t % 6 < 3 ? -8 : -7) : 0, armRX: t < 34 && t % 6 < 3 ? 1 : 0 });
    if (t < 9 && t % 3 < 2) { g.art(SPR.spark, 10, 14, C.gold); g.art(SPR.spark, 41, 13, C.gold); }
    if (span(t, 8, 13)) poof(g, 46, 31, t - 8);
    if (span(t, 11, 30)) mini(g, 42, 30 - ([3, 5, 5, 3, 1][t - 12] || 0), 0, span(t, 24, 30) && t % 4 < 2);
    else if (span(t, 30, 48)) { const x = 42 + (t - 30) * 2; if (x < 76) mini(g, x, 30 - (t % 4 < 2 ? 1 : 0), 1 + (t % 2), false); }
  })],

  oops: ['晕乎乎', seq(36, (g, t) => {
    if (t < 2) clawd(g, { sq: 1, eyes: 'wide' });
    else if (t < 8) clawd(g, { dy: [-2, -3, -3, -2, -1, 0][t - 2], eyes: 'wide', armL: -6, armR: -6 });
    else if (t < 26) clawd(g, { eyes: 'squeeze', lean: t % 8 < 4 ? -1 : 1 });
    else if (t < 30) clawd(g, { eyes: 'shut', dx: t % 2 ? 1 : -1 });
    else clawd(g, {});
    if (span(t, 2, 10)) g.art(SPR.bang, 41, 10, C.red);
    if (span(t, 8, 26)) for (let i = 0; i < 3; i++) {
      const a = t * 0.5 + i * 2.09;
      g.art(SPR.spark, 26 + 9 * Math.cos(a), 13 + 2.5 * Math.sin(a), C.gold);
    }
    if (t >= 30) g.R(C.blue, 36, 18 + (t - 30) * 0.6, 1, 2);
  })],

  // ———— 和用户玩的 ————
  dizzy: ['摔晕了', seq(40, (g, t) => {
    // 砸扁 → ×× 眼摇晃、头顶绕星星 → 甩甩头 → 回过神来抹汗
    if (t < 3) clawd(g, { sq: 2, dy: 1, legs: [3, 3, 3, 3], armL: 2, armR: 2, eyes: 'swirl' });   // 花别压低，会盖住右眼的 ×
    else if (t < 26) clawd(g, { sq: t < 6 ? 1 : 0, eyes: 'swirl', lean: t % 8 < 4 ? -1 : 1, armL: 1, armR: 1, flower: { dx: t % 8 < 4 ? -1 : 1 } });
    else if (t < 32) clawd(g, { eyes: 'shut', dx: t % 2 ? 1 : -1 });
    else clawd(g, { eyes: t < 35 ? 'open' : 'happy', armR: span(t, 33, 38) ? -5 : 0 });
    dust(g, t, 0);
    if (span(t, 3, 28)) for (let i = 0; i < 4; i++) {                       // 头顶一圈小星星，前半圈在前、后半圈被头挡住一点
      const a = t * 0.45 + i * (Math.PI / 2), x = 27 + 11 * Math.cos(a), y = 16 + 2.5 * Math.sin(a);
      if (i % 2) g.art(SPR.spark, x - 1, y - 1, C.gold); else g.R(C.cream, x, y, 1, 1);
    }
    if (span(t, 33, 40)) g.R(C.blue, 37, 18 + (t - 33) * 0.7, 1, 2);
  })],

  startle: ['吓一跳', seq(28, (g, t) => {
    // 从打盹的姿势惊醒：弹起来、举手、头上冒感叹号，落地后左右看看
    if (t < 2) clawd(g, { dy: 2, legs: [2, 2, 2, 2], sq: 1, eyes: 'shut', armL: 2, armR: 2, flower: { dx: 1 } });
    else if (t < 4) clawd(g, { dy: 1, legs: [3, 3, 3, 3], sq: 1, eyes: 'wide', armL: 1, armR: 1 });
    else if (t < 12) clawd(g, { dy: [-4, -7, -8, -8, -7, -5, -3, -1][t - 4], legs: [5, 5, 5, 5], sq: -1, eyes: 'wide', armL: -8, armR: -8, flower: { dy: -2 } });
    else if (t < 15) clawd(g, { sq: 2, eyes: 'wide', armL: 1, armR: 1 });
    else clawd(g, { eyes: 'open', lx: span(t, 16, 21) ? -1 : span(t, 21, 26) ? 1 : 0, turn: span(t, 16, 21) ? -1 : span(t, 21, 26) ? 1 : 0 });
    if (span(t, 3, 16)) g.art(SPR.bang, 39, t < 5 ? 10 : 7, C.red);
    if (span(t, 4, 9)) { g.R(C.dark, 14, 18, 2, 1); g.R(C.dark, 39, 18, 2, 1); g.R(C.dark, 16, 15, 1, 2); g.R(C.dark, 38, 15, 1, 2); }   // 惊吓线
    dust(g, t, 12);
    if (span(t, 18, 28)) g.R(C.blue, 37, 18 + (t - 18) * 0.6, 1, 2);
  })],

  giggle: ['咯咯笑', seq(24, (g, t) => {
    // 被按住挠痒：左右扭、笑眯眼、两只手乱挥，身边冒小音符
    const k = t % 6, side = k < 3 ? -1 : 1;
    clawd(g, {
      dx: side, sq: t % 4 < 2 ? 1 : 0, lean: side, eyes: t % 12 < 9 ? 'happy' : 'squeeze',
      armL: k < 3 ? -3 : 1, armR: k < 3 ? 1 : -3, legs: k < 3 ? [4, 3, 4, 4] : [4, 4, 3, 4],
      flower: { dx: side },
    });
    for (const [x, o] of [[10, 0], [42, 12]]) {
      const a = (t + o) % 24;
      if (a < 14) g.art(SPR.note, x + (Math.floor(a / 4) % 2), 22 - a * 0.7, a < 7 ? C.red : C.gold);
    }
    if (t % 8 < 2) { g.R(C.cookie, 17, 27); g.R(C.cookie, 37, 26); }         // 抖出来的小汗点
  })],

  pounce: ['扑光标', seq(36, (g, t) => {
    // 盯住头顶的光标 → 压低身子扭屁股 → 一蹦老高、两手在头顶一合（第 19~21 帧最高）→ 落地得意
    const air = [-4, -8, -11, -12, -12, -11, -8, -5, -2];
    if (t < 4) clawd(g, { eyes: 'wide', ly: -1, sq: t === 1 ? 1 : 0 });
    else if (t < 14) {
      const s = Math.floor(t / 2) % 2 ? 1 : -1;
      clawd(g, { sq: 2, dy: 1, legs: [3, 3, 3, 3], dx: s, lean: -s, ly: -1, armL: 2, armR: 2, flower: { dx: -s } });
      if (t % 4 < 2) { g.R(C.grey, 12, 31, 2, 1); g.R(C.grey, 41, 31, 2, 1); }   // 扭屁股的小速度线
    } else if (t < 16) clawd(g, { sq: -1, dy: -1, legs: [5, 5, 5, 5], armL: -4, armR: -4, eyes: 'wide', ly: -1 });
    else if (t < 25) {
      const k = t - 16, grab = k >= 3 && k <= 5;                            // 最高点两手往里一抓（掰太多会像顶帽子）
      clawd(g, { dy: air[k], sq: -1, legs: [5, 5, 5, 5], armL: -8, armR: -8, armLX: grab ? 1 : 0, armRX: grab ? -1 : 0, eyes: k < 3 ? 'wide' : 'happy', flower: { dy: -1 } });
    } else if (t < 28) clawd(g, { sq: 2, dy: 1, legs: [3, 3, 3, 3], armL: 1, armR: 1, eyes: 'shut', flower: { dy: 1 } });
    else clawd(g, { eyes: 'happy', armR: span(t, 29, 34) ? -7 : 0, armRX: span(t, 29, 34) ? 2 : 0, sq: t === 28 ? 1 : 0 });
    if (span(t, 19, 24)) g.art(SPR.spark, 25, t < 22 ? 0 : -2, C.gold);
    if (span(t, 29, 35) && t % 4 < 3) g.art(SPR.spark, 41, 14, C.gold);
    dust(g, t, 25);
  })],

  crouch: ['起跳蓄力', seq(6, (g, t) => {
    // 自己要往台面上跳（或跳下来）：盯住落点、压低身子蓄一下力，姿势和扑光标的蓄力一致
    if (t < 2) clawd(g, { eyes: 'wide', ly: -1, sq: 1, armL: 1, armR: 1 });
    else clawd(g, { sq: 2, dy: 1, legs: [3, 3, 3, 3], armL: 2, armR: 2, eyes: 'wide', ly: -1, flower: { dy: 1 } });
  })],

  leap: ['腾空', seq(4, (g, t) => {
    // 跳在半空（位移由 pet.js 的物理给，这里只画姿势）：身子拉长、两手高举，小幅晃动
    clawd(g, { sq: -1, legs: [5, 5, 5, 5], armL: t % 4 < 2 ? -7 : -8, armR: t % 4 < 2 ? -8 : -7, eyes: 'happy', flower: { dy: -1 } });
  })],

  shaken: ['被摇晕', seq(24, (g, t) => {
    // 拎着被左右乱甩：身子跟着荡、×× 眼、头顶转星星、甩出汗
    const k = Math.floor(t / 3) % 2, s = k ? 1 : -1;
    clawd(g, {
      sq: -1, dy: -2, dx: s, lean: s * 2, legs: k ? [6, 4, 6, 4] : [4, 6, 4, 6], armL: -5, armR: -5,
      armLX: k ? -2 : 1, armRX: k ? -1 : 2, eyes: 'swirl', flower: { dx: s },
    });
    for (let i = 0; i < 3; i++) {
      const a = t * 0.52 + i * 2.09, x = 27 + 10 * Math.cos(a), y = 14 + 2 * Math.sin(a);
      if (i === 1) g.art(SPR.spark, x - 1, y - 1, C.gold); else g.R(C.cream, x, y, 1, 1);
    }
    if (t % 6 < 3) { g.R(C.blue, 13, 19 + (t % 6), 1, 2); g.R(C.blue, 41, 21 + (t % 6), 1, 2); }
  })],

  full: ['吃撑了', seq(48, (g, t) => {
    // 吃太多：肚子鼓出一圈、两手上下拍 → 打个小嗝冒泡 → 眯眼心满意足地晃
    const burp = span(t, 22, 26), sway = t >= 28 ? (Math.floor(t / 6) % 2 ? 1 : -1) : 0;
    const tap = span(t, 2, 20) ? Math.floor(t / 3) % 2 : 0;
    const b = clawd(g, {
      sq: burp ? 0 : 1, dy: burp ? -1 : 0, lean: burp ? 1 : sway, armL: tap ? 1 : 2, armR: tap ? 2 : 1,
      eyes: burp ? 'wide' : t >= 28 ? 'shut' : 'happy', ly: burp ? -1 : 0,
    });
    g.R(C.body, b.x0 + 2, b.bot, b.w - 4, 1);                                // 圆滚滚的肚子往下坠一格
    g.R(C.shade, b.x0 + 4, b.bot - 1, b.w - 8, 1);
    const k = t - 22;
    if (k >= 0 && k < 10) g.art(BUBL, 35 + k * 0.3, 20 - k * 0.8, C.grey);
    if (k === 10 || k === 11) g.art(SPR.spark, 37, 11, C.cream);
    if (span(t, 34, 46)) g.art(SPR.heart, 40, 18 - (t - 34) * 0.6, C.red);
  })],

  yawn: ['打哈欠', seq(30, (g, t) => {
    // 伸着小手张大嘴，眼角挤出一滴泪，然后迷迷糊糊地眨眼
    if (t < 3) clawd(g, { eyes: t === 2 ? 'shut' : 'open' });
    else if (t < 19) {
      const lean = span(t, 10, 15) ? 1 : 0;
      clawd(g, { sq: -1, dy: -1, legs: [5, 5, 5, 5], armL: -5, armR: -5, armLX: -1, armRX: 1, eyes: 'squeeze', lean, flower: { dy: -1 } });
      g.R(C.dark, 26 + lean, 24, 2, t < 6 || t > 15 ? 2 : 4);
      if (span(t, 11, 19)) g.R(C.blue, 34 + lean, 22 + (t - 11) * 0.5, 1, 2);
    } else if (t < 22) clawd(g, { sq: 1, eyes: 'shut' });
    else clawd(g, { eyes: t < 26 && t % 6 >= 4 ? 'open' : 'shut', ly: 1 });   // 以闭眼收尾：入睡时停在最后一帧，接 sleep 不突兀
  })],

  bubbles: ['吹泡泡', seq(48, (g, t) => {
    // 右手举着泡泡棒，每 16 帧嘟嘴吹一口，泡泡一边晃一边往右上飘，飘高了啪地破掉
    const blow = t % 16 < 5;
    clawd(g, { armR: -4, armL: 1, eyes: blow ? 'shut' : 'happy', sq: t % 16 === 5 ? 1 : 0 });
    line(g, C.grey, 37, 21, 40, 17);
    g.art(['.###.', '#...#', '#...#', '#...#', '.###.'], 39, 12, C.gold);
    if (blow) g.R(C.dark, 27, 27, 2, 1);
    for (const o of [0, 16, 32]) {
      const k = (t + 48 - o) % 48;
      if (k < 3 || k > 31) continue;
      const x = 41 + k * 0.45 + Math.round(Math.sin(k * 0.4) * 1.5), y = 13 - k * 0.8;
      if (k >= 29) { g.art(SPR.spark, x - 1, y - 1, C.cream); continue; }
      g.art(o === 16 ? BUB : BUBL, x, y, C.blue);
      g.R(C.paper, x + 1, y + 1);
    }
  })],

  juggle: ['顶球', seq(48, (g, t) => {
    // 用脑袋颠沙滩球：两下普通的，第三下顶得老高，眼睛跟着睁大
    const c = Math.floor(t / 16), k = t % 16, H = [10, 10, 17][c];
    clawd(g, {
      sq: k === 0 ? 1 : k === 1 ? -1 : 0, dy: k === 1 ? -1 : 0, ly: -1,
      armL: k < 8 ? -2 : 0, armR: k < 8 ? 0 : -2, legs: k === 1 ? [5, 5, 5, 5] : [4, 4, 4, 4],
      eyes: c === 2 && span(k, 5, 12) ? 'wide' : 'open',
    });
    const by = 16 - Math.round(H * Math.sin(Math.PI * k / 16)) + (k === 0 ? 1 : 0);
    g.art(BALL, 23, by, { r: C.red, c: C.cream, b: C.blue });
    if (c === 2 && span(k, 6, 11)) g.art(SPR.spark, 31, by - 1, C.gold);
  })],
};

// 舞台：动作坐标 + (ox, oy) = 舞台坐标；地面（脚底下沿）是动作坐标 y=37，正好贴舞台底边。
// 道具可以画到动作坐标 x -20..75、y -13..36。
const STAGE = { w: 96, h: 50, ox: 20, oy: 13, feetX: 27, ground: 37 };

// 给前端的附加信息：loop 循环播放；label 文件名标签锚点（动作坐标，标签底边中心）；
// labelUntil 标签显示到哪一帧为止（不含）；hit 道具砸中那一帧
const meta = {
  idle: { loop: true }, umbrella: { loop: true }, dance: { loop: true }, ask: { loop: true },
  walk: { loop: true }, carried: { loop: true }, fall: { loop: true }, sleep: { loop: true }, giggle: { loop: true },
  shaken: { loop: true }, leap: { loop: true }, bubbles: { loop: true }, juggle: { loop: true },
  typing: { loop: true, label: [27, 15] }, laptop: { loop: true }, ponder: { loop: true }, search: { loop: true, label: [27, 15] }, web: { loop: true, label: [14, 15] },
  summon: { label: [27, 12] }, think: { label: [16, 15] },
  read: { loop: true, label: [45, 19] },
  write: { loop: true, label: [45, 23] },
  smash: { label: [47, 23], labelUntil: 34, hit: 34 },
};

if (!HAS_FLOWER) delete moves.water;                                       // 浇的就是头上的花，没花就不演

module.exports = { FLOWER, TINT, STAGE, meta, moves, HAS_FLOWER };
