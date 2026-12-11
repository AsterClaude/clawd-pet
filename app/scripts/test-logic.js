// 纯逻辑测试：node scripts/test-logic.js
const assert = require('assert');
const L = require('../ui/logic.js');
global.window = {};
require('../ui/art.js');
const ART = window.CLAWD_ART;
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok  ' + name); };

const o = { K: 3, stageW: 96, ox: 20, oy: 13, mirror: false, pad: 1 };
const blocks = [[19, 21, 16, 12, '#fff']]; // 动作坐标 → 舞台 x 39..55, y 34..46

t('命中测试：方块内/外扩 1 像素/再外', () => {
  const y = 48 + 40 * 3;
  assert(L.hitTest(blocks, 45 * 3, y, o));
  assert(L.hitTest(blocks, 38.5 * 3, y, o));      // 外扩 1
  assert(!L.hitTest(blocks, 37.5 * 3, y, o));
  assert(!L.hitTest(blocks, 45 * 3, 20, o));      // 气泡区永远不命中
});
t('命中测试：镜像后左右对调', () => {
  const m = { ...o, mirror: true };               // 镜像后 x 范围 96-55=41..57
  assert(L.hitTest(blocks, 56 * 3, 48 + 40 * 3, m));
  assert(!L.hitTest(blocks, 58.5 * 3, 48 + 40 * 3, m));
  assert(L.hitTest(blocks, 40.5 * 3, 48 + 40 * 3, m)); // 41-1 外扩
  assert(!L.hitTest(blocks, 39.5 * 3, 48 + 40 * 3, m));
});
t('toWindow 镜像锚点', () => {
  const p = L.toWindow(10, 5, o), q = L.toWindow(10, 5, { ...o, mirror: true });
  assert.deepStrictEqual(p, { x: 90, y: 48 + 18 * 3 });
  assert.strictEqual(q.x, (96 - 30) * 3);
});
t('兜底解析', () => {
  const moves = { idle: 1, hop: 1, think: 1, sweep: 1 };
  assert.strictEqual(L.resolveMove(moves, 'walk'), 'idle');
  assert.strictEqual(L.resolveMove(moves, 'stretch'), 'hop');
  assert.strictEqual(L.resolveMove(moves, 'typing'), 'think');
  assert.strictEqual(L.resolveMove(moves, 'smash'), 'sweep');
  assert.strictEqual(L.resolveMove(moves, 'land'), 'hop');
  assert.strictEqual(L.resolveMove(moves, 'summon'), 'idle');   // summon→wave 也没有 → idle
  assert.strictEqual(L.resolveMove(moves, 'oops'), 'idle');     // pout 也没有
  assert.strictEqual(L.resolveMove(moves, 'nope'), 'idle');
  assert.strictEqual(L.resolveMove({ idle: 1, walk: 1 }, 'walk'), 'walk');
});
t('真实 art.js 里每个常用名都能解析到存在的动作', () => {
  for (const n of [...L.POOL, 'carried', 'fall', 'land', 'read', 'write', 'search', 'web', 'smash', 'summon', 'oops', 'ask', 'done', 'pet', 'pout'])
    assert(ART.moves[L.resolveMove(ART.moves, n)], n);
});
t('POOL 只挑存在的动作且不连续重复', () => {
  const moves = { idle: 1, look: 1, hop: 1 };
  let last = '';
  for (let i = 0; i < 200; i++) {
    const p = L.pickNext(last, Math.random, moves);
    assert(moves[p] && p !== last); last = p;
  }
  assert.strictEqual(L.pickNext('', Math.random, {}), 'idle');
});
t('事件→动作映射', () => {
  const m = ev => L.mapEvent(ev);
  const mv = (ev) => m(ev).move;
  const map = { read: 'read', write: 'write', search: 'search', web: 'web', run: 'typing', delete: 'smash', agent: 'summon', other: 'think', zzz: 'think' };
  for (const [a, e] of Object.entries(map)) assert.strictEqual(mv({ kind: 'tool', action: a }), e, a);
  assert.strictEqual(m({ kind: 'tool', action: 'read', target: 'a.md' }).label, 'a.md');
  assert.strictEqual(m({ kind: 'tool', action: 'delete', target: 'old' }).label, 'old');
  assert.strictEqual(m({ kind: 'tool', action: 'search', target: 'foo' }).label, null);
  assert.strictEqual(m({ kind: 'tool', action: 'read', target: 'x'.repeat(100) }).label.length, 60);
  assert.strictEqual(mv({ kind: 'fail' }), 'oops');
  const ask = m({ kind: 'notify', type: 'permission' });
  assert(ask.move === 'ask' && ask.forceLoop && ask.maxMs === 20000);
  assert.strictEqual(mv({ kind: 'notify', type: 'idle' }), 'look');
  assert.strictEqual(mv({ kind: 'notify', type: 'done' }), 'done');
  assert.strictEqual(mv({ kind: 'notify', type: 'subagent_done' }), 'hop');
  assert.strictEqual(mv({ kind: 'notify', type: 'session_start' }), 'wave');
  assert.strictEqual(m({ kind: 'notify', type: 'session_end' }), null);
  assert.deepStrictEqual(m({ kind: 'say', text: 'hi' }), { kind: 'say', text: 'hi' });
  assert.strictEqual(m({ kind: 'say', text: '' }), null);
  assert.strictEqual(m({ kind: 'say', text: 'a'.repeat(200) }).text.length, 80);
  assert.strictEqual(mv({ kind: 'emote', move: 'dance' }), 'dance');
  assert.strictEqual(m({ kind: 'emote', move: 'smash' }), null);   // 不在可点播清单
  assert.strictEqual(m({ kind: 'emote', move: 'carried' }), null);
  assert.strictEqual(m({ kind: 'weird' }), null);
  assert.strictEqual(m(null), null);
});
t('队列：同 action 合并、最多 3 个、丢最旧', () => {
  let q = [];
  q = L.enqueue(q, { move: 'read', label: 'a' });
  q = L.enqueue(q, { move: 'write', label: 'b' });
  q = L.enqueue(q, { move: 'read', label: 'c' });
  assert.deepStrictEqual(q.map(x => x.move + x.label), ['readc', 'writeb']);
  q = L.enqueue(q, { move: 'think' });
  q = L.enqueue(q, { move: 'web' });
  assert.deepStrictEqual(q.map(x => x.move), ['write', 'think', 'web']);
  const before = q; L.enqueue(q, { move: 'oops' }); assert.strictEqual(q, before); assert.strictEqual(q.length, 3); // 不改原数组
});
t('物理：大步长也不穿地、碰墙弹回', () => {
  const env = { minX: 0, maxX: 500, maxH: 800 };
  let s = { x: 250, h: 300, vx: 0, vh: -2000, floaty: false };
  const r = L.stepPhysics(s, 1.0, env);   // 模拟后台标签页卡了 1 秒
  assert(r.landed && r.h === 0);
  let w = { x: 10, h: 100, vx: -800, vh: 0, floaty: false };
  const b = L.stepPhysics(w, 0.1, env);
  assert(b.bounced && b.vx > 0 && b.x >= 0);
  let f = { x: 100, h: 700, vx: 0, vh: -1500, floaty: true }, minV = 0;   // 竹蜻蜓：速度被压到终端附近
  for (let i = 0; i < 60; i++) { f = { ...L.stepPhysics(f, 1 / 60, env), floaty: true }; minV = Math.min(minV, f.vh); if (f.landed) break; }
  assert(minV > -1500 && minV < 0);
  let g = { x: 100, h: 700, vx: 0, vh: -1000, floaty: false };
  for (let i = 0; i < 30; i++) g = L.stepPhysics(g, 1 / 60, env);
  assert(g.floaty);                       // 速度超阈值自动转 fall
});
t('松手速度：只看最近 100ms', () => {
  const s = [{ t: 0, x: 0, y: 0 }, { t: 450, x: 100, y: 0 }, { t: 500, x: 110, y: 5 }, { t: 550, x: 120, y: 10 }];
  const v = L.releaseVelocity(s, 550);
  assert(Math.abs(v.vx - 200) < 1 && Math.abs(v.vy - 100) < 1);
  assert.deepStrictEqual(L.releaseVelocity([{ t: 0, x: 0, y: 0 }], 10), { vx: 0, vy: 0 });
});
t('显示器选择 / 气泡位置 / 文件名', () => {
  const a = [{ x: 0, y: 0, w: 1920, h: 1040 }, { x: 1920, y: 0, w: 1280, h: 960 }];
  assert.strictEqual(L.pickMonitor(a, 100, 100), 0);
  assert.strictEqual(L.pickMonitor(a, 2500, 100), 1);
  assert.strictEqual(L.pickMonitor(a, 5000, 100), 1);
  assert.deepStrictEqual(L.bubbleLayout(10, 100, 288), { left: 0, tail: 10 });
  assert.strictEqual(L.bubbleLayout(280, 100, 288).left, 188);
  assert.strictEqual(L.baseName('C:\\a\\b\\c.txt'), 'c.txt');
  assert.strictEqual(L.baseName('/x/y/'), 'y');
});
t('新动作兜底：画好前有替身，画好后用真的', () => {
  const m = { idle: 1, hop: 1, oops: 1, pet: 1 };
  assert.strictEqual(L.resolveMove(m, 'dizzy'), 'oops');
  assert.strictEqual(L.resolveMove(m, 'startle'), 'hop');
  assert.strictEqual(L.resolveMove(m, 'giggle'), 'pet');
  assert.strictEqual(L.resolveMove({ ...m, dizzy: 1 }, 'dizzy'), 'dizzy');
  for (const n of ['dizzy', 'startle', 'giggle', 'sleep']) assert(ART.moves[L.resolveMove(ART.moves, n)], n);
});
t('物理：落地冲击速度和撞墙速度', () => {
  const env = { minX: 0, maxX: 500, maxH: 800 };
  const r = L.stepPhysics({ x: 250, h: 20, vx: 0, vh: -2000, floaty: false }, 1 / 60, env);
  assert(r.landed && r.impactVh > 1000 && r.hitVx === 0);
  const w = L.stepPhysics({ x: 10, h: 300, vx: -1800, vh: 0, floaty: false }, 1 / 60, env);
  assert(w.bounced && w.hitVx > 1500 && !w.landed && w.impactVh === 0);
});
t('落地结算：太猛才晕', () => {
  assert.strictEqual(L.landingKind(200, 0), 'land');
  assert.strictEqual(L.landingKind(L.DIZZY.vy, L.DIZZY.vx), 'land');      // 恰好等于阈值不晕
  assert.strictEqual(L.landingKind(L.DIZZY.vy + 1, 0), 'dizzy');
  assert.strictEqual(L.landingKind(0, L.DIZZY.vx + 1), 'dizzy');
  assert(L.DIZZY.vy > L.PHYS.fallSpeed && L.DIZZY.vx < 3000);  // 普通下落（≤fallSpeed）不晕，截断速度内可达
});
t('眼睛偏移：方向、死区、超距回正', () => {
  assert.deepStrictEqual(L.eyeOffset(100, -50), { ex: 1, ey: -1 });
  assert.deepStrictEqual(L.eyeOffset(-100, 3), { ex: -1, ey: 0 });
  assert.deepStrictEqual(L.eyeOffset(0, 0), { ex: 0, ey: 0 });
  assert.deepStrictEqual(L.eyeOffset(219, 0), { ex: 1, ey: 0 });
  assert.deepStrictEqual(L.eyeOffset(200, 100), { ex: 0, ey: 0 });    // 距离 >220
  assert.deepStrictEqual(L.eyeOffset(NaN, 5), { ex: 0, ey: 0 });
});
t('睡觉：3 分钟、唤醒半径', () => {
  assert(!L.shouldSleep(179999, 0) && L.shouldSleep(180000, 0));
  assert(L.nearBody(40 + 8 * 3, 0, 3) && !L.nearBody(40 + 8 * 3 + 1, 0, 3));
  assert(L.nearBody(30, 30, 3) && !L.nearBody(60, 60, 3));
});
t('跟随：迟滞、方向、双击判定', () => {
  assert.strictEqual(L.followDir(100, false), 1);
  assert.strictEqual(L.followDir(-100, true), -1);
  assert.strictEqual(L.followDir(19, true), 0);      // 走着，进 20 内停
  assert.strictEqual(L.followDir(25, true), 1);
  assert.strictEqual(L.followDir(25, false), 0);     // 停着，出 28 外才追
  assert.strictEqual(L.followDir(-29, false), -1);
  assert.strictEqual(L.followDir(NaN, true), 0);
  assert(L.isDoubleClick([0, 350]) && !L.isDoubleClick([0, 351]) && !L.isDoubleClick([0]));
  assert(L.FOLLOW.speed === 1.5 && L.FOLLOW.durMs === 10000);
});
t('界面文案：两种语言的键和占位完全一致，英文里没有汉字', () => {
  const { en, zh } = L.STRINGS;
  assert.deepStrictEqual(Object.keys(en).sort(), Object.keys(zh).sort());
  const placeholders = s => (s.match(/\{\w+\}/g) || []).sort().join();
  for (const k of Object.keys(en)) {
    assert(en[k].length > 0 && zh[k].length > 0, k);
    assert.strictEqual(placeholders(en[k]), placeholders(zh[k]), k);
    assert(!/[一-鿿]/.test(en[k]), k);
  }
});
t('界面文案：语言判断', () => {
  assert.strictEqual(L.pickLang('zh-CN'), 'zh');
  assert.strictEqual(L.pickLang('zh'), 'zh');
  assert.strictEqual(L.pickLang('en-US'), 'en');
  assert.strictEqual(L.pickLang('ja-JP'), 'en');
  assert.strictEqual(L.pickLang(''), 'en');
  assert.strictEqual(L.pickLang(undefined), 'en');
});
t('界面文案：t() 替换参数、退回英文、缺键原样返回', () => {
  assert.strictEqual(L.t('smashFile', { name: 'a.txt' }, 'zh'), '砸掉 a.txt？点我取消');
  assert.strictEqual(L.t('smashDir', { name: 'old' }, 'en'), 'Smash folder old? Tap me to cancel');
  assert.strictEqual(L.t('tooMany', { max: 20 }, 'zh'), '一次最多 20 个哦');
  assert.strictEqual(L.t('tooMany', { max: 20 }, 'en'), 'Up to 20 at a time, please!');
  assert.strictEqual(L.t('giggle', undefined, 'zh'), '嘿嘿好痒');
  assert.strictEqual(L.t('giggle', undefined, 'fr'), 'Hehe, tickles!');
  assert.strictEqual(L.t('smashFile', {}, 'en'), 'Smash {name}? Tap me to cancel');
  assert.strictEqual(L.t('nope', {}, 'zh'), 'nope');
});

console.log(`\n${n} 组测试通过`);
