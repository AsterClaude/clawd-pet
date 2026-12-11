// 桌宠前端：状态机、物理、交互、事件映射。纯逻辑在 logic.js（可在 node 里测）。
(() => {
  const L = window.ClawdLogic;
  const ART = window.CLAWD_ART;
  const T = window.__TAURI__;
  const { stage, fps } = ART;
  const BUBBLE = L.BUBBLE_H;
  const win = T.window.getCurrentWindow();
  // Tauri v2 的 cursorPosition 是模块级函数，不在窗口对象上（全局光标位置，物理像素）
  const cursorPosition = T.window.cursorPosition;
  const invoke = T.core.invoke;
  const { PhysicalPosition, LogicalSize } = T.dpi;

  const canvas = document.getElementById('c');
  const ctx = canvas.getContext('2d');
  const bubbleEl = document.getElementById('bubble');
  const bubbleText = document.getElementById('bubbleText');
  const tailEl = document.getElementById('tail');
  const tagEl = document.getElementById('tag');

  // 身体两侧留白（舞台坐标）：窗口可以探出 work area 这么多，让螃蟹本身能贴到屏幕边
  const EDGE = 34;
  const FEET_X = stage.feetX + stage.ox;
  const MAX_FILES = 20;
  // 界面语言在这里定一次：navigator.language 以 zh 开头用中文，其他一律英文
  const LANG = L.pickLang(navigator.language);
  const tr = (key, params) => L.t(key, params, LANG);
  document.documentElement.lang = LANG === 'zh' ? 'zh-CN' : 'en';

  let K = 3;                 // 像素倍数
  let M = null;              // 当前显示器：{s: 缩放, wa: work area 逻辑像素}
  let monitors = [];         // 全部显示器的 work area（物理像素）+ 缩放
  const pos = { x: 0, top: 0 };   // 窗口左上角（逻辑像素）
  let lastPhys = { x: NaN, y: NaN };
  let mode = 'normal';       // normal | drag | air | smash
  let anim = null;
  let dir = 1;
  let lastPick = '';
  let acc = 0, lastT = performance.now();
  let sleeping = false;      // 睡着了（anim 是 sleep）。act() 切到别的动作就会清掉，不会卡在睡着态
  let follow = null;         // 跟随光标：{t0, moving}
  let lastActive = performance.now();  // 最近一次用户交互
  const flight = { wall: 0 };          // 本次飞行撞侧边的最大水平速度
  const touch = () => { lastActive = performance.now(); };

  // ---------- 尺寸与位置 ----------
  const winW = () => stage.w * K;
  const winH = () => stage.h * K + BUBBLE;
  const groundTop = () => M.wa.y + M.wa.h - winH();
  const minX = () => M.wa.x - EDGE * K;
  const maxX = () => M.wa.x + M.wa.w - winW() + EDGE * K;
  const clampX = x => Math.max(minX(), Math.min(maxX(), x));

  function makeM(mon) {
    const s = mon.scaleFactor || 1;
    const a = mon.workArea || { position: mon.position, size: mon.size };
    return {
      s, phys: { x: a.position.x, y: a.position.y, w: a.size.width, h: a.size.height },
      wa: { x: a.position.x / s, y: a.position.y / s, w: a.size.width / s, h: a.size.height / s },
    };
  }
  async function refreshMonitors() {
    try {
      // 和 cursorPosition 一样是模块级函数，不在窗口对象上
      const list = await T.window.availableMonitors();
      monitors = list.map(makeM);
    } catch (e) { console.error('availableMonitors 失败，沿用旧的显示器信息', e); }
  }
  const sameM = (a, b) => !!a && !!b && a.s === b.s && a.phys.x === b.phys.x && a.phys.y === b.phys.y
    && a.phys.w === b.phys.w && a.phys.h === b.phys.h;
  // 切到物理坐标 (physX, physY) 所在的显示器。返回是否真的换了（缩放、位置、work area 任一变化）。
  // 换了缩放的话，pos / air 里的逻辑坐标按比例换算，保持物理位置不变。
  function useMonitorAt(physX, physY) {
    if (!monitors.length) return false;
    const i = L.pickMonitor(monitors.map(m => m.phys), physX, physY);
    const next = monitors[i];
    if (sameM(M, next)) return false;
    const prev = M;
    M = next;
    if (prev && prev.s !== next.s) {
      const r = prev.s / next.s;
      pos.x *= r; pos.top *= r;
      if (air) air = { x: air.x * r, h: air.h * r, vx: air.vx * r, vh: air.vh * r, floaty: air.floaty };
    }
    return true;
  }

  function place() {
    const px = Math.round(pos.x * M.s), py = Math.round(pos.top * M.s);
    if (px === lastPhys.x && py === lastPhys.y) return;
    lastPhys = { x: px, y: py };
    win.setPosition(new PhysicalPosition(px, py)).catch(() => {});
  }

  async function applyScale(k) {
    K = k;
    canvas.width = winW(); canvas.height = stage.h * K;
    canvas.style.width = canvas.width + 'px'; canvas.style.height = canvas.height + 'px';
    ctx.imageSmoothingEnabled = false;
    await win.setSize(new LogicalSize(winW(), winH())).catch(() => {});
    if (M) {
      pos.x = clampX(pos.x);
      if (mode === 'normal' || mode === 'smash') pos.top = groundTop(); // 拖拽、松手结算、空中时别把它硬按回地面
      lastPhys = { x: NaN, y: NaN }; place();
    }
    lastDrawKey = '';
    renderBubble(); // 气泡位置跟着像素倍数走
  }

  // ---------- 动画状态机（移植自 build-official.js 的 act()/step()）----------
  const moveData = () => ART.moves[anim.mv];
  const isLoop = () => anim.forceLoop || !!moveData().loop;

  // opts.ext：由外部控制何时结束（AI、拖拽、下落）；opts.forceLoop；opts.label：文件名小标签
  function act(name, opts = {}) {
    if (name !== 'sleep') sleeping = false;
    anim = {
      name, mv: L.resolveMove(ART.moves, name), i: 0,
      wait: name === 'idle' ? L.idleWait(Math.random) : L.HOLD[name] || 0,
      ext: !!opts.ext, forceLoop: !!opts.forceLoop, label: opts.label || null, done: false,
    };
  }
  const mirrored = () => anim.name === 'walk' && dir < 0; // walk 本身朝右画，朝左才镜像

  function frameTick() {
    if (mode === 'smash') return smashTick();
    if (mode !== 'normal') { anim.i = (anim.i + 1) % moveData().frames.length; return; }
    const len = moveData().frames.length;
    anim.i++;
    const wrapped = anim.i >= len;
    if (wrapped) anim.i = 0;
    if (anim.ext) {
      if (wrapped && !isLoop()) { anim.i = len - 1; anim.done = true; }
      return;
    }
    const timed = anim.name === 'idle' || L.HOLD[anim.name];
    const over = timed ? --anim.wait <= 0 : wrapped;
    if (!over) return;
    if (anim.name !== 'idle') { act('idle'); return; }
    if (dragHover) { act('look'); return; }
    const pick = L.pickNext(lastPick, Math.random, ART.moves);
    lastPick = pick;
    if (Math.random() < 0.5) dir = -dir;
    act(pick);
  }

  // walk：1 美术像素/帧（12fps），在 rAF 里按真实时间连续移动，比逐帧跳更顺
  function walkStep(dt) {
    if (anim.name !== 'walk' || mode !== 'normal') return;
    pos.x += dir * (follow ? L.FOLLOW.speed : 1) * K * fps * dt;
    if (follow) { pos.x = clampX(pos.x); return; }   // 跟随不反弹，followTick 会在边上停下
    if (pos.x < minX() || pos.x > maxX()) { dir = -dir; pos.x = clampX(pos.x); }
  }

  // ---------- 绘制 ----------
  let lastDrawKey = '';
  function curBlocks() { const m = moveData(); return m.frames[anim.i % m.frames.length]; }
  // 眼睛（纯黑方块）朝光标挪 1 个美术像素：只在 idle、光标在身体附近且不在气泡区时
  const bodyCy = () => BUBBLE + (stage.h - 10) * K;
  function eyeShift() {
    if (mode !== 'normal' || anim.name !== 'idle' || cursor.y < BUBBLE) return { ex: 0, ey: 0 };
    return L.eyeOffset(cursor.x - FEET_X * K, cursor.y - bodyCy());
  }
  function draw() {
    const { ex, ey } = eyeShift();
    const key = anim.mv + ':' + anim.i + ':' + mirrored() + ':' + K + ':' + ex + ':' + ey;
    if (key === lastDrawKey) return;
    lastDrawKey = key;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const mir = mirrored();
    for (const [x, y, w, h, c] of curBlocks()) {
      const eye = c === '#000000';
      const sx = stage.ox + x + (eye ? ex : 0);
      ctx.fillStyle = c;
      ctx.fillRect((mir ? stage.w - sx - w : sx) * K, (stage.oy + y + (eye ? ey : 0)) * K, w * K, h * K);
    }
  }
  const geo = () => ({ K, stageW: stage.w, ox: stage.ox, oy: stage.oy, mirror: mirrored() });

  // ---------- 气泡与文件名小标签 ----------
  const bubble = { text: '', until: 0, sticky: false };
  function say(text, ms, sticky = false) {
    if (bubble.sticky && !sticky) return; // 砸文件的提示不能被 AI 的 say 盖掉
    Object.assign(bubble, { text, until: performance.now() + ms, sticky });
    renderBubble();
  }
  function clearBubble(onlySticky) {
    if (onlySticky && !bubble.sticky) return;
    Object.assign(bubble, { text: '', until: 0, sticky: false });
    renderBubble();
  }
  function renderBubble() {
    if (!bubble.text) { bubbleEl.style.display = tailEl.style.display = 'none'; return; }
    bubbleText.textContent = bubble.text;
    bubbleEl.style.display = 'block';
    const w = bubbleEl.offsetWidth;
    const { left, tail } = L.bubbleLayout(FEET_X * K, w, winW());
    // 尖角尖贴在头顶上方（动作坐标 y=17，常态头顶在 21、花在 17~21），不要悬在窗口顶上离头老远
    const tip = BUBBLE + (stage.oy + 17) * K;
    bubbleEl.style.bottom = (winH() - (tip - 8)) + 'px';
    bubbleEl.style.left = left + 'px';
    tailEl.style.top = (tip - 6) + 'px';
    tailEl.style.left = (left + tail - 5) + 'px';
    tailEl.style.display = 'block';
  }

  // 小标签：锚点是标签底边中心。labelUntil 之后（道具砸下去了）就收掉
  function renderTag() {
    const m = moveData();
    let text = anim.label;
    let anchor = Array.isArray(m.label) ? m.label : null;
    if (text && !anchor && anim.name === 'smash') anchor = [stage.feetX + 15, 4]; // 没标锚点：放头顶右上
    if (!text || !anchor || (m.labelUntil != null && anim.i >= m.labelUntil)) { tagEl.style.display = 'none'; return; }
    if (tagEl.textContent !== text) tagEl.textContent = text;
    tagEl.style.display = 'block';
    const p = L.toWindow(anchor[0], anchor[1], geo());
    const w = tagEl.offsetWidth, h = tagEl.offsetHeight;
    tagEl.style.left = Math.max(0, Math.min(winW() - w, p.x - w / 2)) + 'px';
    tagEl.style.top = Math.max(0, p.y - h) + 'px';
  }

  // ---------- 点击穿透 ----------
  let cursor = { x: -1, y: -1 };  // 光标在窗口内的逻辑坐标
  let ignoring = null;
  let smashCharging = false;
  const hitAt = (x, y) => L.hitTest(curBlocks(), x, y, geo());
  function wantIgnore() {
    if (mode === 'drag') return false;            // 拖拽中始终不穿透
    if (cursor.y < BUBBLE) return true;           // 气泡区永远穿透
    if (smashCharging) return false;              // 砸文件蓄力中，点哪儿都算点桌宠（取消）
    return !hitAt(cursor.x, cursor.y);
  }
  function refreshIgnore() {
    const want = wantIgnore();
    if (want === ignoring) return;
    ignoring = want;
    win.setIgnoreCursorEvents(want).catch(() => { ignoring = null; });
  }
  async function pollCursor() {
    try {
      const p = await cursorPosition();
      cursor = { x: (p.x - lastPhys.x) / M.s, y: (p.y - lastPhys.y) / M.s };
      refreshIgnore();
    } catch (e) { /* 窗口刚创建时可能取不到 */ }
  }

  // ---------- 点、摸、拖、扔 ----------
  let press = null, clicks = [], samples = [], dragCursor = null;
  let grab = null;           // 拖拽开始时抓取点（窗口内逻辑坐标）；独立于 press，松手后 endDrag 异步期间还要用
  const rub = { x: 0, dir: 0, turns: [] };
  let air = null;

  function userReact(name) { cancelAi(); endFollow(false); touch(); act(name); }

  // ---------- 睡觉 / 惊醒 / 长按痒 / 跟随 ----------
  // 醒来：先播一次 startle（act 会清掉 sleeping）。没在睡返回 false
  function wake() {
    if (!sleeping) return false;
    act('startle'); say(tr('wake'), 1500); touch();
    return true;
  }
  function startGiggle() {
    press.giggling = true;
    cancelAi(); endFollow(false); touch();
    act('giggle', { ext: true, forceLoop: true });  // 松手才结束，loop 与否都强制循环
    say(tr('giggle'), 2000);
  }
  function startFollow() {
    cancelAi(); touch();
    follow = { t0: performance.now(), moving: false };
    act('idle', { ext: true, forceLoop: true });
    say(tr('follow'), 2000);
  }
  // 结束跟随；withWave 是时间到了的收尾。其他原因结束时由调用方接着 act
  function endFollow(withWave) {
    if (!follow) return;
    follow = null;
    if (withWave) act('wave');
  }
  function followTick(now) {
    if (!follow) return;
    if (mode !== 'normal') { follow = null; return; }  // 拖走、进空中、砸文件：不收尾
    if (now - follow.t0 >= L.FOLLOW.durMs) { endFollow(true); return; }
    // 目标限制在 minX/maxX 内，光标跑到屏幕外时走到头就当到了，不会原地踏步
    const dx = clampX(pos.x + cursor.x - FEET_X * K) - pos.x;
    const d = L.followDir(dx, follow.moving);
    follow.moving = d !== 0;
    if (d) dir = d;
    const name = d ? 'walk' : 'idle';
    if (anim.name !== name || !anim.ext) act(name, { ext: true, forceLoop: true });
  }
  // 每帧：长按计时、睡着/醒来、交互计时
  function behaviorTick() {
    const now = performance.now();
    followTick(now);
    if (press || mode !== 'normal' || follow || dragHover) touch();
    if (press && !press.dragging && !press.giggling && !press.woke && press.mode === 'normal'
      && mode === 'normal' && now - press.t0 >= 500) startGiggle();
    if (mode !== 'normal') return;
    if (sleeping) {
      if (L.nearBody(cursor.x - FEET_X * K, cursor.y - bodyCy(), K)) wake();
    } else if (!follow && !press && !dragHover && !aiCur && !aiQueue.length && anim.name !== 'startle'
      && L.shouldSleep(now, lastActive)
      && !L.nearBody(cursor.x - FEET_X * K, cursor.y - bodyCy(), K)) {   // 光标就停在身边：入睡立刻会被叫醒，干脆不睡
      act('sleep', { ext: true, forceLoop: true });
      sleeping = true;
    }
  }

  document.addEventListener('pointerdown', e => {
    if (e.button !== 0 || (mode !== 'normal' && mode !== 'smash' && mode !== 'air')) return;
    if (!smashCharging && !hitAt(e.clientX, e.clientY)) return;
    touch();
    press = { x: e.clientX, y: e.clientY, grab: { x: e.clientX, y: e.clientY }, mode, t0: performance.now() };
    document.body.setPointerCapture?.(e.pointerId);
    if (mode === 'air') { startDrag(); return; }       // 空中接住：不用等拖动 4px，直接抓起来
    if (wake()) press.woke = true;                      // 点醒：这次按下不算点击也不会痒

  });
  document.addEventListener('pointermove', e => {
    // 按键已经松了却没收到 pointerup（系统弹窗、Win+D 等）：收尾，别让桌宠一直跟着光标
    if (press && e.buttons === 0) { abortPress(); return; }
    if (press && !press.dragging && Math.hypot(e.clientX - press.x, e.clientY - press.y) >= 4) startDrag();
    if (!press && !e.buttons && mode === 'normal' && anim.name !== 'pet') {
      const d = Math.sign(e.clientX - rub.x);
      rub.x = e.clientX;
      if (!d || d === rub.dir) return;
      rub.dir = d;
      rub.turns = rub.turns.filter(t => e.timeStamp - t < 1200).concat(e.timeStamp);
      if (rub.turns.length >= 4) { rub.turns = []; userReact('pet'); }
    }
  });
  const release = e => {
    if (!press) return;
    const p = press; press = null;
    if (p.dragging) { endDrag(); return; }
    if (p.giggling && mode === 'normal') { touch(); act('hop'); return; }   // 痒完松手：蹦一下，不算点击
    if (e.type === 'pointercancel') return;
    if (mode === 'smash') {               // 蓄力中点一下 = 取消
      if (p.mode === 'smash') cancelSmash(true); // 按下时还没开砸（按住期间才拖进文件）就不算取消
      return;
    }
    if (p.woke) return;
    touch();
    clicks = clicks.filter(t => e.timeStamp - t < 900).concat(e.timeStamp);
    if (clicks.length >= 3) { clicks = []; userReact('pout'); }   // 三击：取消跟随，改生气（userReact 会结束跟随）
    else if (L.isDoubleClick(clicks)) startFollow();
    else userReact(Math.random() < 0.5 ? 'wave' : 'hop');
  };
  document.addEventListener('pointerup', release);
  document.addEventListener('pointercancel', release);
  // 丢了 pointerup 的兜底：失焦、失去指针捕获都按松手处理（endDrag 自带 mode 守卫，重复调用无害）
  function abortPress() {
    const p = press;
    press = null;
    if (p && p.dragging) endDrag();
    else if (p && p.giggling && mode === 'normal') act('hop');   // 没收到 pointerup 也别一直痒下去
  }
  window.addEventListener('blur', abortPress);
  document.addEventListener('lostpointercapture', abortPress);

  function startDrag() {
    press.dragging = true; press.giggling = false;
    grab = press.grab;
    endFollow(false); touch(); flight.wall = 0;
    if (mode === 'smash') cancelSmash(false);
    cancelAi();
    mode = 'drag'; samples = []; dragCursor = null; air = null;
    act('carried', { ext: true, forceLoop: true });
    refreshIgnore();
  }
  function dragFrame() {
    cursorPosition().then(p => { dragCursor = p; }).catch(() => {});
    if (!dragCursor || !grab) return;
    pos.x = dragCursor.x / M.s - grab.x;
    pos.top = dragCursor.y / M.s - grab.y;
    const t = performance.now();
    if (!samples.length || t - samples[samples.length - 1].t > 8) samples.push({ t, x: pos.x, y: pos.top });
    if (samples.length > 40) samples.shift();
  }
  // 松手。第一行同步把 mode 切到 'settle'：之后的 await 期间主循环不会再进 dragFrame，
  // 也挡住重复调用（pointerup + blur 同时来）。出任何错都落回地面，不留在中间态。
  async function endDrag() {
    if (mode !== 'drag') return;
    mode = 'settle';
    const g = grab, c = dragCursor;
    const v = L.releaseVelocity(samples, performance.now());
    let vx = v.vx, vy = v.vy;
    try {
      if (c) {
        await refreshMonitors();
        // 松手时按光标所在的显示器重新定位 ground，可能换了一块屏
        const prevS = M.s;
        if (useMonitorAt(c.x, c.y)) {
          // 缩放变了：旧的逻辑坐标作废，用物理像素的光标和抓取点按新缩放重算
          if (g) { pos.x = c.x / M.s - g.x; pos.top = c.y / M.s - g.y; }
          vx *= prevS / M.s; vy *= prevS / M.s;
          await win.setSize(new LogicalSize(winW(), winH())).catch(() => {});
          lastPhys = { x: NaN, y: NaN };
        }
      }
      pos.x = clampX(pos.x);
      const h = Math.max(0, groundTop() - pos.top);
      if (h <= 2) { land(); return; }
      mode = 'air'; flight.wall = 0;
      air = { x: pos.x, h, vx, vh: -vy, floaty: false };
      refreshIgnore();
    } catch (e) {
      console.error('endDrag 失败，直接落地', e);
      land();
    } finally {
      grab = null;
    }
  }

  // 定时重读显示器：拔屏、改分辨率、任务栏变化后 M 会过期。拖拽/松手结算中不碰（endDrag 自己会刷新）。
  let syncing = false;
  async function syncMonitors() {
    if (syncing || !M || mode === 'drag' || mode === 'settle') return;
    syncing = true;
    try {
      await refreshMonitors();
      if (mode === 'drag' || mode === 'settle') return; // await 期间开始拖了，交给 endDrag
      // 按窗口中心的物理位置找所在显示器；原来那块没了就会落到最近的一块
      if (!useMonitorAt((pos.x + winW() / 2) * M.s, (pos.top + winH() / 2) * M.s)) return;
      await win.setSize(new LogicalSize(winW(), winH())).catch(() => {});
      if (mode === 'drag' || mode === 'settle') return;
      pos.x = clampX(pos.x);
      if (mode === 'air') { if (air) air.x = pos.x; }
      else pos.top = groundTop();
      lastPhys = { x: NaN, y: NaN };
      place();
    } catch (e) { console.error('syncMonitors 失败', e); }
    finally { syncing = false; }
  }
  function land(kind = 'land') {
    mode = 'normal'; air = null;
    pos.top = groundTop();
    act(kind);
    if (kind === 'dizzy') say(tr('dizzy'), 1800);
    refreshIgnore();
  }
  function airFrame(dt) {
    const r = L.stepPhysics(air, dt, { minX: minX(), maxX: maxX(), maxH: groundTop() - M.wa.y + 0 });
    const wasFloaty = air.floaty;
    air = { x: r.x, h: r.h, vx: r.vx, vh: r.vh, floaty: r.floaty };
    pos.x = r.x; pos.top = groundTop() - r.h;
    flight.wall = Math.max(flight.wall, r.hitVx);
    if (r.landed) { land(L.landingKind(r.impactVh, flight.wall)); return; }
    if (air.floaty && !wasFloaty) act('fall', { ext: true, forceLoop: true });
  }

  // ---------- AI 事件 ----------
  let aiQueue = [], aiCur = null;
  const busy = () => mode !== 'normal';
  function cancelAi() { aiCur = null; }
  function startAi(item) {
    aiCur = { item, t0: performance.now() };
    act(item.move, { ext: true, forceLoop: !!item.forceLoop, label: item.label });
  }
  function aiTick(now) {
    if (busy()) return;
    if (anim.name === 'startle') return;                // 惊醒的 startle 播完再演 AI 事件（队列留着）
    if (follow) return;                                 // 跟着光标走时不取队列，否则动作被 followTick 盖掉、事件白白耗掉
    if (press && press.giggling) return;                // 痒着的时候不抢
    if (!aiCur) {
      if (aiQueue.length) startAi(aiQueue.shift());
      return;
    }
    const el = now - aiCur.t0;
    const loops = isLoop();
    // 当前动作至少播 1 秒；单次动作要播完整才切，循环动作过了 1 秒就能切
    if (aiQueue.length && el >= 1000 && (loops || anim.done)) { startAi(aiQueue.shift()); return; }
    if (loops ? el >= aiCur.item.maxMs : anim.done) { aiCur = null; act('idle'); }
  }
  function onPetEvent(ev) {
    const m = L.mapEvent(ev);
    if (!m) return;
    wake();                                             // 睡着时先惊醒，AI 动作留在队列里等 startle 播完
    if (m.kind === 'say') { say(m.text, 4000); return; }
    endFollow(false);
    aiQueue = L.enqueue(aiQueue, m);
  }

  // ---------- 拖文件来砸 ----------
  let smash = null;
  let dragHover = false;
  let lastOver = false;      // 最近一次拖入 over 事件里落点是否在桌宠身上
  const discard = paths => invoke('discard_dropped', { paths }).catch(() => {});

  // over：落点是否在桌宠身上。不在身上就是拖错了地方，丢弃（把白名单撤掉），不进砸文件流程。
  function onDrop(paths, over) {
    dragHover = false;
    if (!paths || !paths.length) return;
    touch();
    paths = Array.from(new Set(paths));
    if (mode !== 'normal' || !over) {
      // 正在砸的队列里还没处理的路径不能撤：白名单按路径记，撤了会让那一锤落空
      const live = smash ? new Set(smash.files.slice(smash.idx)) : new Set();
      discard(paths.filter(p => !live.has(p)));
      return;
    }
    if (paths.length > MAX_FILES) { discard(paths); say(tr('tooMany', { max: MAX_FILES }), 3000); act('look'); return; }
    cancelAi(); endFollow(false);
    // pending：先向 Rust 问哪些是文件夹（只为气泡措辞），答复前 smashTick 空转；期间点桌宠照样能取消
    const s = smash = { files: paths, kinds: [], pending: true, idx: 0, hitDone: false, result: null, phase: 'smash', animDone: false };
    mode = 'smash';
    invoke('dropped_kinds', { paths }).then(k => { s.kinds = k; }).catch(() => {})
      .finally(() => { if (smash === s && s.pending) { s.pending = false; smashStartFile(); } });
  }
  function smashStartFile() {
    const s = smash, name = L.baseName(s.files[s.idx]);
    s.hitDone = false; s.result = null; s.phase = 'smash'; s.animDone = false;
    smashCharging = true;
    // 气泡最多两行：长文件名先截短，免得把“点我取消”挤出去（完整名在文件上方的小标签里）
    const ch = Array.from(name), shortName = ch.length > 14 ? ch.slice(0, 13).join('') + '…' : name;
    say(tr(s.kinds[s.idx] ? 'smashDir' : 'smashFile', { name: shortName }), 1e9, true);
    act('smash', { ext: true, label: name });
    refreshIgnore();
  }
  function smashTick() {
    const s = smash;
    if (!s) { mode = 'normal'; return; }
    if (s.pending) return;
    const len = moveData().frames.length;
    if (!s.animDone) {
      anim.i++;
      if (s.phase === 'smash' && !s.hitDone && anim.i >= (moveData().hit ?? Math.floor(len / 2))) {
        s.hitDone = true;
        smashCharging = false;           // 道具落下后不用再强制接收点击；取消已来不及
        refreshIgnore();
        const file = s.files[s.idx];
        // 可信端只接受“刚拖进来”的路径，且只移进回收站
        invoke('trash_dropped', { path: file })
          .then(() => { s.result = 'ok'; })
          .catch(err => { s.result = String(err || tr('deleteFailed')); });
      }
      if (anim.i >= len) { anim.i = len - 1; s.animDone = true; }
    }
    if (!s.animDone) return;
    if (s.phase === 'oops') { smashAdvance(); return; }
    if (s.result === null) return;      // 回收站还没答复，定在最后一帧等
    if (s.result !== 'ok') {
      s.phase = 'oops'; s.animDone = false;
      clearBubble(true); // 先撤掉“点我取消”，再显示失败原因
      say(s.result.slice(0, 16), 3000);
      act('oops', { ext: true });
      return;
    }
    smashAdvance();
  }
  function smashAdvance() {
    smash.idx++;
    if (smash.idx >= smash.files.length) { endSmash(); act('idle'); return; }
    smashStartFile();
  }
  function endSmash() {
    smash = null; smashCharging = false; mode = 'normal';
    clearBubble(true);
    refreshIgnore();
  }
  function cancelSmash(withPout) {
    if (!smash) return;
    const s = smash;
    // 当前这个若已经砸下去了就不管它，其余全部从白名单撤掉
    discard(s.files.slice(s.hitDone ? s.idx + 1 : s.idx));
    endSmash();
    if (!withPout) return;
    if (s.hitDone) {
      // 当前这个已经交给回收站了，撤不回；只能说后面的不砸了（没有后面就不说话）
      act('idle');
      if (s.idx + 1 < s.files.length) say(tr('smashRest'), 2500);
    } else { act('pout'); say(tr('smashCancel'), 2500); }
  }

  // ---------- 主循环 ----------
  function loop(t) {
    // try/finally：任何一帧抛错都只丢这一帧，requestAnimationFrame 一定会再排上，主循环不会停
    try { loopBody(t); }
    catch (e) {
      const msg = String(e && e.stack || e);
      if (msg !== lastLoopErr) { lastLoopErr = msg; console.error('主循环出错（已跳过这一帧）', e); }
    } finally { requestAnimationFrame(loop); }
  }
  let lastLoopErr = '';
  function loopBody(t) {
    const dt = Math.min(0.5, Math.max(0, (t - lastT) / 1000));
    lastT = t;
    if (M) {
      acc += dt;
      for (let n = 0; acc >= 1 / fps && n < 6; n++) { acc -= 1 / fps; frameTick(); }
      if (acc > 1) acc = 0;
      if (mode === 'drag') dragFrame();
      else if (mode === 'air') airFrame(dt);
      else walkStep(dt);
      behaviorTick();
      aiTick(t);
      if (bubble.text && !bubble.sticky && t > bubble.until) clearBubble();
      draw();
      renderTag();
      place();
    }
  }

  // ---------- 启动 ----------
  async function init() {
    const cfg = await invoke('get_settings');
    await refreshMonitors();
    let outer = { x: 0, y: 0 };
    try { outer = await win.outerPosition(); } catch (e) { /* 用 0,0 */ }
    if (!monitors.length) { // 极端兜底：取不到显示器就按 1080p 的样子凑一个
      monitors = [makeM({ scaleFactor: 1, position: { x: 0, y: 0 }, size: { width: 1920, height: 1040 } })];
    }
    useMonitorAt(outer.x, outer.y);
    act('idle');
    await applyScale(cfg.scale);
    pos.x = minX() + Math.random() * (maxX() - minX());
    pos.top = groundTop();
    lastPhys = { x: NaN, y: NaN };
    place();
    draw();
    await win.show();

    T.event.listen('pet-event', e => onPetEvent(e.payload));
    T.event.listen('settings-changed', async e => {
      if (e.payload.quiet) { aiQueue = []; if (aiCur && mode === 'normal') { cancelAi(); act('idle'); } }
      if (e.payload.scale !== K) await applyScale(e.payload.scale);
    });
    T.webview.getCurrentWebview().onDragDropEvent(e => {
      const p = e.payload;
      if (p.type === 'enter' || p.type === 'over') {
        const x = p.position.x / M.s, y = p.position.y / M.s;
        const over = lastOver = hitAt(x, y);
        if (over && mode === 'normal' && !dragHover) { dragHover = true; endFollow(false); cancelAi(); touch(); act('look'); }
        else if (!over) dragHover = false;
      } else if (p.type === 'leave') { dragHover = false; lastOver = false; }
      else if (p.type === 'drop') {
        // drop 事件若带落点就按落点判，否则用最近一次 over 的结果
        const over = p.position ? hitAt(p.position.x / M.s, p.position.y / M.s) : lastOver;
        lastOver = false;
        onDrop(p.paths, over);
      }
    });
    setInterval(pollCursor, 50);
    setInterval(syncMonitors, 5000);
    requestAnimationFrame(loop);
  }
  // 排查用：在 WebView2 远程调试里读内部状态（只读，不改任何东西）
  window.__petDebug = () => ({ cursor, ignoring, mode, lastPhys, pos, K, M, anim: anim && anim.name, hitCenter: hitAt(FEET_X * K, BUBBLE + (stage.h - 8) * K) });
  init().catch(err => { console.error(err); win.show().catch(() => {}); });
})();
