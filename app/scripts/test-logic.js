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
  assert.strictEqual(m({ kind: 'tool', action: 'search', target: 'foo' }).label, 'foo');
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
t('busy：开始、刷新、结束、过期', () => {
  const T = L.BUSY_TTL_MS, ev = (kind, type, session) => ({ kind, type, session });
  assert.strictEqual(L.mapEvent(ev('notify', 'busy', 'a')), null);       // busy 自己不演
  let s = L.busyStep({}, ev('notify', 'busy', 'a'), 1000);
  assert.deepStrictEqual(s, { a: 1000 }); assert(L.isBusy(s, 1000));
  s = L.busyStep(s, { kind: 'tool', action: 'read', session: 'a' }, 5000);   // 工具事件刷新
  assert.strictEqual(s.a, 5000);
  s = L.busyStep(s, { kind: 'fail', session: 'a' }, 6000); assert.strictEqual(s.a, 6000);
  s = L.busyStep(s, ev('notify', 'busy', 'b'), 7000);                         // 多个 session 互不影响
  assert.deepStrictEqual(Object.keys(s).sort(), ['a', 'b']);
  s = L.busyStep(s, ev('notify', 'permission', 'a'), 8000);                   // permission 不清除，只刷新
  assert.strictEqual(s.a, 8000);
  s = L.busyStep(s, ev('notify', 'subagent_done', 'a'), 8500); assert.strictEqual(s.a, 8500);
  s = L.busyStep(s, ev('notify', 'permission', 'zz'), 9000); assert(!('zz' in s));   // 没在忙的不会被 permission 拉起来
  s = L.busyStep(s, ev('notify', 'done', 'a'), 9500); assert.deepStrictEqual(Object.keys(s), ['b']);
  s = L.busyStep(s, ev('notify', 'idle', 'b'), 9600); assert(!L.isBusy(s, 9600));
  assert.deepStrictEqual(L.busyStep({}, { kind: 'tool', action: 'read', session: 'q' }, 1), { q: 1 });   // 没有 prompt 事件的回合（中途启动、后台任务唤醒）：工具事件也开始忙
  assert.deepStrictEqual(L.busyStep({}, { kind: 'fail', session: 'q' }, 1), {});                       // Esc 之后迟到的失败不会让它又忙起来
  s = L.busyStep(L.busyStep({}, ev('notify', 'busy', 'a'), 0), ev('notify', 'done', 'a'), 1);
  assert.deepStrictEqual(L.busyStep(s, { kind: 'tool', action: 'run', session: 'a' }, 2), { a: 2 });   // Stop 之后后台子代理还在用工具：确实在干活
  assert.strictEqual(L.BUSY_TTL_MS, 10 * 60 * 1000);
  const may = L.busyMayStart;
  assert(may({ name: 'idle', ext: false }) && may({ name: 'look', ext: true, done: true }));
  for (const bad of [{ name: 'pet', ext: false }, { name: 'pout', ext: false }, { name: 'land', ext: false }, { name: 'wave', ext: false }, { name: 'idle', ext: true }, { name: 'pounce', ext: true, done: false }])
    assert(!may(bad), JSON.stringify(bad));
  s = L.busyStep({}, ev('notify', 'busy', 'c'), 0);
  assert(L.isBusy(s, T - 1) && !L.isBusy(s, T));                              // 没事件满 TTL 就当打断了
  assert.deepStrictEqual(L.busyStep(s, null, T), {});                         // 过期的在下一次记账时清掉
  s = L.busyStep(s, ev('notify', 'session_end', 'c'), 10); assert.deepStrictEqual(s, {});
  const orig = { a: 1 }; L.busyStep(orig, ev('notify', 'done', 'a'), 2); assert.deepStrictEqual(orig, { a: 1 });   // 不改原对象
  assert.deepStrictEqual(L.busyStep({}, ev('notify', 'busy', undefined), 5), { '': 5 });   // 没有 session 也记
  assert(ART.moves.laptop && ART.moves.laptop.loop && ART.moves.laptop.frames.length > 0);
  assert.strictEqual(L.resolveMove({ typing: 1 }, 'laptop'), 'typing');       // 没画 laptop 时退回 typing
  assert.strictEqual(L.resolveMove({ think: 1, idle: 1 }, 'ponder'), 'think'); // 没画 ponder 时退回 think，再没有就 idle
  assert.strictEqual(L.resolveMove({ idle: 1 }, 'ponder'), 'idle');
});
t('busy：ponder 和 laptop 轮流演', () => {
  const S = L.BUSY_SWITCH_MS;
  assert.strictEqual(S, 10000);
  assert.deepStrictEqual([0, S - 1, S, 2 * S - 1, 2 * S, 3 * S].map(e => L.busyMove(e, 'ponder')), ['ponder', 'ponder', 'laptop', 'laptop', 'ponder', 'laptop']);
  assert.deepStrictEqual([0, S, 2 * S].map(e => L.busyMove(e, 'laptop')), ['laptop', 'ponder', 'laptop']);
  assert.strictEqual(L.busyMove(-5, 'ponder'), 'ponder');
  assert.strictEqual(L.busyFirst(true, 'ponder'), 'ponder');    // 刚提交 prompt：先想
  assert.strictEqual(L.busyFirst(true, 'laptop'), 'ponder');
  assert.strictEqual(L.busyFirst(false, 'ponder'), 'laptop');   // 被工具动作打断后回来：接着演另一个
  assert.strictEqual(L.busyFirst(false, 'laptop'), 'ponder');
  assert.strictEqual(L.busyFirst(false, undefined), 'ponder');
  assert.strictEqual(L.mapEvent({ kind: 'notify', type: 'busy' }), null);   // busy 自己不直接演
});
t('标签：typing/search/web/summon/other 也带，按动作截断', () => {
  const lab = (action, target) => L.mapEvent({ kind: 'tool', action, target }).label;
  assert.strictEqual(lab('run', 'npm run build -- --watch --verbose'), 'npm run build -- --watch --verbose');
  assert.strictEqual(lab('run', 'x'.repeat(100)).length, 80);
  assert.strictEqual(lab('run', 'ls'), 'ls');
  assert.strictEqual(lab('search', 'TODO'), 'TODO');
  assert.strictEqual(lab('web', 'example.com'), 'example.com');
  assert.strictEqual(lab('agent', '查日志'), '查日志');
  assert.strictEqual(lab('other', 'pet_say'), 'pet_say');
  assert.strictEqual(lab('other', ''), null);
  assert.strictEqual(lab('read', 'x'.repeat(100)).length, 60);          // 原有的 read/write/smash 照旧
  assert.strictEqual(lab('web', 'w'.repeat(100)).length, 40);
  assert.strictEqual(lab('search', 's'.repeat(100)).length, 40);
  assert.strictEqual(lab('other', 'o'.repeat(100)).length, 30);
  assert.strictEqual(L.mapEvent({ kind: 'fail', target: 'x' }).label, null);
  assert.strictEqual(L.mapEvent({ kind: 'emote', move: 'think' }).label, null);
  // 每个会带标签的动作都得有锚点，否则标签永远显示不出来（smash 在 pet.js 里有默认锚点）
  for (const mv of Object.keys(L.LABELED).filter(m => m !== 'smash')) assert(Array.isArray(ART.moves[mv] && ART.moves[mv].label), mv + ' 缺 label 锚点');
  assert(!Array.isArray(ART.moves.laptop.label));                                      // busy 的 laptop 没有 target，不带标签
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

t('新动作兜底表、HOLD、POOL、AI_EMOTES', () => {
  const m = { idle: 1, hop: 1, pet: 1, stretch: 1, carried: 1, dance: 1 };
  for (const [a, b] of [['pounce', 'hop'], ['shaken', 'carried'], ['full', 'pet'], ['yawn', 'stretch'], ['bubbles', 'dance'], ['juggle', 'dance']])
    assert.strictEqual(L.resolveMove(m, a), b, a);
  assert(L.HOLD.bubbles === 72 && L.HOLD.juggle === 72);
  for (const n of ['bubbles', 'juggle', 'yawn']) assert(L.POOL.includes(n), n);
  for (const n of ['juggle', 'bubbles']) assert(L.AI_EMOTES.includes(n), n);
  assert.strictEqual(L.mapEvent({ kind: 'emote', move: 'juggle' }).move, 'juggle');
  for (const n of ['pounce', 'shaken', 'full', 'yawn', 'bubbles', 'juggle']) assert(ART.moves[L.resolveMove(ART.moves, n)], n);
});
t('喂饼干：2 分钟内第 4 块撑着，之后 2 分钟内一律 full', () => {
  let st = L.feedInit(), r;
  for (let i = 0; i < 3; i++) { r = L.feedCookie(st, i * 10000); assert.strictEqual(r.kind, 'cookie'); st = r.state; }
  r = L.feedCookie(st, 30000); assert.strictEqual(r.kind, 'full'); st = r.state;
  assert(L.isFull(st, 30000 + 119999) && !L.isFull(st, 30000 + 120000));
  assert.strictEqual(L.feedCookie(st, 60000).kind, 'full');                 // 撑着期间再喂
  assert.strictEqual(L.feedCookie(st, 30000 + 119999).kind, 'full');
  r = L.feedCookie(st, 30000 + 120000); assert.strictEqual(r.kind, 'cookie'); // 撑完了重新计数
  assert.strictEqual(r.state.eats.length, 1);
});
t('喂饼干：滑出 2 分钟窗口的不算；自己吃的也算', () => {
  let st = L.feedInit();
  for (const now of [0, 50000, 100000]) st = L.feedCookie(st, now).state;
  assert.strictEqual(L.feedCookie(st, 125000).kind, 'cookie');              // 第 1 块已滑出窗口，现在窗口里只有 3 块
  st = L.recordEat(L.recordEat(L.recordEat(L.feedInit(), 0), 1000), 2000);  // 闲着自己吃了 3 块
  assert.strictEqual(L.feedCookie(st, 3000).kind, 'full');
  assert.strictEqual(L.recordEat(st, 3000).fullUntil, 0);                   // recordEat 本身不触发撑着
});
const pz = { K: 3, feetX: 47, oy: 13 };       // 头顶 y = 48 + 34*3 = 150；区域 y 60..150，x 47*3±60
const trail = (x, y, from, to, step = 50) => { const a = []; for (let t = from; t <= to; t += step) a.push({ t, x, y }); return a; };
t('扑光标：区域边界', () => {
  assert(L.inPounceZone(141, 100, pz) && L.inPounceZone(141 + 60, 150, pz) && L.inPounceZone(141 - 60, 60, pz));
  assert(!L.inPounceZone(141 + 61, 100, pz) && !L.inPounceZone(141, 151, pz) && !L.inPounceZone(141, 59, pz));
});
t('扑光标：驻留满 1.2 秒、位移 ≤3、冷却', () => {
  const ok = trail(141, 100, 0, 1200);
  assert(L.shouldPounce(ok, 1200, pz));
  assert(!L.shouldPounce(trail(141, 100, 0, 1100), 1100, pz));                 // 不满 1.2 秒
  assert(!L.shouldPounce(ok, 1200, pz, 1201));                                 // 冷却中
  assert(L.shouldPounce(ok, 1200, pz, 1200));
  const jitter = ok.map((p, i) => ({ ...p, x: p.x + (i % 2 ? 3 : 0) }));
  assert(L.shouldPounce(jitter, 1200, pz));                                    // 恰好 3 不算动
  assert(!L.shouldPounce(ok.map((p, i) => ({ ...p, y: p.y + (i === 5 ? 4 : 0) })), 1200, pz));
  assert(!L.shouldPounce(ok.map((p, i) => ({ ...p, x: i === 3 ? 141 + 80 : p.x })), 1200, pz)); // 中途出过区域
  assert(!L.shouldPounce(ok, 1500, pz));                                       // 采样断了（轮询失败）
  assert(!L.shouldPounce([], 1200, pz));
  assert(!L.shouldPounce(trail(141, 200, 0, 1200), 1200, pz));                 // 在身上不在头顶
});
t('摇晃：5 次反向、1.2 秒内、每段 ≥8', () => {
  const run = (xs, dt) => { let st = L.shakeInit(xs[0]); xs.forEach((x, i) => { st = L.shakeStep(st, x, i * dt); }); return st; };
  const zig = (amp, n) => { const a = [0]; for (let i = 1; i <= n; i++) a.push(i % 2 ? amp : 0); return a; };
  assert(run(zig(10, 6), 150).shaken);                       // 首段建立方向，之后 5 次反向，间隔 150ms 共 0.75 秒
  assert(!run(zig(10, 5), 150).shaken);                      // 只有 4 次
  assert(!run(zig(10, 6), 350).shaken);                      // 太慢：5 次反向跨度 1.4 秒
  assert(!run(zig(7, 20), 50).shaken);                       // 幅度不够（手抖）
  assert(run(zig(8, 6), 100).shaken);                        // 恰好 8
  const small = []; for (let i = 0; i < 60; i++) small.push(5 + (i % 2) * 3);   // 抖 3px
  assert(!run(small, 20).shaken);
  const drift = []; for (let i = 0; i < 40; i++) drift.push(i * 5 + (i % 2));    // 一路向右带点抖动
  assert(!run(drift, 20).shaken);
  assert(run(zig(10, 6), 150).shaken && L.shakeStep({ ...L.shakeInit(0), shaken: true }, 0, 0).shaken);  // 标记不会自己消失
});
t('问候：时段、日期', () => {
  const g = h => L.greeting(h);
  assert.strictEqual(g(5).key, 'greetMorning'); assert.strictEqual(g(10).key, 'greetMorning');
  assert.strictEqual(g(11).key, 'greetAfternoon'); assert.strictEqual(g(16).key, 'greetAfternoon');
  assert.strictEqual(g(17).key, 'greetEvening'); assert.strictEqual(g(22).key, 'greetEvening');
  assert.strictEqual(g(23).key, 'greetLate'); assert.strictEqual(g(0).key, 'greetLate'); assert.strictEqual(g(4).key, 'greetLate');
  assert.strictEqual(g(23).move, 'yawn'); assert.strictEqual(g(9).move, 'wave');
  const d = new Date(2026, 0, 5, 23, 59);
  assert.strictEqual(L.dayKey(d), '2026-01-05');
  assert(!L.needGreet('2026-01-05', d) && L.needGreet('2026-01-04', d) && L.needGreet('', d));
  assert(L.needGreet('2026-01-05', new Date(2026, 0, 6, 0, 1)));
  for (const k of ['greetMorning', 'greetAfternoon', 'greetEvening', 'greetLate', 'full', 'pounceA', 'pounceB', 'menuSleep'])
    assert(L.STRINGS.en[k] && L.STRINGS.zh[k], k);
});
t('台面：单向平台、地面附近排除', () => {
  const list = [
    { y: 300, x0: 100, x1: 500, open0: false, open1: false },
    { y: 200, x0: 100, x1: 500, open0: false, open1: false },
    { y: 598, x0: 0, x1: 900, open0: false, open1: false },   // 贴着地面（ground 600）
    { y: 400, x0: 600, x1: 900, open0: false, open1: false }, // 横向不在脚下
  ];
  assert.strictEqual(L.ledgeBelow(list, 300, 150, 600).y, 200);       // 脚在两条之上：接住最上面那条
  assert.strictEqual(L.ledgeBelow(list, 300, 250, 600).y, 300);       // 已经穿过 200：往下落只看 300
  assert.strictEqual(L.ledgeBelow(list, 300, 300, 600).y, 300);       // 脚刚好踩着
  assert.strictEqual(L.ledgeBelow(list, 300, 299, 600, 1).y, 300);
  assert.strictEqual(L.ledgeBelow(list, 300, 302, 600), null);        // 超出容差：已经在它下面，不倒回去
  assert.strictEqual(L.ledgeBelow(list, 300, 150, 600).y !== 598, true);
  assert.strictEqual(L.ledgeBelow(list, 700, 100, 600).y, 400);
  assert.strictEqual(L.ledgeBelow(list, 50, 100, 600), null);         // 水平方向没有台面
  assert.strictEqual(L.ledgeBelow([], 1, 1, 600), null);
  assert.strictEqual(L.ledgeBelow(null, 1, 1, 600), null);
});
t('台面：bottom（块的下沿）不能落脚，但站着时照样跟随', () => {
  const list = [{ y: 300, x0: 100, x1: 500, open0: false, open1: false, bottom: true }];
  assert.strictEqual(L.ledgeBelow(list, 300, 150, 600), null);
  // 前面还有能落脚的就落那条；bottom 不挡路
  const two = [{ y: 200, x0: 100, x1: 500, open0: false, open1: false, bottom: true }, { y: 300, x0: 100, x1: 500, open0: false, open1: false, bottom: false }];
  assert.strictEqual(L.ledgeBelow(two, 300, 150, 600).y, 300);
  // 已经站着的台面被标 bottom：照样认得，不会被判没了
  const cur = { y: 300, x0: 100, x1: 500, open0: false, open1: false };
  assert.strictEqual(L.ledgeTrack(list, cur, 300, 40).y, 300);
  assert.strictEqual(L.ledgeToLogical({ y: 30, x0: 0, x1: 10, bottom: true }, 2).bottom, true);
});
t('台面：跟随 open 端合并、跳动上限', () => {
  const cur = { y: 300, x0: 100, x1: 500, open0: false, open1: false };
  // 脚下被 mask 遮住，扫出来的段只剩右半边，左端 open：并上之前的左端
  const seen = { y: 303, x0: 340, x1: 500, open0: true, open1: false };
  assert.deepStrictEqual(L.ledgeTrack([seen], cur, 330, 40), { ...seen, x0: 100 });
  // 非 open 的端是真端点，不并（台面真的缩短了）
  const shrunk = { y: 300, x0: 200, x1: 400, open0: false, open1: false };
  assert.deepStrictEqual(L.ledgeTrack([shrunk], cur, 300, 40), shrunk);
  assert.strictEqual(L.ledgeTrack([shrunk], cur, 150, 40), null);     // 脚已经不在范围里
  // 右端 open：x1 取较大者
  const r = { y: 300, x0: 100, x1: 450, open0: false, open1: true };
  assert.strictEqual(L.ledgeTrack([r], { ...cur, x1: 520 }, 480, 40).x1, 520);
  // 跳动上限：恰好 40 跟，41 不跟；多条取 y 最近
  assert.strictEqual(L.ledgeTrack([{ ...cur, y: 340 }], cur, 300, 40).y, 340);
  assert.strictEqual(L.ledgeTrack([{ ...cur, y: 341 }], cur, 300, 40), null);
  assert.strictEqual(L.ledgeTrack([{ ...cur, y: 330 }, { ...cur, y: 295 }], cur, 300, 40).y, 295);
  assert.strictEqual(L.ledgeTrack([], cur, 300, 40), null);
});
t('台面：可走范围、物理换逻辑', () => {
  const l = { y: 300, x0: 100, x1: 500, open0: false, open1: false };
  assert.deepStrictEqual(L.ledgeWalkRange(l, 150, 9), { min: 100 + 9 - 150, max: 500 - 9 - 150 });
  assert.deepStrictEqual(L.ledgeWalkRange({ ...l, x0: 100, x1: 110 }, 150, 9), { min: -45, max: -45 });   // 太短：收成中点
  assert.deepStrictEqual(L.ledgeToLogical({ y: 300, x0: 100, x1: 500, open0: true, open1: false }, 2), { y: 150, x0: 50, x1: 250, open0: true, open1: false, bottom: false });
  // open 的一头不是真端点：不限制
  assert.deepStrictEqual(L.ledgeWalkRange({ ...l, open0: true }, 150, 9), { min: -Infinity, max: 500 - 9 - 150 });
  assert.deepStrictEqual(L.ledgeWalkRange({ ...l, open1: true }, 150, 9), { min: 100 + 9 - 150, max: Infinity });
  assert(L.LEDGE.missMax === 2 && L.LEDGE.stepOff === 0.35 && L.LEDGE.minArt === 32);
});

t('自己跳：弹道规划、选台面、选跳下的端点、限制条件', () => {
  // 弹道：用真实 stepPhysics 从地面飞一遍，下降穿过台面高度时水平位移就是 dx，弧顶高出台面约 clear
  for (const [dx, dh, clear] of [[40, 150, 30], [-90, 60, 30], [10, 190, 40], [27, 0, 9], [-27, 0, 9]]) {
    const p = L.planArc(dx, dh, clear);
    assert(p, `plan ${dx},${dh}`);
    const r = L.simArc(p.vx, p.vh, dh);
    assert(Math.abs(r.x - dx) < 6, `dx ${dx} got ${r.x}`);
    assert(r.apex >= Math.max(dh, 0) + clear * 0.9 - 1, `apex ${dh} ${r.apex}`);
    let s = { x: 0, h: 0, vx: p.vx, vh: p.vh, floaty: false }, hit = null;
    for (let i = 0; i < 2000 && !hit; i++) {
      const prev = s.h;
      s = L.stepPhysics(s, 1 / 120, { minX: -1e9, maxX: 1e9, maxH: 1e9 });
      if (prev > dh && s.h <= dh && s.vh < 0 || s.landed) hit = s;
    }
    assert(hit && Math.abs(hit.x - dx) < 6, 'flight ' + dx);
    assert(-hit.vh < L.DIZZY.vy || hit.landed, 'soft landing');
  }
  const K = 3, groundY = 1000, fy = 1000, fx = 500;
  const mk = (y, x0, x1, extra) => ({ y, x0, x1, open0: false, open1: false, bottom: false, ...extra });
  const list = [mk(820, 300, 900), mk(985, 300, 900), mk(990, 300, 900), mk(700, 300, 900, { bottom: true }), mk(500, 300, 900), mk(820, 1200, 1500), mk(830, 520, 530)];
  const pick = L.pickClimbTarget(list, fx, fy, groundY, K, () => 0.5);
  assert(pick && pick.ledge.y === 820 && pick.ledge.x0 === 300, '180 高、够得着、非 bottom 的');
  assert(pick.tx >= 300 + 9 * 3 && pick.tx <= 900 - 9 * 3 && Math.abs(pick.tx - fx) <= 70 * K && pick.dh === 180);
  assert.strictEqual(L.pickClimbTarget([mk(985, 0, 2000), mk(990, 0, 2000), mk(700, 0, 2000, { bottom: true })], fx, fy, groundY, K, Math.random), null); // 太低、贴地、bottom
  assert.strictEqual(L.pickClimbTarget([mk(500, 0, 2000)], fx, fy, groundY, K, Math.random), null);   // 高出 500 > 64*3
  assert.strictEqual(L.pickClimbTarget([mk(820, 1200, 1500)], fx, fy, groundY, K, Math.random), null); // 水平够不着
  assert.strictEqual(L.pickClimbTarget([mk(820, 515, 540)], fx, fy, groundY, K, Math.random), null);   // 太窄，留不出落点余量
  // 远处的台面：起跳点在落点边上 hop 内，不用一路走到正下方
  const far = L.pickClimbTarget([mk(820, 650, 900)], fx, fy, groundY, K, () => 0);
  assert(far && Math.abs(far.tx - far.standX) <= L.JUMP.hopArt * K && far.standX > fx);
  assert.strictEqual(L.pickClimbTarget([mk(820, 300, 900)], 600, fy, groundY, K, () => 0.5).standX, 600);   // 够近：原地跳
  // 天花板：弧顶超出工作区上沿的不要（winH 198、clear 30：台面 y 至少 waY+228）
  assert.strictEqual(L.pickClimbTarget([mk(820, 300, 900)], fx, fy, groundY, K, Math.random, { winH: 198, waY: 700 }), null);
  assert(L.pickClimbTarget([mk(820, 300, 900)], fx, fy, groundY, K, Math.random, { winH: 198, waY: 590 }));
  assert.strictEqual(L.pickClimbTarget(null, fx, fy, groundY, K, Math.random), null);
  // 跳下
  const led = mk(500, 300, 1000);
  const h1 = L.pickHopDown(led, 330, K, () => 0);
  assert(h1 && h1.outDir === -1 && h1.standX === 300 + 9 && h1.dx === -(3 + 6) * 3);
  assert.strictEqual(L.pickHopDown(led, 650, K, Math.random), null);                       // 两头都够不着
  assert.strictEqual(L.pickHopDown({ ...led, open0: true, open1: true }, 330, K, Math.random), null);   // 没有真端点
  assert.strictEqual(L.pickHopDown({ ...led, open0: true }, 330, K, Math.random), null);
  assert.strictEqual(L.pickHopDown({ ...led, open0: true }, 880, K, () => 0).outDir, 1);
  // 条件：任何一项占着都不跳
  const free = { ledgeOn: true, climbOn: true, hidden: false, mode: 'normal', press: null, sleeping: false, yawning: false, follow: null, ai: false, dragHover: false, pendingGreet: 0, bubble: false, anim: 'idle', animExt: false };
  assert(L.jumpAllowed(free) && L.jumpAllowed({ ...free, anim: 'walk' }));
  for (const bad of [{ ledgeOn: false }, { climbOn: false }, { hidden: true }, { mode: 'air' }, { mode: 'smash' }, { mode: 'drag' }, { press: {} }, { sleeping: true }, { yawning: true },
    { follow: {} }, { ai: true }, { dragHover: true }, { pendingGreet: 1 }, { bubble: true }, { anim: 'pounce' }, { anim: 'hop' }, { anim: 'sleep' }, { anim: 'read' }, { animExt: true }])
    assert(!L.jumpAllowed({ ...free, ...bad }), JSON.stringify(bad));
  const lo = L.jumpDelay('after', () => 0), hi = L.jumpDelay('after', () => 1);
  assert(lo === 30000 && hi === 100000 && L.jumpDelay('miss', () => 0) === 15000 && L.jumpDelay('first', () => 1) === 40000);
  for (const n of ['crouch', 'leap']) assert(ART.moves[n] && ART.moves[L.resolveMove(ART.moves, n)], n);
  assert(ART.moves.leap.loop && !ART.moves.crouch.loop);
});

t('弹出的字：分段（优先在空格断、不加省略号、宽字符算两倍）', () => {
  const w1 = () => 1, wide = c => (/[\u4e00-\u9fff]/.test(c) ? 2 : 1);
  assert.deepStrictEqual(L.tagChunks('', w1, 10), []);
  assert.deepStrictEqual(L.tagChunks('   ', w1, 10), []);
  assert.deepStrictEqual(L.tagChunks('npm test', w1, 10), ['npm test']);
  assert.deepStrictEqual(L.tagChunks('npm run build --watch', w1, 15), ['npm run build', '--watch']);
  assert.deepStrictEqual(L.tagChunks('npm run build --watch', w1, 8), ['npm run', 'build', '--watch']);
  assert.deepStrictEqual(L.tagChunks('abcdefghijklmnop', w1, 6), ['abcdef', 'ghijkl', 'mnop']);       // 没有空格：硬断
  assert.deepStrictEqual(L.tagChunks('aaaa bbbbbbbbbb c', w1, 6), ['aaaa', 'bbbbbb', 'bbbb c']);      // 长词先硬断
  assert.deepStrictEqual(L.tagChunks('一二三四五六', wide, 6), ['一二三', '四五六']);
  assert.deepStrictEqual(L.tagChunks('ab cd', w1, 2), ['ab', 'cd']);                                  // 刚好断在空格上
  assert.deepStrictEqual(L.tagChunks('abc', w1, 0), ['a', 'b', 'c']);                                 // 窗口再窄也每段至少一个字符，不死循环
  for (const s of ['git commit -m "fix the thing" && git push origin main', 'x'.repeat(80), 'a b  c   d e f']) {
    const ch = L.tagChunks(s, w1, 9);
    assert(ch.every(c => c.length <= 9 && c === c.trim() && c.length > 0), JSON.stringify(ch));
    assert.strictEqual(ch.join('').replace(/ /g, ''), s.replace(/ /g, ''));                         // 一个字符都不丢
    assert(!ch.some(c => c.includes('…')));
  }
  assert.deepStrictEqual(L.tagChunks('😀😀😀😀', w1, 2), ['😀😀', '😀😀']);                             // 按码点，不切开代理对
});
t('弹出的字：缩短文件名保留扩展名', () => {
  const w1 = () => 1;
  assert.strictEqual(L.tagFit('notes.md', w1, 20), 'notes.md');
  const f = L.tagFit('a-very-long-file-name-for-testing.tsx', w1, 16);
  assert(f.endsWith('.tsx') && f.includes('…') && Array.from(f).length <= 16, f);
  assert.strictEqual(L.tagFit('x'.repeat(40), w1, 10).length, 10);                                   // 没扩展名：头 + …
  assert(L.tagFit('.gitignore-with-a-long-tail', w1, 8).includes('…'));
  const wide = c => (/[\u4e00-\u9fff]/.test(c) ? 2 : 1);
  assert(Array.from(L.tagFit('很长很长很长很长的文件名.docx', wide, 14)).reduce((s, c) => s + wide(c), 0) <= 14);
});
t('弹出的字：时间线', () => {
  const T = L.TAG, hold = n => n * T.charMs + T.popMs + T.holdMs, dur = n => hold(n) + T.floatMs;
  assert.strictEqual(L.tagTimeline([], 0, false), null);
  // 单段、只演一次：一直停在最后
  assert.deepStrictEqual(L.tagTimeline([5], 0, false), { ci: 0, local: 0, float: 0 });
  assert.deepStrictEqual(L.tagTimeline([5], 1e7, false), { ci: 0, local: 1e7, float: 0 });
  // 多段：第一段飘走后换第二段，第二段（最后一段）不飘
  const a = L.tagTimeline([5, 3], hold(5) + T.floatMs / 2, false);
  assert(a.ci === 0 && Math.abs(a.float - 0.5) < 1e-9);
  assert.deepStrictEqual(L.tagTimeline([5, 3], dur(5) + 100, false), { ci: 1, local: 100, float: 0 });
  assert.strictEqual(L.tagTimeline([5, 3], dur(5) + 1e6, false).float, 0);
  assert.strictEqual(L.tagTimeline([5, 3], dur(5) - 1, false).ci, 0);
  // 循环：最后一段也飘走，之后停一会儿什么都不显示，再从头
  assert.strictEqual(L.tagTimeline([5], hold(5) + T.floatMs, true), null);
  assert.strictEqual(L.tagTimeline([5], dur(5) + T.loopPauseMs - 1, true), null);
  assert.deepStrictEqual(L.tagTimeline([5], dur(5) + T.loopPauseMs + 70, true), { ci: 0, local: 70, float: 0 });
  assert.strictEqual(L.tagTimeline([5, 3], 0, true).ci, 0);
  assert.strictEqual(L.tagTimeline([5, 3], dur(5), true).ci, 1);
  assert.strictEqual(L.tagTimeline([5], -50, true).local, 0);
  // 打字速度：约 50–70ms 一个字
  assert(T.charMs >= 50 && T.charMs <= 70);
});
t('弹出的字：单个字的姿势', () => {
  const T = L.TAG, P = L.tagPose;
  assert.deepStrictEqual(P(-1, 0), { a: 0, dy: T.startDy });                       // 还没轮到：看不见
  const p0 = P(0, 0); assert(p0.a === 0 && p0.dy === T.startDy);
  let minDy = Infinity;
  for (let age = 0; age <= T.popMs; age += 5) { const p = P(age, 0); minDy = Math.min(minDy, p.dy); assert(p.a >= 0 && p.a <= 1); }
  assert(Math.abs(minDy + T.overshoot) < 0.5, '冲过头约 ' + T.overshoot + 'px：' + minDy);
  const end = P(T.popMs, 0); assert(Math.abs(end.dy) < 1e-9 && end.a === 1);       // 落定在 0
  assert.deepStrictEqual(P(5000, 0), { a: 1, dy: 0 });
  const f = P(5000, 1); assert(f.a === 0 && f.dy === -T.floatDy);                  // 飘走：淡出并上移
  assert(P(5000, 0.5).a > 0 && P(5000, 0.5).a < 1);
  assert(T.startDy <= 6, '起点贴近原位，不会盖到脸和花');
});
t('弹出的字：落位避开身子、不出窗口', () => {
  const body = { x0: 100, x1: 160, top: 120 }, base = { winW: 288, h: 13, body, topPad: 6 };
  // 头顶正上方：底边已在身子顶以上，不动
  assert.deepStrictEqual(L.tagPlace({ ...base, ax: 130, ay: 110, w: 80 }), { left: 90, top: 97 });
  // 侧边的字太宽、横向压到身子且底边在身子顶以下：整行抬到身子上方
  const p = L.tagPlace({ ...base, ax: 190, ay: 150, w: 120 });
  assert(p.left + 120 > body.x0 && p.top + 13 === body.top, JSON.stringify(p));
  // 不相交（在身子右边、窄）：保持原位
  assert.deepStrictEqual(L.tagPlace({ ...base, ax: 220, ay: 150, w: 40 }), { left: 200, top: 137 });
  // 夹在窗口里：左右留 margin，上沿留 topPad
  assert.strictEqual(L.tagPlace({ ...base, ax: 5, ay: 110, w: 80 }).left, L.TAG.margin);
  assert.strictEqual(L.tagPlace({ ...base, ax: 285, ay: 110, w: 80 }).left, 288 - 80 - L.TAG.margin);
  assert.strictEqual(L.tagPlace({ ...base, ax: 130, ay: 8, w: 40 }).top, 6);
  assert.strictEqual(L.tagPlace({ winW: 288, h: 13, ax: 50, ay: 150, w: 40 }).left, 30);       // 没给 body 也能用
  // 每个带标签的动作的锚点：整行（最宽一整行）放下去不盖脸：底边在身子顶以上或横向不相交（在真实几何下验证）
  const K = 2, geo = { K, stageW: ART.stage.w, ox: ART.stage.ox, oy: ART.stage.oy, mirror: false };
  const winW = ART.stage.w * K;
  for (const mirror of [false, true]) {
    const g = { ...geo, mirror };
    const a = L.toWindow(L.BODY_ZONE.x0, L.BODY_ZONE.top, g), b = L.toWindow(L.BODY_ZONE.x1, L.BODY_ZONE.top, g);
    const bz = { x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), top: a.y };
    for (const mv of Object.keys(L.LABELED)) {
      const anchor = ART.moves[mv] && ART.moves[mv].label; if (!Array.isArray(anchor)) continue;
      const q = L.toWindow(anchor[0], anchor[1], g);
      const pl = L.tagPlace({ winW, ax: q.x, ay: q.y, w: winW - 2 * L.TAG.margin, h: 13, body: bz, topPad: 6 });
      assert(pl.top + 13 <= bz.top, mv + ' 最宽的一行会盖到身子');
      assert(pl.left >= 0 && pl.left + winW - 2 * L.TAG.margin <= winW && pl.top >= 6, mv + ' 出窗口');
    }
  }
});

console.log(`\n${n} 组测试通过`);
