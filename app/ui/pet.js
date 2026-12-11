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
  // 台面（见 logic.js 的 LEDGE）：屏幕上够长的横向反差边，站得上去。坐标都是逻辑像素
  let ledge = null;          // 当前站着的台面 {y,x0,x1,open0,open1}；null = 站在显示器底边
  let below = [];            // 空中/拖拽时扫到的脚下候选
  let ledgeOn = true;        // 托盘开关
  let detailsOn = true;      // 托盘开关：显示工作内容（AI 事件带来的弹出的字）。关了就一个字都不出
  let climbOn = true;        // 托盘开关：自己跳上跳下（依赖 ledgeOn）
  let scanBusy = false;      // 一次只放一个扫描在途
  let lastScan = 0, scanPause = 0, scanGen = 0, scanMiss = 0, scanErrLogged = false;
  let lastActive = performance.now();  // 最近一次用户交互
  const flight = { wall: 0 };          // 本次飞行撞侧边的最大水平速度
  let yawning = false;       // 正在打哈欠准备睡：播完入睡，被打断就取消（act() 切到别的动作会清掉）
  let sleepHold = false;     // 玩具箱“哄睡”后：光标离开过身边之前，不因靠近而取消哈欠/惊醒
  let feed = L.feedInit();   // 吃饼干的记录（含自己吃的），用来判断撑着没有
  let cursorTrail = [];      // 光标最近的采样（窗口坐标），扑光标判定用；不满足扑的前提时清空
  let pounceReadyAt = 0;     // 扑光标冷却结束时间
  let shake = null, shaken = false;    // 拖拽中的摇晃检测状态 / 已摇晕标记（落地必晕）
  let climb = null;          // 自己跳：{kind:'up'|'down', phase:'walk'|'crouch', goalX, tgt, dx, onLedge, t0}；null = 没在准备
  let jumpAt = 0;            // 下次想自己跳的时间；0 = init 里再定
  let jumpKind = null;       // 调试钩子强制这次只做 up / down
  let jumpTgt = null;        // 起跳时选定的目标台面：落点候选里补上它（扫描带只读脚底以下，往上跳时读不到它）
  let pendingGreet = 0;      // 想问候的时间戳（0 = 没有）；等空闲再说，8 秒内没等到就算了
  const GREET_KEY = 'clawd.lastGreetDay';
  let lastGreetDay = '';
  try { lastGreetDay = localStorage.getItem(GREET_KEY) || ''; } catch (e) { /* 取不到就当没问候过 */ }
  const touch = () => { lastActive = performance.now(); };

  // ---------- 尺寸与位置 ----------
  const winW = () => stage.w * K;
  const winH = () => stage.h * K + BUBBLE;
  const groundTop = () => M.wa.y + M.wa.h - winH();
  const minX = () => M.wa.x - EDGE * K;
  const maxX = () => M.wa.x + M.wa.w - winW() + EDGE * K;
  const clampX = x => Math.max(minX(), Math.min(maxX(), x));
  // 站着时的窗口 top：站台面时窗口底边（=脚底）贴着台面
  const floorTop = () => (ledge ? ledge.y - winH() : groundTop());
  // 站着时 pos.x 的可走范围：显示器范围与台面范围（离端点留一点）的交集
  function walkRange() {
    let lo = minX(), hi = maxX();
    if (ledge) {
      const r = L.ledgeWalkRange(ledge, FEET_X * K, L.LEDGE.endArt * K);
      lo = Math.max(lo, r.min); hi = Math.min(hi, r.max);
      if (lo > hi) lo = hi = Math.max(minX(), Math.min(maxX(), r.min));
    }
    return { lo, hi };
  }
  const clampWalk = x => { const r = walkRange(); return Math.max(r.lo, Math.min(r.hi, x)); };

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
    ledge = null; resetScan(); if (climb) cancelClimb(performance.now()); jumpTgt = null;   // 换了显示器坐标系就变了：旧台面作废，下一帧立刻重扫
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
      pos.x = clampWalk(pos.x);
      if (mode === 'normal' || mode === 'smash') pos.top = floorTop(); // 拖拽、松手结算、空中时别把它硬按回地面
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
    if (name !== 'yawn') yawning = false;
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
    if (anim.name === 'pounce') say(tr(Math.random() < 0.5 ? 'pounceA' : 'pounceB'), 1800);  // 扑完：抓到啦
    if (anim.name !== 'idle') { act('idle'); return; }
    if (dragHover) { act('look'); return; }
    const pick = L.pickNext(lastPick, Math.random, ART.moves);
    lastPick = pick;
    if (Math.random() < 0.5) dir = -dir;
    // 闲着自己吃只记数、不会把自己吃撑（撑着是“被你喂多了”）；撑着的时候干脆不自己找饼干
    if (pick === 'cookie') {
      const now = performance.now();
      if (L.isFull(feed, now)) act('stretch');
      else { feed = L.recordEat(feed, now); act('cookie'); }
    } else act(pick);
  }

  // walk：1 美术像素/帧（12fps），在 rAF 里按真实时间连续移动，比逐帧跳更顺
  function walkStep(dt) {
    if (anim.name !== 'walk' || mode !== 'normal') return;
    pos.x += dir * (follow ? L.FOLLOW.speed : 1) * K * fps * dt;
    const { lo, hi } = walkRange();
    if (follow || climb) { pos.x = Math.max(lo, Math.min(hi, pos.x)); return; }   // 跟随、走去起跳点：不反弹也不踩空，followTick / climbStep 会在边上停下
    if (pos.x < lo || pos.x > hi) {
      // 越界是台面端点（不是显示器边）才可能踩空；显示器边照旧转身
      const atLedgeEnd = !!ledge && (pos.x < lo ? lo > minX() : hi < maxX());
      pos.x = Math.max(lo, Math.min(hi, pos.x));
      if (atLedgeEnd && !press && Math.random() < L.LEDGE.stepOff) { stepOffLedge(); return; }
      dir = -dir;
    }
  }

  // ---------- 台面：脱离与扫描 ----------
  function resetScan() { below = []; lastScan = 0; scanGen++; scanMiss = 0; }
  // 踩空 / 台面消失的统一入口：从台面掉进空中。h 不用给：airFrame 每帧按脚下重新算离落点多高
  function leaveLedge(vx, vh, pose = 'startle') {
    ledge = null; resetScan();
    mode = 'air'; flight.wall = 0;
    air = { x: pos.x, h: 0, vx, vh, floaty: false };
    cancelAi(); endFollow(false);
    act(pose, { ext: true, forceLoop: true });
    refreshIgnore();
  }
  // 往外踩出去：脚中心要落到台面范围之外，否则落下去又被同一条台面接住
  function stepOffLedge() {
    const edge = dir > 0 ? ledge.x1 : ledge.x0;
    pos.x = clampX(edge + dir * 2 * K - FEET_X * K);
    leaveLedge(dir * 80, 140);
  }
  // 扫描结果回来：缩放变了、状态对不上（已落地、已被拖走、换了台面……）就丢掉
  function onScan(tok, raw) {
    if (tok.gen !== scanGen || !M || M.s !== tok.s || !ledgeOn) return;
    const list = raw.map(l => L.ledgeToLogical(l, tok.s));
    if (tok.kind === 'fall') {
      if (mode === 'drag' || mode === 'air') {
        below = list;
        // 自己跳的目标：这次扫描带盖到了它、却没读到 = 它没了（交给落点逻辑自然往下掉）；没盖到（脚还在它下面）就留着
        if (jumpTgt && jumpTgt.y > tok.y0 + 2) {
          const f = list.find(l => Math.abs(l.y - jumpTgt.y) <= L.LEDGE.ride && l.x0 < jumpTgt.x1 && l.x1 > jumpTgt.x0);
          // 起跳前的扫描已认定它是顶面；落下扫描区域更高，主色可能把它翻成 bottom，这里不让标记把目标弄丢
          jumpTgt = f ? { ...f, bottom: false } : null;
        }
      }
      return;
    }
    if (ledge !== tok.ledge || (mode !== 'normal' && mode !== 'smash')) return;
    const found = L.ledgeTrack(list, ledge, pos.x + FEET_X * K, L.LEDGE.ride);
    if (found) {
      scanMiss = 0;
      const moved = found.y !== ledge.y;
      ledge = found;
      if (moved) pos.top = floorTop();   // 台面上下动了（拖窗口）：搭便车
      return;
    }
    // 砸文件期间只跟随不掉；被按住时也不掉（松手后下一次扫描再判）
    if (++scanMiss >= L.LEDGE.missMax && mode === 'normal' && !press) leaveLedge(0, 0);
  }
  function scanTick(t) {
    if (!ledgeOn) {
      // 开关关了：smash 或按住时先留着，回到 normal 且松手后再掉下去，不瞬移
      if (ledge && mode === 'normal' && !press) leaveLedge(0, 0);
      return;
    }
    if (scanBusy || !M || t < scanPause || document.hidden) return;
    const kind = (mode === 'drag' || mode === 'air') ? 'fall' : ((mode === 'normal' || mode === 'smash') && ledge ? 'stand' : null);
    const every = kind === 'fall' ? L.LEDGE.fallMs : sleeping ? L.LEDGE.sleepMs : L.LEDGE.standMs;
    if (!kind || t - lastScan < every) return;
    const s = M.s, fx = pos.x + FEET_X * K, fy = pos.top + winH();
    // 横向：脚中心左右各 sideArt；竖向：落下时从脚底上方 3 行到底边，站着时台面上下 ride（再多留 2）
    let y0, y1;
    if (kind === 'fall') { y0 = fy - 3 / s; y1 = M.wa.y + M.wa.h; }
    else { y0 = ledge.y - L.LEDGE.ride - 2; y1 = ledge.y + L.LEDGE.ride + 2; }
    lastScan = t;
    const a = scanArgs(fx, y0, y1, L.LEDGE.sideArt * K, kind === 'stand' ? 2 : 1);
    if (!a) return;
    const tok = { kind, gen: scanGen, s, ledge, y0 };
    scanBusy = true;
    invoke('scan_ledges', a)
      .then(raw => onScan(tok, raw))
      .catch(scanFail)
      .finally(() => { scanBusy = false; });
  }
  function scanFail(e) {
    // 出错不算“台面没了”；放慢重试，免得每帧刷日志
    if (!scanErrLogged) { scanErrLogged = true; console.error('台面扫描失败', e); }
    scanPause = performance.now() + 5000;
  }
  // 扫描参数：以脚中心 fx 为中心左右各 half、逻辑纵向 y0..y1 的一条带（裁到工作区内）。带太小返回 null。
  // 紧挨着的边是同一个块，只站最上面那条；块的下沿不能站、字不算（靠表面不均匀和上方留空）。
  // 这些都要看扫描带上方的像素，所以 Rust 端会再往上读 ctx 行（只用来判断，不返回那一段的台面）；
  // 落下、站着、起跳前的扫描传同一个 ctx，各处才对同一条边得出同样的结论，不会掉下去又被接住来回循环
  function scanArgs(fx, y0, y1, half, minLenDiv) {
    const s = M.s;
    const clear = Math.round(L.LEDGE.clearArt * K * s);
    const x0 = Math.max(fx - half, M.wa.x), x1 = Math.min(fx + half, M.wa.x + M.wa.w);
    y0 = Math.max(y0, M.wa.y); y1 = Math.min(y1, M.wa.y + M.wa.h);
    const px = Math.round(x0 * s), py = Math.round(y0 * s);
    const w = Math.round(x1 * s) - px, h = Math.round(y1 * s) - py;
    if (w <= 0 || h < 3) return null;
    const ctx = Math.max(0, Math.min(Math.round(L.LEDGE.ctxArt * K * s), py - Math.round(M.wa.y * s)));   // 不读到工作区上沿以外
    const mw = L.LEDGE.maskArt * K;
    const mask = [Math.round((fx - mw) * s), Math.round(pos.top * s), Math.round(2 * mw * s), Math.round(winH() * s)];
    // 站着时脚下被 mask 挡掉中间一截，窄台面可见部分不到 minArt；minLen 减半，否则会被误判成扫不到、掉下去又被接住，来回循环
    const minLen = Math.round(L.LEDGE.minArt * K * s / minLenDiv);
    return { x: px, y: py, w, h, minLen, clear, ctx, mask };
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

  // 弹出的字（工作内容、砸的文件名）：一个字一个字蹦出来排成一行（时间线见 logic.js 的 tagTimeline）。
  // 锚点是这一行底边中心，来自 moves.js 的 label；labelUntil 之后（道具砸下去了）就收掉。
  // 一行放不下就分段（命令、文件名按窗口宽度）；typing 的整条命令打完停一下再循环，其余只打一遍、停在最后一段
  // （砸文件例外：只有一段，名字缩短中间也要整个露出来，锤子落下前一直看得见）。
  // 这一段的 DOM 只在换段时重建，每帧只改变了的字的 transform/opacity。内容一律 textContent，不进 innerHTML
  const tagSt = { anim: null, text: '', maxW: 0, t0: 0, chunks: [], lens: [], loop: false, ci: -1, spans: [], sig: [], w: 0, h: 13, pos: '' };
  const measureCtx = document.createElement('canvas').getContext('2d');
  const charW = new Map();
  let measureFont = '';
  function syncFont() {                                        // 用页面上实际生效的字体量字宽，样式一改这里自动跟着
    const font = getComputedStyle(tagEl).font;
    if (font !== measureFont) { measureFont = font; measureCtx.font = font; charW.clear(); }
  }
  function widthOf(ch) {
    let w = charW.get(ch);
    if (w === undefined) { w = measureCtx.measureText(ch).width; charW.set(ch, w); }
    return w;
  }
  function tagReset() {
    if (tagSt.anim === null && tagSt.ci < 0) { tagEl.style.display = 'none'; return; }
    Object.assign(tagSt, { anim: null, text: '', chunks: [], lens: [], ci: -1, spans: [], sig: [], pos: '' });
    tagEl.textContent = '';
    tagEl.style.display = 'none';
  }
  function tagBuild(ci) {
    tagSt.ci = ci;
    tagEl.textContent = '';
    tagSt.spans = Array.from(tagSt.chunks[ci]).map(c => {
      const s = document.createElement('span');
      s.textContent = c;
      tagEl.appendChild(s);
      return s;
    });
    tagSt.sig = tagSt.spans.map(() => '');
    tagEl.style.display = 'block';
    tagSt.w = tagEl.offsetWidth; tagSt.h = tagEl.offsetHeight; tagSt.pos = '';
  }
  function renderTag(now) {
    const m = moveData();
    const text = anim.label;
    let anchor = Array.isArray(m.label) ? m.label : null;
    if (text && !anchor && anim.name === 'smash') anchor = [stage.feetX + 15, 4]; // 没标锚点：放头顶右上
    if (!text || !anchor || (m.labelUntil != null && anim.i >= m.labelUntil)) { tagReset(); return; }
    const maxW = winW() - 2 * L.TAG.margin - 2;               // 再留 2px 给描边
    if (tagSt.anim !== anim || tagSt.text !== text) {
      Object.assign(tagSt, { anim, text, t0: now, maxW: 0, ci: -1 });
      tagSt.loop = anim.name === 'typing';
    }
    if (tagSt.maxW !== maxW) {                                 // 换了像素倍数：窗口宽度变了，重新分段（时间不重来）
      tagSt.maxW = maxW;
      syncFont();
      tagSt.chunks = anim.name === 'smash' ? [L.tagFit(text, widthOf, maxW)] : L.tagChunks(text, widthOf, maxW);
      tagSt.lens = tagSt.chunks.map(c => Array.from(c).length);
      tagSt.ci = -1;
    }
    tagEl.style.visibility = bubble.text ? 'hidden' : 'visible';   // 和气泡撞在一起时让气泡（计时照常走）
    const tl = L.tagTimeline(tagSt.lens, now - tagSt.t0, tagSt.loop);
    if (!tl) { tagEl.style.display = 'none'; tagSt.ci = -1; return; }
    if (tl.ci !== tagSt.ci) tagBuild(tl.ci);
    for (let k = 0; k < tagSt.spans.length; k++) {
      const p = L.tagPose(tl.local - k * L.TAG.charMs, tl.float);
      const dy = Math.round(p.dy * 2) / 2, a = Math.round(p.a * 20) / 20;
      const sig = dy + '|' + a;
      if (sig !== tagSt.sig[k]) { tagSt.sig[k] = sig; tagSt.spans[k].style.transform = 'translateY(' + dy + 'px)'; tagSt.spans[k].style.opacity = a; }
    }
    const g = geo();
    const q = L.toWindow(anchor[0], anchor[1], g);
    const b0 = L.toWindow(L.BODY_ZONE.x0, L.BODY_ZONE.top, g), b1 = L.toWindow(L.BODY_ZONE.x1, L.BODY_ZONE.top, g);
    const at = L.tagPlace({ ax: q.x, ay: q.y, w: tagSt.w, h: tagSt.h, winW: winW(), topPad: L.TAG.overshoot + 3,
      body: { x0: Math.min(b0.x, b1.x), x1: Math.max(b0.x, b1.x), top: b0.y } });
    const pos = at.left + ',' + at.top;
    if (pos !== tagSt.pos) { tagSt.pos = pos; tagEl.style.left = at.left + 'px'; tagEl.style.top = at.top + 'px'; }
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
      const now = performance.now();
      cursorTrail.push({ t: now, x: cursor.x, y: cursor.y });
      while (cursorTrail.length > 1 && now - cursorTrail[1].t > L.POUNCE.dwellMs + 100) cursorTrail.shift();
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
    sleepHold = false;
    act('startle'); say(tr('wake'), 1500); touch();
    if (L.needGreet(lastGreetDay, new Date())) pendingGreet = performance.now();   // 睡过了午夜：醒来再问候一次
    return true;
  }
  // 你喂的饼干（玩具箱）：2 分钟内吃到第 4 块就撑着（闲着自己吃的也算数），之后 2 分钟内一律 full
  function eatCookie() {
    const r = L.feedCookie(feed, performance.now());
    feed = r.state;
    if (r.kind === 'full') { act('full'); say(tr('full'), 2000); } else act('cookie');
  }
  // 睡前先打哈欠：播完才入睡（behaviorTick 里接）。force 是玩具箱“哄睡”，光标就在身边也照睡
  function startYawn(force) {
    act('yawn', { ext: true });
    yawning = true;
    sleepHold = !!force;
  }
  function cancelYawn() { yawning = false; sleepHold = false; touch(); act('idle'); }
  function greetNow() {
    pendingGreet = 0;
    const d = new Date(), g = L.greeting(d.getHours());
    lastGreetDay = L.dayKey(d);
    try { localStorage.setItem(GREET_KEY, lastGreetDay); } catch (e) { /* 存不了就下次再问候 */ }
    touch();
    act(g.move);
    say(tr(g.key), 3000);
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
    const dx = clampWalk(pos.x + cursor.x - FEET_X * K) - pos.x;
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
    if (mode !== 'normal') { cursorTrail.length = 0; return; }
    const near = L.nearBody(cursor.x - FEET_X * K, cursor.y - bodyCy(), K);
    if (sleepHold && !near) sleepHold = false;          // 哄睡后光标走开过，之后恢复“靠近就惊醒”
    if (sleeping) {
      if (near && !sleepHold) wake();
    } else if (yawning) {
      // 哈欠期间被打断：光标靠近、按下、AI、拖文件、跟随 → 取消入睡（还没睡着，不演 startle）
      if (press || follow || dragHover || aiCur || aiQueue.length || (near && !sleepHold)) cancelYawn();
      else if (anim.done) { act('sleep', { ext: true, forceLoop: true }); sleeping = true; }
    } else if (!follow && !press && !dragHover && !aiCur && !aiQueue.length && anim.name !== 'startle'
      && L.shouldSleep(now, lastActive) && !near) {      // 光标就停在身边：入睡立刻会被叫醒，干脆不睡
      startYawn(false);
    }
    const idleFree = anim.name === 'idle' && !sleeping && !yawning && !follow && !aiCur && !aiQueue.length && !press && !dragHover;
    if (pendingGreet) {
      if (now - pendingGreet > 8000) pendingGreet = 0;
      else if (idleFree) { greetNow(); return; }
    }
    // 扑光标：只在空闲站着时统计光标驻留，一旦不满足前提就清空重新计时
    if (!idleFree) { cursorTrail.length = 0; return; }
    if (L.shouldPounce(cursorTrail, now, { K, feetX: FEET_X, oy: stage.oy }, pounceReadyAt)) {
      pounceReadyAt = now + L.POUNCE.cooldownMs;
      cursorTrail.length = 0;
      touch(); act('pounce');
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

  // ---------- 右键玩具箱 ----------
  // 原生菜单（Tauri menu API，权限见 capabilities/default.json）。菜单是弹出后才点的，执行时要再判一次状态
  function toy(fn) {
    if (mode !== 'normal' || press || dragHover) return;
    cancelAi(); endFollow(false); touch();      // 和 userReact 一样的语义
    fn();
  }
  const TOYS = [
    ['menuCookie', () => toy(eatCookie)],
    ['menuJuggle', () => toy(() => act('juggle'))],
    ['menuBubbles', () => toy(() => act('bubbles'))],
    ['menuDance', () => toy(() => act('dance'))],
    ['menuFollow', () => toy(startFollow)],
    ['menuSleep', () => toy(() => { if (!sleeping) startYawn(true); })],
  ];
  let menuP = null, menuAt = 0;
  function buildToyMenu() {
    const { Menu, MenuItem } = T.menu;
    return Promise.all(TOYS.map(([key, action]) => MenuItem.new({ id: key, text: tr(key), action })))
      .then(items => Menu.new({ items }));
  }
  async function openToyBox() {
    const now = performance.now();
    if (menuAt && now - menuAt < 30000) return;      // 已经开着：别叠第二个（30 秒兜底，防 popup 没返回）
    menuAt = now; touch();
    try {
      if (!menuP) menuP = buildToyMenu();
      await (await menuP).popup();
    } catch (e) { menuP = null; console.error('玩具箱菜单失败', e); }
    finally { menuAt = 0; }
  }
  // 整页都不要 WebView 自带的右键菜单；只有点在桌宠身上、且不在砸文件/拖拽/空中时才弹玩具箱
  document.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (mode !== 'normal' || press || dragHover || smashCharging) return;
    if (!hitAt(e.clientX, e.clientY)) return;
    openToyBox();
  });

  function startDrag() {
    press.dragging = true; press.giggling = false;
    shake = null; shaken = false;                       // 新的一次拎起（含空中接住）：旧的摇晕标记作废
    grab = press.grab;
    endFollow(false); touch(); flight.wall = 0;
    if (mode === 'smash') cancelSmash(false);
    cancelAi();
    mode = 'drag'; samples = []; dragCursor = null; air = null;
    ledge = null; resetScan(); if (climb) cancelClimb(performance.now()); jumpTgt = null;   // 拎起来就离开台面；拖着时开始扫脚下
    act('carried', { ext: true, forceLoop: true });
    refreshIgnore();
  }
  function dragFrame() {
    cursorPosition().then(p => { dragCursor = p; }).catch(() => {});
    if (!dragCursor || !grab) return;
    pos.x = dragCursor.x / M.s - grab.x;
    pos.top = dragCursor.y / M.s - grab.y;
    const t = performance.now();
    if (!shaken) {                                      // 左右猛摇：换成 shaken 动画，落地必晕
      shake = shake ? L.shakeStep(shake, pos.x, t) : L.shakeInit(pos.x);
      if (shake.shaken) { shaken = true; act('shaken', { ext: true, forceLoop: true }); }
    }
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
      const tgt = ledgeOn ? L.ledgeBelow(below, pos.x + FEET_X * K, pos.top + winH(), M.wa.y + M.wa.h) : null;
      const h = Math.max(0, (tgt ? tgt.y - winH() : groundTop()) - pos.top);
      if (h <= 2) { land('land', tgt); return; }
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
      const perched = mode === 'normal' && !!ledge && !press;   // useMonitorAt 会清掉 ledge，先记下
      if (!useMonitorAt((pos.x + winW() / 2) * M.s, (pos.top + winH() / 2) * M.s)) return;
      await win.setSize(new LogicalSize(winW(), winH())).catch(() => {});
      if (mode === 'drag' || mode === 'settle') return;
      pos.x = clampX(pos.x);
      if (mode === 'air') { if (air) air.x = pos.x; }
      else if (perched && mode === 'normal' && !press) leaveLedge(0, 0);   // 台面所在的屏幕信息变了：正常掉下去，不瞬移贴地
      else pos.top = floorTop();
      lastPhys = { x: NaN, y: NaN };
      place();
    } catch (e) { console.error('syncMonitors 失败', e); }
    finally { syncing = false; }
  }
  function land(kind = 'land', tgt = null) {
    if (shaken) kind = 'dizzy';                          // 摇晕过的不管冲击大小都晕
    shaken = false; shake = null;
    mode = 'normal'; air = null; jumpTgt = null;
    resetScan();
    ledge = ledgeOn && tgt ? { ...tgt } : null;
    pos.x = clampWalk(pos.x);
    pos.top = floorTop();
    act(kind);
    if (kind === 'dizzy') say(tr('dizzy'), 1800);
    refreshIgnore();
  }
  function airFrame(dt) {
    // 每帧按脚现在的位置重选落点：脚下第一条台面，没有就是底边。h 是脚到落点的高度，所以先按落点重算
    const cand = jumpTgt ? below.concat([jumpTgt]) : below;
    const tgt = ledgeOn ? L.ledgeBelow(cand, pos.x + FEET_X * K, pos.top + winH(), M.wa.y + M.wa.h) : null;
    const ft = tgt ? tgt.y - winH() : groundTop();
    air.h = Math.max(0, ft - pos.top);
    const r = L.stepPhysics(air, dt, { minX: minX(), maxX: maxX(), maxH: Math.max(0, ft - M.wa.y) });
    const wasFloaty = air.floaty;
    air = { x: r.x, h: r.h, vx: r.vx, vh: r.vh, floaty: r.floaty };
    pos.x = r.x; pos.top = ft - r.h;
    flight.wall = Math.max(flight.wall, r.hitVx);
    if (r.landed) { land(L.landingKind(r.impactVh, flight.wall), tgt); return; }
    if (air.floaty && !wasFloaty) act('fall', { ext: true, forceLoop: true });
  }

  // ---------- AI 事件 ----------
  let aiQueue = [], aiCur = null;
  let busySt = {};           // 回合进行中的 session（logic.js busyStep）。空档轮流播 ponder 和 laptop
  let busyFresh = false;     // 刚收到 busy（提交了 prompt）、还没开始演：下一次从 ponder 开始
  let lastBusyMove = '';     // 忙的时候最近演的是 ponder 还是 laptop；被工具动作打断后接着演另一个
  const busy = () => mode !== 'normal';
  function cancelAi() { aiCur = null; }
  function startAi(item) {
    aiCur = { item, t0: performance.now() };
    if (item.move === 'cookie') feed = L.recordEat(feed, aiCur.t0);   // AI 喂的也算一块，但不会因此撑着
    if (item.busy) lastBusyMove = item.move;
    act(item.move, { ext: true, forceLoop: !!item.forceLoop, label: item.label });
  }
  // 队列空了、还有 session 在忙：顺着 AI 事件的同一条路演 ponder / laptop（follow/拖拽/睡着等闸门都在 aiTick 里，jumpAllowed 也靠 aiCur 挡住）。
  // since 是这一段忙开始的时间，first 是先演哪个；之后每 BUSY_SWITCH_MS 换一个（换的时候等当前这一圈演完，见 aiTick）。
  // 没画的动作由 FALLBACK 顶替，forceLoop 让顶替的单次动作（think）也循环
  const turnBusy = now => L.isBusy(busySt, now);
  function startBusy(now) {
    const first = L.busyFirst(busyFresh, lastBusyMove);
    busyFresh = false;
    startAi({ move: first, first, since: now, label: null, forceLoop: true, maxMs: L.LOOP_MAX_MS, busy: true });
  }
  function aiTick(now) {
    if (busy()) return;
    if (anim.name === 'startle') return;                // 惊醒的 startle 播完再演 AI 事件（队列留着）
    if (follow) return;                                 // 跟着光标走时不取队列，否则动作被 followTick 盖掉、事件白白耗掉
    if (press && press.giggling) return;                // 痒着的时候不抢
    if (!aiCur) {
      if (aiQueue.length) startAi(aiQueue.shift());
      else if (!sleeping && !yawning && !dragHover && L.busyMayStart(anim) && turnBusy(now)) startBusy(now);   // 睡着不自己醒：busy 事件到达时 onPetEvent 会 wake()
      return;
    }
    const el = now - aiCur.t0;
    const loops = isLoop();
    // 当前动作至少播 1 秒；单次动作要播完整才切，循环动作过了 1 秒就能切
    if (aiQueue.length && el >= 1000 && (loops || anim.done)) { startAi(aiQueue.shift()); return; }
    if (aiCur.item.busy) {                              // 一直演到回合结束（或 BUSY_TTL_MS 没动静）
      const it = aiCur.item;
      if (!turnBusy(now)) { aiCur = null; busyFresh = false; act('idle'); return; }
      const since = now - it.since, want = L.busyMove(since, it.first);
      // 该换了：等当前这一圈演完（anim.i 回到 0）再换，免得半截动作被切掉；圈很长的话最多拖 2.5 秒
      if (want !== it.move && (anim.i === 0 || since % L.BUSY_SWITCH_MS > 2500)) startAi({ ...it, move: want });
      return;
    }
    if (loops ? el >= aiCur.item.maxMs : anim.done) {
      aiCur = null;
      if (turnBusy(now)) startBusy(now); else act('idle'); // 回合还在：直接接着忙，不闪一下 idle
    }
  }
  function onPetEvent(ev) {
    busySt = L.busyStep(busySt, ev, performance.now());
    const m = L.mapEvent(ev);
    if (!m) {
      if (ev && ev.kind === 'notify' && ev.type === 'busy') {
        busyFresh = true;
        wake(); if (yawning) cancelYawn();
        if (aiCur && aiCur.item.busy && mode === 'normal') startBusy(performance.now());   // 上一段忙还没收就又发了 prompt：重新从 ponder 开始
      }
      return;
    }   // 新的一轮开始：和别的事件一样可以叫醒它，之后不会因为 busy 反复醒
    if (!detailsOn && m.label) m.label = null;          // 共享屏幕时不想露出文件名、命令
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

  // ---------- 自己跳：往上跳到台面 / 从台面跳下来 ----------
  // 隔一阵子（L.JUMP 的间隔）想一次：站在台面上有 downChance 先考虑跳下，否则扫头顶上方一条带找够得着的台面。
  // 流程：走到起跳点（walk）→ 蓄力（crouch）→ 起跳（air 模式，用现成的落点逻辑接住，目标没了就自然往下掉）。
  // 任何一步里不再满足 jumpAllowed 就放弃，回 idle。
  const jumpSnap = ignoreAnim => ({
    ledgeOn, climbOn, hidden: document.hidden, mode, press, sleeping, yawning, follow, ai: !!aiCur || aiQueue.length > 0,
    dragHover, pendingGreet, bubble: !!bubble.text, anim: ignoreAnim ? 'idle' : anim.name, animExt: ignoreAnim ? false : anim.ext,
  });
  const feetX = () => pos.x + FEET_X * K;
  function cancelClimb(now) {
    const walking = climb && climb.phase === 'walk' && anim.name === 'walk' && anim.ext;
    const crouching = climb && climb.phase === 'crouch' && anim.name === 'crouch';
    climb = null;
    jumpAt = now + L.jumpDelay('miss', Math.random);
    if (walking || crouching) act('idle');
  }
  function beginWalk(c, now) {
    climb = { ...c, phase: 'walk', onLedge: !!ledge, t0: now };
    if (Math.abs(climb.goalX - pos.x) <= 1.5) startCrouch();
    else { dir = Math.sign(climb.goalX - pos.x); act('walk', { ext: true, forceLoop: true }); }
  }
  function startCrouch() { climb.phase = 'crouch'; act('crouch', { ext: true }); }
  function tryHopDown(now) {
    const h = ledge && L.pickHopDown(ledge, feetX(), K, Math.random);
    if (!h) return false;
    beginWalk({ kind: 'down', goalX: clampWalk(h.standX - FEET_X * K), dx: h.dx }, now);
    return true;
  }
  function tryClimbUp(now) {
    const fx = feetX(), fy = pos.top + winH(), s = M.s;
    const J = L.JUMP;
    const a = scanArgs(fx, fy - J.upMaxArt * K, fy - J.upMinArt * K + 3, J.reachArt * K, 1);
    if (!a) { jumpAt = now + L.jumpDelay('miss', Math.random); return; }
    const tok = { gen: scanGen, onLedge: !!ledge };
    scanBusy = true; jumpAt = Infinity;               // 结果回来前不再触发
    invoke('scan_ledges', a).then(raw => {
      const t = performance.now();
      const ok = tok.gen === scanGen && !!ledge === tok.onLedge && !climb && L.jumpAllowed(jumpSnap(false)) && M && M.s === s;
      const pick = ok && ledgeOn ? L.pickClimbTarget(raw.map(l => L.ledgeToLogical(l, s)), feetX(), pos.top + winH(), M.wa.y + M.wa.h, K, Math.random, { winH: winH(), waY: M.wa.y }) : null;
      if (!pick) { jumpAt = t + L.jumpDelay('miss', Math.random); return; }
      beginWalk({ kind: 'up', goalX: clampWalk(pick.standX - FEET_X * K), tgt: pick }, t);
    }).catch(e => { scanFail(e); jumpAt = performance.now() + L.jumpDelay('miss', Math.random); })
      .finally(() => { scanBusy = false; });
  }
  function launchJump() {
    const c = climb;
    let plan;
    if (c.kind === 'up') {
      const dh = pos.top + winH() - c.tgt.ledge.y;       // 现在脚比台面低多少（台面可能被拖动过）
      plan = L.planArc(c.tgt.tx - feetX(), dh, L.JUMP.clearArt * K);
    } else plan = L.planArc(c.dx, 0, 3 * K);
    const now = performance.now();
    if (!plan) { cancelClimb(now); return; }
    climb = null;
    jumpAt = now + L.jumpDelay('after', Math.random);
    touch();
    leaveLedge(plan.vx, plan.vh, 'leap');
    if (c.kind === 'up') jumpTgt = { ...c.tgt.ledge };
  }
  function climbStep(now) {
    const c = climb;
    const okAnim = c.phase === 'walk' ? anim.name === 'walk' && anim.ext : anim.name === 'crouch';
    if (!okAnim || !!ledge !== c.onLedge || !L.jumpAllowed(jumpSnap(true)) || now - c.t0 > L.JUMP.walkMs) { cancelClimb(now); return; }
    if (c.phase === 'walk') {
      c.goalX = clampWalk(c.goalX);   // 台面/显示器范围会变：目标始终取当前能走到的
      const dx = c.goalX - pos.x;
      if (Math.abs(dx) <= 1.5) { pos.x = c.goalX; startCrouch(); } else dir = Math.sign(dx);
    } else if (anim.done) launchJump();
  }
  function climbTick(now) {
    if (climb) { climbStep(now); return; }
    if (!M || now < jumpAt || scanBusy || !L.jumpAllowed(jumpSnap(false))) return;
    const kind = jumpKind; jumpKind = null;
    if (kind !== 'up' && ledge && (kind === 'down' || Math.random() < L.JUMP.downChance) && tryHopDown(now)) return;
    if (kind === 'down') { jumpAt = now + L.jumpDelay('miss', Math.random); return; }
    tryClimbUp(now);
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
      climbTick(t);
      scanTick(t);
      aiTick(t);
      if (bubble.text && !bubble.sticky && t > bubble.until) clearBubble();
      draw();
      renderTag(t);
      place();
    }
  }

  // ---------- 启动 ----------
  async function init() {
    const cfg = await invoke('get_settings');
    ledgeOn = cfg.ledges !== false; climbOn = cfg.climb !== false; detailsOn = cfg.details !== false;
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
    pos.top = floorTop();
    lastPhys = { x: NaN, y: NaN };
    place();
    draw();
    await win.show();

    T.event.listen('pet-event', e => onPetEvent(e.payload));
    T.event.listen('settings-changed', async e => {
      if (e.payload.quiet) { aiQueue = []; busySt = {}; if (aiCur && mode === 'normal') { cancelAi(); act('idle'); } }
      if (e.payload.scale !== K) await applyScale(e.payload.scale);
      ledgeOn = e.payload.ledges !== false; climbOn = e.payload.climb !== false;
      detailsOn = e.payload.details !== false;
      if (!detailsOn) { aiQueue = aiQueue.map(x => ({ ...x, label: null })); if (aiCur) { aiCur.item.label = null; anim.label = null; tagReset(); } }   // 马上收掉已经在显示的（用户自己拖来砸的文件名不是 AI 的，留着）
      if (!ledgeOn) below = [];   // 站着的台面由 scanTick 在合适的时候让它掉下去
    });
    // 文件拖到哪了：拖到身上就转头看，离开身上就不看
    const dragAt = over => {
      lastOver = over;
      if (over && mode === 'normal' && !dragHover) { dragHover = true; endFollow(false); cancelAi(); touch(); act('look'); }
      else if (!over) dragHover = false;
    };
    // Windows（WebView2）：Tauri 的拖放事件收不到（原因见 src-tauri/src/webdrop.rs），
    // 改用网页自己的 HTML5 拖放；松手时把 File 对象交给 Rust，Rust 读出真实路径、记进白名单，
    // 再发 files-dropped 回来。不在身上松手、或正忙时不接（dropEffect none，系统显示禁止标记）。
    const wv = window.chrome && window.chrome.webview;
    if (wv && wv.postMessageWithAdditionalObjects) {
      const hasFiles = e => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
      const hover = e => {
        e.preventDefault();           // 一律拦下：否则拖进来的文件或链接会让 WebView 直接打开它
        const ok = hasFiles(e) && hitAt(e.clientX, e.clientY) && mode === 'normal';
        if (e.dataTransfer) e.dataTransfer.dropEffect = ok ? 'copy' : 'none';   // copy：免得资源管理器当成“移动”
        if (hasFiles(e)) dragAt(!!hitAt(e.clientX, e.clientY));
      };
      document.addEventListener('dragenter', hover);
      document.addEventListener('dragover', hover);
      // 只在真离开窗口时算离开：Chromium 在元素之间移动时 relatedTarget 也常是 null，按它判会反复触发转头
      document.addEventListener('dragleave', e => {
        if (e.clientX <= 0 || e.clientY <= 0 || e.clientX >= innerWidth || e.clientY >= innerHeight) dragAt(false);
      });
      document.addEventListener('drop', e => {
        e.preventDefault();
        const files = e.dataTransfer && e.dataTransfer.files;
        const over = hitAt(e.clientX, e.clientY);
        dragHover = false; lastOver = false;
        if (!over || mode !== 'normal' || !files || !files.length) return;
        wv.postMessageWithAdditionalObjects('clawd-drop', files);   // 正文与 webdrop.rs 的 MARK 一致
      });
      T.event.listen('files-dropped', e => onDrop(e.payload, true));
    }
    T.webview.getCurrentWebview().onDragDropEvent(e => {
      const p = e.payload;
      if (p.type === 'enter' || p.type === 'over') dragAt(hitAt(p.position.x / M.s, p.position.y / M.s));
      else if (p.type === 'leave') { dragHover = false; lastOver = false; }
      else if (p.type === 'drop') {
        // drop 事件若带落点就按落点判，否则用最近一次 over 的结果
        const over = p.position ? hitAt(p.position.x / M.s, p.position.y / M.s) : lastOver;
        lastOver = false;
        onDrop(p.paths, over);
      }
    });
    menuP = null;
    try { menuP = buildToyMenu(); menuP.catch(() => { menuP = null; }); } catch (e) { menuP = null; }  // 预建，第一次右键不卡
    setTimeout(() => { pendingGreet = performance.now(); }, 1500);   // 启动问候
    jumpAt = performance.now() + L.jumpDelay('first', Math.random);
    setInterval(pollCursor, 50);
    setInterval(syncMonitors, 5000);
    requestAnimationFrame(loop);
  }
  // 排查用：在 WebView2 远程调试里读内部状态（只读，不改任何东西）
  window.__petDebug = () => ({ cursor, ignoring, mode, lastPhys, pos, K, M, anim: anim && anim.name, ledge, below: below.length, climb: climb && { kind: climb.kind, phase: climb.phase }, jumpTgt, jumpIn: Math.round(jumpAt - performance.now()), hitCenter: hitAt(FEET_X * K, BUBBLE + (stage.h - 8) * K) });
  // 调试：马上试一次自己跳（kind: 'up' | 'down'，不给就和平时一样随机）。照样要满足 jumpAllowed，返回是否排上了
  window.__petDebug.jump = kind => { jumpKind = kind || null; jumpAt = 0; return L.jumpAllowed(jumpSnap(false)); };
  init().catch(err => { console.error(err); win.show().catch(() => {}); });
})();
