// 桌宠的纯逻辑：不碰 DOM、不碰 Tauri，浏览器里挂到 window.ClawdLogic，node 里可直接 require 测试。
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ClawdLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // 顶部留给气泡的高度（逻辑像素）
  const BUBBLE_H = 48;

  // ---- 界面文案（中英双语）----
  // 语言只看系统语言：zh 开头用中文，其他一律英文。中文是原来的文案，英文面向公开发布。
  // 给用户看的字符串都放这里；两边的键必须完全一致（test-logic.js 会检查）。{name} 这类占位由 t() 替换。
  const STRINGS = {
    en: {
      wake: 'Eek!',
      giggle: 'Hehe, tickles!',
      follow: 'Wait for me~',
      smashFile: 'Smash {name}? Tap me to cancel',
      smashDir: 'Smash folder {name}? Tap me to cancel',
      tooMany: 'Up to {max} at a time, please!',
      smashRest: 'Never mind the rest~',
      smashCancel: 'Okay, no smashing~',
      deleteFailed: 'Delete failed',
      dizzy: '@_@',
      menuCookie: 'Feed a cookie',
      menuJuggle: 'Juggle',
      menuBubbles: 'Blow bubbles',
      menuDance: 'Dance',
      menuFollow: 'Follow me',
      menuSleep: 'Nap time',
      full: "Can't eat more~",
      pounceA: 'Got it!',
      pounceB: 'Hah!',
      greetMorning: 'Good morning!',
      greetAfternoon: 'Good afternoon~',
      greetEvening: 'Good evening~',
      greetLate: 'Still up?',
    },
    zh: {
      wake: '！',
      giggle: '嘿嘿好痒',
      follow: '等等我~',
      smashFile: '砸掉 {name}？点我取消',
      smashDir: '砸掉文件夹 {name}？点我取消',
      tooMany: '一次最多 {max} 个哦',
      smashRest: '后面的不砸了',
      smashCancel: '好吧不砸了',
      deleteFailed: '删除失败',
      dizzy: '@_@',
      menuCookie: '喂饼干',
      menuJuggle: '顶球',
      menuBubbles: '吹泡泡',
      menuDance: '跳支舞',
      menuFollow: '跟我走',
      menuSleep: '哄睡',
      full: '吃不下啦~',
      pounceA: '抓到啦！',
      pounceB: '嘿！',
      greetMorning: '早上好！',
      greetAfternoon: '下午好~',
      greetEvening: '晚上好~',
      greetLate: '这么晚还不睡？',
    },
  };
  // navigator.language 以 zh 开头（zh-CN、zh-TW…）就用中文，其他都用英文
  const pickLang = locale => (/^zh/i.test(String(locale || '')) ? 'zh' : 'en');
  // 找不到的键先退回英文，英文也没有就原样返回键名（test-logic.js 会拦住这种情况）
  function t(key, params, lang = 'en') {
    const s = (STRINGS[lang] && STRINGS[lang][key]) ?? STRINGS.en[key] ?? key;
    return s.replace(/\{(\w+)\}/g, (m, k) => (params && params[k] !== undefined ? String(params[k]) : m));
  }

  // 动作还没画时的替身。画好后 art.js 里有了同名动作，这张表自动不再生效。
  const FALLBACK = {
    walk: 'idle', stretch: 'hop', typing: 'think', laptop: 'typing', sleep: 'idle', carried: 'idle', fall: 'idle',
    land: 'hop', read: 'think', write: 'think', search: 'think', web: 'think',
    smash: 'sweep', summon: 'wave', oops: 'pout',
    dizzy: 'oops', startle: 'hop', giggle: 'pet',
    crouch: 'idle', leap: 'hop', pounce: 'hop', shaken: 'carried', full: 'pet', yawn: 'stretch', bubbles: 'dance', juggle: 'dance',
  };

  // 沿兜底链找第一个存在的动作；链里都没有就用 idle。depth 防止表里写出环
  function resolveMove(moves, name) {
    let n = name;
    for (let d = 0; d < 6 && n; d++) {
      if (moves[n]) return n;
      n = FALLBACK[n];
    }
    return 'idle';
  }

  // 这些动作演够帧数才收（循环动作）；idle 另算随机长短，其余演完一遍就回去
  const HOLD = { walk: 60, sleep: 96, umbrella: 96, dance: 96, bubbles: 72, juggle: 72 };
  const POOL = [
    'walk', 'walk', 'walk', 'walk', 'look', 'look', 'wave', 'hop', 'cookie', 'sneeze', 'water',
    'butterfly', 'umbrella', 'dance', 'sweep', 'think', 'star', 'stretch', 'typing', 'sleep',
    'bubbles', 'juggle', 'yawn',
  ];
  const idleWait = rand => 24 + Math.floor(rand() * 48);
  // 只从 moves 里实际存在的动作里挑（不走兜底，免得没画的动作变成一堆 idle/hop）；不连续重复
  function pickNext(last, rand, moves) {
    const pool = moves ? POOL.filter(n => moves[n]) : POOL;
    const cand = pool.filter(n => n !== last);
    if (!cand.length) return pool[0] || 'idle';
    return cand[Math.floor(rand() * cand.length)];
  }

  // ---- 外部事件 → 动作 ----
  // AI 可点播的动作（和 docs/PROTOCOL.md 保持一致）
  const AI_EMOTES = ['wave', 'hop', 'dance', 'think', 'done', 'pout', 'star', 'cookie', 'sneeze',
    'butterfly', 'umbrella', 'sweep', 'stretch', 'sleep', 'look',
    'juggle', 'bubbles'];
  const TOOL_MOVE = {
    read: 'read', write: 'write', search: 'search', web: 'web', run: 'typing',
    delete: 'smash', agent: 'summon', other: 'think',
  };
  // 这几个动作会把 target 写成小标签（think 对应 other：MCP/未知工具的短名）。值是最多显示的字数；
  // 命令、搜索词这类长内容短一些，免得盖住道具。超出的部分页面上还有 CSS 省略号兜底
  const LABELED = { read: 60, write: 60, smash: 60, typing: 24, search: 28, web: 28, summon: 28, think: 24 };
  const NOTIFY_MOVE = { idle: 'look', done: 'done', subagent_done: 'hop', session_start: 'wave' };
  const ASK_MAX_MS = 20000;
  // ---- 回合进行中（busy）----
  // 模型在想、在流式写很长的工具参数时没有任何 hook 事件，光靠工具事件桌宠会在 LOOP_MAX_MS 后发呆。
  // 所以按 session 记“正在忙”：UserPromptSubmit（notify busy）开始，Stop/idle/SessionEnd 结束。
  // 不清除：permission（回合还在，批准后继续）、subagent_done（子代理结束时主回合还没完）。
  // 中途 Esc 打断不会触发 Stop，所以 BUSY_TTL_MS 内没有任何该 session 的事件就当它结束了。
  const BUSY_TTL_MS = 180000;
  const BUSY_END = ['done', 'idle', 'session_end'];
  // st: {session: 最近一次事件的时间戳}。返回新对象，不改原值；顺手清掉过期的
  function busyStep(st, ev, now) {
    const next = {};
    for (const k of Object.keys(st || {})) if (now - st[k] < BUSY_TTL_MS) next[k] = st[k];
    if (!ev || typeof ev !== 'object') return next;
    const sid = typeof ev.session === 'string' ? ev.session : '';
    // tool/fail 只刷新已经在忙的：Stop 之后还会有迟到的事件（后台任务、子代理、Esc 后的 PostToolUseFailure），
    // 不能因此又忙 3 分钟。代价：桌宠在回合中途才启动，要等下一次提交 prompt 才会掏电脑
    if (ev.kind === 'tool' || ev.kind === 'fail') { if (sid in next) next[sid] = now; }
    else if (ev.kind === 'notify') {
      if (ev.type === 'busy') next[sid] = now;
      else if (BUSY_END.includes(ev.type)) delete next[sid];
      else if ((ev.type === 'permission' || ev.type === 'subagent_done') && sid in next) next[sid] = now;
    }
    return next;
  }
  // 能不能开始演 laptop：只在站着发呆（idle、非外部接管），或外部控制的动作已经演完时。
  // 别的情况（用户刚点了它摸了它、扑光标、落地、问候……）让它们先演完，演完会自己回到 idle
  const busyMayStart = a => !!a && ((a.name === 'idle' && !a.ext) || (!!a.ext && !!a.done));
  const isBusy = (st, now) => Object.keys(st || {}).some(k => now - st[k] < BUSY_TTL_MS);
  const LOOP_MAX_MS = 8000;

  const cut = (v, n) => (typeof v === 'string' ? Array.from(v.replace(/[\u0000-\u001f]/g, ' ').trim()).slice(0, n).join('') : '');

  // 返回 {kind:'say', text} | {kind:'play', move, label, forceLoop, maxMs} | null（不理）
  // 注意：delete → smash 只是演戏。AI 来源的 smash 不会走任何删除命令，也不会出现“点我取消”，
  // 真删文件只发生在用户亲手把文件拖到桌宠身上（pet.js 的 startSmash）。
  function mapEvent(ev) {
    if (!ev || typeof ev !== 'object') return null;
    switch (ev.kind) {
      case 'tool': {
        const move = TOOL_MOVE[ev.action] || 'think';
        const target = cut(ev.target, LABELED[move] || 60);
        return { kind: 'play', move, label: LABELED[move] && target ? target : null, maxMs: LOOP_MAX_MS };
      }
      case 'fail': return { kind: 'play', move: 'oops', label: null, maxMs: LOOP_MAX_MS };
      case 'notify': {
        if (ev.type === 'permission') return { kind: 'play', move: 'ask', label: null, forceLoop: true, maxMs: ASK_MAX_MS };
        const move = NOTIFY_MOVE[ev.type];
        return move ? { kind: 'play', move, label: null, maxMs: LOOP_MAX_MS } : null; // session_end、busy 不直接演（busy 由 busyStep 记账，pet.js 在空档播 laptop）
      }
      case 'say': {
        const text = cut(ev.text, 80);
        return text ? { kind: 'say', text } : null;
      }
      case 'emote':
        return AI_EMOTES.includes(ev.move) ? { kind: 'play', move: ev.move, label: null, maxMs: LOOP_MAX_MS } : null;
      default: return null;
    }
  }

  // 队列最多 max 个；同 move 合并（保留位置、用新的 label），超出丢最旧的
  function enqueue(queue, item, max = 3) {
    const q = queue.slice();
    const i = q.findIndex(x => x.move === item.move);
    if (i >= 0) q[i] = item;
    else q.push(item);
    while (q.length > max) q.shift();
    return q;
  }

  // ---- 几何 ----
  // 把动作坐标的点换到窗口坐标（逻辑像素）。mirror 时以舞台中线为轴镜像
  function toWindow(x, y, o) {
    const sx = o.ox + x;
    return { x: (o.mirror ? o.stageW - sx : sx) * o.K, y: BUBBLE_H + (o.oy + y) * o.K };
  }

  // 光标（窗口逻辑坐标）是否落在当前帧的某个方块上，每个方块外扩 pad 个美术像素
  function hitTest(blocks, wx, wy, o) {
    const ax = wx / o.K, ay = (wy - BUBBLE_H) / o.K;
    if (wy < BUBBLE_H) return false;
    const pad = o.pad == null ? 1 : o.pad;
    for (const [bx, by, bw, bh] of blocks) {
      const sx = o.ox + bx;
      const left = o.mirror ? o.stageW - sx - bw : sx;
      const top = o.oy + by;
      if (ax >= left - pad && ax < left + bw + pad && ay >= top - pad && ay < top + bh + pad) return true;
    }
    return false;
  }

  // 从全部显示器的 work area（物理像素）里挑包含该点的；都不含就挑最近的
  function pickMonitor(areas, px, py) {
    let best = -1, bestD = Infinity;
    areas.forEach((a, i) => {
      const dx = px < a.x ? a.x - px : px > a.x + a.w ? px - (a.x + a.w) : 0;
      const dy = py < a.y ? a.y - py : py > a.y + a.h ? py - (a.y + a.h) : 0;
      const d = dx * dx + dy * dy;
      if (d < bestD) { bestD = d; best = i; }
    });
    return best;
  }

  // ---- 物理（逻辑像素 / 秒；h 是离地高度，向上为正）----
  const PHYS = { gravity: 2200, dragX: 0.35, dragY: 0.1, floatDragX: 1.6, term: 240, bounce: 0.6, fallSpeed: 380 };

  // 按真实时间 dt 推进。内部切成 ≤1/240s 的小步，每步都检查落地，所以 dt 再大也穿不了地
  function stepPhysics(s, dt, env) {
    let { x, h, vx, vh } = s;
    const P = PHYS;
    const n = Math.max(1, Math.min(240, Math.ceil(dt * 240)));
    const d = Math.min(dt, 1) / n;
    let landed = false, bounced = false, hitVx = 0, impactVh = 0;
    for (let i = 0; i < n; i++) {
      vh -= P.gravity * d;
      if (s.floaty && vh < -P.term) vh += (-P.term - vh) * Math.min(1, 10 * d); // 竹蜻蜓：飘着下来
      vx *= Math.exp(-(s.floaty ? P.floatDragX : P.dragX) * d);
      vh *= Math.exp(-P.dragY * d);
      x += vx * d;
      if (x < env.minX) { hitVx = Math.max(hitVx, Math.abs(vx)); x = env.minX; vx = Math.abs(vx) * P.bounce; bounced = true; }
      else if (x > env.maxX) { hitVx = Math.max(hitVx, Math.abs(vx)); x = env.maxX; vx = -Math.abs(vx) * P.bounce; bounced = true; }
      h += vh * d;
      if (h > env.maxH) { h = env.maxH; vh = -Math.abs(vh) * 0.5; }
      if (h <= 0) { h = 0; landed = true; impactVh = Math.max(0, -vh); break; }
    }
    return { x, h, vx: landed ? 0 : vx, vh: landed ? 0 : vh, landed, bounced, hitVx, impactVh, floaty: s.floaty || (!landed && vh < -P.fallSpeed) };
  }

  // 甩太猛会晕：落地瞬间的竖直速度（竹蜻蜓会把下落压到约 240，所以只有低处猛砸/刚甩下去就落地才会超）
  // 或本次飞行撞侧边的最大水平速度，任一超过阈值。
  const DIZZY = { vy: 450, vx: 1400 };
  const landingKind = (impactVh, wallVx, T = DIZZY) => (impactVh > T.vy || wallVx > T.vx ? 'dizzy' : 'land');

  // 眼睛跟光标：dx、dy 是光标相对身体中心（逻辑像素）。超出 range 回正；中心 dead 内该轴不动。返回 -1/0/1
  const EYE = { range: 220, dead: 10 };
  function eyeOffset(dx, dy, range = EYE.range, dead = EYE.dead) {
    if (!isFinite(dx) || !isFinite(dy) || Math.hypot(dx, dy) > range) return { ex: 0, ey: 0 };
    return { ex: Math.abs(dx) < dead ? 0 : Math.sign(dx), ey: Math.abs(dy) < dead ? 0 : Math.sign(dy) };
  }

  // 睡觉：无用户交互满 idleMs 入睡；光标进到身体外 wakePad 像素内醒来（bodyHalf 是身体半宽，美术像素）
  const SLEEP = { idleMs: 180000, wakePad: 40, bodyHalf: 8 };
  const shouldSleep = (now, lastActive, T = SLEEP) => now - lastActive >= T.idleMs;
  const nearBody = (dx, dy, K, T = SLEEP) => Math.hypot(dx, dy) <= T.wakePad + T.bodyHalf * K;

  // ---- 喂饼干：窗口内吃满 limit 块就撑着，之后 fullMs 内一律撑着 ----
  // state: {eats: 吃的时间戳, fullUntil}。含闲着时自己吃的那几块（recordEat）
  const FEED = { windowMs: 120000, limit: 4, fullMs: 120000 };
  const feedInit = () => ({ eats: [], fullUntil: 0 });
  const isFull = (st, now) => now < st.fullUntil;
  function recordEat(st, now, T = FEED) {
    return { eats: st.eats.filter(x => now - x < T.windowMs).concat(now), fullUntil: st.fullUntil };
  }
  // 返回 {kind: 'cookie'|'full', state}。撑着期间不再记数；第 limit 块（含自己吃的）变成 full 并开始撑着
  function feedCookie(st, now, T = FEED) {
    if (isFull(st, now)) return { kind: 'full', state: st };
    const next = recordEat(st, now, T);
    if (next.eats.length >= T.limit) return { kind: 'full', state: { eats: [], fullUntil: now + T.fullMs } };
    return { kind: 'cookie', state: next };
  }

  // ---- 扑光标：光标在头顶上方一块区域里停住不动 ----
  // 区域（窗口逻辑坐标）：水平在脚底中心 ±halfW 美术像素，竖直从头顶（舞台 y = oy + headY）往上 up 美术像素
  const POUNCE = { dwellMs: 1200, still: 3, halfW: 20, up: 30, headY: 21, cooldownMs: 30000, staleMs: 200 };
  function inPounceZone(cx, cy, o, T = POUNCE) {
    const headY = BUBBLE_H + (o.oy + T.headY) * o.K;
    return Math.abs(cx - o.feetX * o.K) <= T.halfW * o.K && cy <= headY && cy >= headY - T.up * o.K;
  }
  // samples: [{t,x,y}]（光标窗口坐标，按时间升序）。要求最近 dwellMs 内都有采样覆盖、都在区域里、
  // 横纵位移范围都 ≤ still。readyAt 是冷却结束时间。
  function shouldPounce(samples, now, o, readyAt = 0, T = POUNCE) {
    if (now < readyAt || !samples.length) return false;
    const last = samples[samples.length - 1];
    if (now - last.t > T.staleMs) return false;
    const from = now - T.dwellMs;
    if (samples[0].t > from) return false;           // 采样还没覆盖满一个驻留时长
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const p of samples) {
      if (p.t < from - 100) continue;                 // 多留一点余量，别只看恰好在边界上的点
      if (!inPounceZone(p.x, p.y, o, T)) return false;
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    return maxX - minX <= T.still && maxY - minY <= T.still;
  }

  // ---- 拎着摇会晕：水平方向反向 turns 次，都在 windowMs 内；每次反向前的位移要 ≥ minMove（滤手抖）----
  const SHAKE = { turns: 5, windowMs: 1200, minMove: 8 };
  const shakeInit = x => ({ dir: 0, from: x, ref: x, turns: [], shaken: false });
  // 喂一个横坐标样本，返回新状态。反向 = 与当前方向相反的位移从极值点起 ≥ minMove；
  // 方向本身也要先走满 minMove 才算建立，所以每次反向前的这一段位移必然 ≥ minMove
  function shakeStep(st, x, t, T = SHAKE) {
    let { dir, from, ref, turns, shaken } = st;
    if (dir === 0) {
      if (Math.abs(x - from) >= T.minMove) { dir = Math.sign(x - from); ref = x; }
    } else if ((x - ref) * dir > 0) {
      ref = x;
    } else if (Math.abs(x - ref) >= T.minMove) {
      turns = turns.filter(u => t - u <= T.windowMs).concat(t);
      from = ref; dir = -dir; ref = x;
      if (turns.length >= T.turns) shaken = true;
    }
    return { dir, from, ref, turns, shaken };
  }

  // ---- 问候 ----
  // 5–11 早上，11–17 下午，17–23 晚上，其余深夜（深夜那句配 yawn，其余 wave）
  function greeting(hour) {
    const h = ((Math.floor(hour) % 24) + 24) % 24;
    if (h >= 5 && h < 11) return { key: 'greetMorning', move: 'wave' };
    if (h >= 11 && h < 17) return { key: 'greetAfternoon', move: 'wave' };
    if (h >= 17 && h < 23) return { key: 'greetEvening', move: 'wave' };
    return { key: 'greetLate', move: 'yawn' };
  }
  // 本地自然日 YYYY-MM-DD；上次问候的日期和今天不同（含从没问候过）才再问候
  const dayKey = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  const needGreet = (lastDay, now) => lastDay !== dayKey(now);

  // 跟随：dx 是目标 x 减身体 x。走着时进 stop 内停；停着时出 resume 外才重新追（防抖）。返回 -1/0/1
  const FOLLOW = { doubleMs: 350, durMs: 10000, stop: 20, resume: 28, speed: 1.5 };
  function followDir(dx, moving, T = FOLLOW) {
    const lim = moving ? T.stop : T.resume;
    return Math.abs(dx) < lim || !isFinite(dx) ? 0 : Math.sign(dx);
  }
  // 第二次点击距第一次在 doubleMs 内 → 跟随（clicks 是已按 900ms 过滤的时间戳，含本次）
  const isDoubleClick = (clicks, T = FOLLOW) => clicks.length >= 2 && clicks[clicks.length - 1] - clicks[clicks.length - 2] <= T.doubleMs;

  // 取最近 windowMs 内的轨迹算松手速度（屏幕坐标，y 向下），样本不足返回 0
  function releaseVelocity(samples, now, windowMs = 100, cap = 3000) {
    const recent = samples.filter(p => now - p.t <= windowMs);
    if (recent.length < 2) return { vx: 0, vy: 0 };
    const a = recent[0], b = recent[recent.length - 1];
    const dt = (b.t - a.t) / 1000;
    if (dt < 0.016) return { vx: 0, vy: 0 };
    const clamp = v => Math.max(-cap, Math.min(cap, v));
    return { vx: clamp((b.x - a.x) / dt), vy: clamp((b.y - a.y) / dt) };
  }

  // 气泡：以脚的 x 为中心，但不出窗口；tail 是小尖角相对气泡左边的位置
  function bubbleLayout(feetX, bubbleW, winW) {
    const left = Math.max(0, Math.min(winW - bubbleW, feetX - bubbleW / 2));
    const tail = Math.max(8, Math.min(bubbleW - 8, feetX - left));
    return { left, tail };
  }

  // ---- 台面：屏幕上够长的横向反差边（窗口上沿、网页横线……），Clawd 可以站上去 ----
  // *Art 的单位是美术像素（×K 得逻辑像素）；ride 是逻辑像素；Ms 是毫秒。
  // minArt 最短台面；ctxArt 往上多读的上下文（只用来判断块的上下沿和上方留空，落下扫描和站着扫描传同一个值才不会各说各话）；clearArt 上下紧挨着的边（这么多美术像素以内）算同一个块，只站最上面那条；maskArt 脚中心左右各这么宽算 Clawd 自己的身子（扫描时当“看不见”）；
  // sideArt 空中扫描带的半宽；ride 站着时台面上下跳动超过这个就不认是同一条；
  // missMax 站着连续扫不到几次才掉；endArt 脚中心离台面端点至少多远；stepOff 走到台面尽头时踩空的概率
  const LEDGE = { minArt: 32, clearArt: 4, ctxArt: 60, maskArt: 10, sideArt: 90, ride: 40, standMs: 300, sleepMs: 1000, fallMs: 150, missMax: 2, endArt: 3, stepOff: 0.35 };

  // 扫描结果是物理像素，换成逻辑像素（除以缩放 s）
  const ledgeToLogical = (l, s) => ({ y: l.y / s, x0: l.x0 / s, x1: l.x1 / s, open0: !!l.open0, open1: !!l.open1, bottom: !!l.bottom });

  // 脚下（含脚刚好踩着的那条）第一条能接住的台面。bottom（块的下沿）不能落脚；站着时的 ledgeTrack 不看这个标记，
  // 免得落下扫描和站着扫描对朝向意见不一时来回掉。单向平台：只看脚底 fy 以下，往上飞时穿过去不受影响；
  // 贴着地面（groundY - 2 之内）的不要，那是底边本身。tol 容许脚比台面深一点点（物理取整）
  function ledgeBelow(list, fx, fy, groundY, tol = 1) {
    let best = null;
    for (const l of list || []) {
      if (l.bottom || l.y < fy - tol || l.y >= groundY - 2 || fx < l.x0 || fx > l.x1) continue;
      if (!best || l.y < best.y) best = l;
    }
    return best;
  }

  // 站着时确认台面还在：在 cur 上下 ride 内、且脚的 x 落在范围里的段，取 y 最近的。
  // Clawd 自己的腿被 mask 遮住，open 的那一头可能藏在脚下，所以和之前知道的范围取并集。
  function ledgeTrack(list, cur, fx, ride) {
    let best = null;
    for (const l of list || []) {
      if (Math.abs(l.y - cur.y) > ride) continue;
      const m = { ...l };
      if (l.open0) m.x0 = Math.min(l.x0, cur.x0);
      if (l.open1) m.x1 = Math.max(l.x1, cur.x1);
      if (fx < m.x0 || fx > m.x1) continue;
      if (!best || Math.abs(m.y - cur.y) < Math.abs(best.y - cur.y)) best = m;
    }
    return best;
  }

  // 站在台面上时窗口 pos.x 的可走范围：脚中心离两端至少 endPx。台面比 2*endPx 还短就收成中点
  // open 的那一头（台面延伸到扫描带或看不见的区域之外）不是真端点：不限制，也就不会在那里转身或踩空，
  // 往前走的时候下一次扫描会把范围撑开
  function ledgeWalkRange(ledge, feetOff, endPx) {
    const lo = ledge.open0 ? -Infinity : ledge.x0 + endPx, hi = ledge.open1 ? Infinity : ledge.x1 - endPx;
    if (lo > hi) { const c = (ledge.x0 + ledge.x1) / 2 - feetOff; return { min: c, max: c }; }
    return { min: lo - feetOff, max: hi - feetOff };
  }

  // ---- 自己跳：往上跳到台面、从台面上跳下来 ----
  // *Art 是美术像素（×K 得逻辑像素）。upMin/upMax：能跳的高度范围（脚底到台面）；reachArt：扫描和落点的水平范围；
  // hopArt：起跳点离落点最远的水平距离（更远就先走过去）；clearArt：弧顶比台面高多少（落地速度也由它定）；
  // marginArt：落点离台面端点的余量（物理有拖拽，留着不至于跳偏）；outArt：跳下时落点比台面端点再往外多少；
  // edgeArt：跳下时最远愿意走多远去够台面的端点；walkMs：走到起跳点的超时
  // 间隔（毫秒）：成功跳过一次后下一次尝试的随机范围 / 没找到能去的地方后再试 / 启动后第一次
  const JUMP = {
    upMinArt: 10, upMaxArt: 64, reachArt: 70, hopArt: 22, clearArt: 10, marginArt: 6, outArt: 6, edgeArt: 100, walkMs: 25000,
    afterMs: [30000, 100000], missMs: [15000, 30000], firstMs: [15000, 40000], downChance: 0.45,
  };
  const jumpDelay = (kind, rand, T = JUMP) => { const r = T[kind + 'Ms']; return r[0] + rand() * (r[1] - r[0]); };

  // 能不能自己起跳：只在没人动它、没有别的事在演的时候。s 是 pet.js 当前状态的快照
  function jumpAllowed(s) {
    return !!s.ledgeOn && !!s.climbOn && !s.bubble && !s.hidden && s.mode === 'normal' && !s.press && !s.sleeping && !s.yawning && !s.follow
      && !s.ai && !s.dragHover && !s.pendingGreet && (s.anim === 'idle' || s.anim === 'walk') && !s.animExt;
  }

  // 模拟一段弹道（和空中物理同一套 stepPhysics，含拖拽）：从 h=H0 出发，返回弧顶高度和下降时穿过 H0+dh 的水平位移
  function simArc(vx, vh, dh, P = PHYS) {
    const H0 = 5000, d = 1 / 240;
    let s = { x: 0, h: H0, vx, vh, floaty: false }, apex = 0;
    const env = { minX: -1e9, maxX: 1e9, maxH: 1e9 };
    for (let i = 0; i < 960; i++) {
      const prev = s.h;
      s = stepPhysics(s, d, env);
      apex = Math.max(apex, s.h - H0);
      if (s.vh < 0 && prev > H0 + dh && s.h <= H0 + dh) return { apex, x: s.x, t: (i + 1) * d };
    }
    return { apex, x: NaN, t: NaN };
  }
  // 起跳初速：水平 dx（正右）、竖直 dh（落点比脚高多少，向上为正，可为负/0），弧顶超出落点 clear。
  // 先按无拖拽公式给初值，再用模拟校正（拖拽会让弧顶矮一点、水平走短一点）。失败返回 null
  function planArc(dx, dh, clear, P = PHYS) {
    let vh = Math.sqrt(2 * P.gravity * (Math.max(dh, 0) + clear));
    let vx = dx / ((vh + Math.sqrt(Math.max(0, vh * vh - 2 * P.gravity * dh))) / P.gravity);
    for (let i = 0; i < 12; i++) {
      const r = simArc(vx, vh, dh, P);
      if (r.apex < Math.max(dh, 0) + clear * 0.9) { vh *= 1.03; continue; }
      if (!isFinite(r.x)) return null;
      if (Math.abs(r.x - dx) < 1) return { vx, vh, t: r.t };
      vx = Math.abs(r.x) < 1e-6 ? vx * 2 : vx * dx / r.x;
    }
    const r = simArc(vx, vh, dh, P);
    return isFinite(r.x) && Math.abs(r.x - dx) < 6 ? { vx, vh, t: r.t } : null;
  }

  // 从扫描结果里挑一个能跳上去的台面。list 是逻辑像素台面；fx、fy 是脚的位置；groundY 是底边。
  // 返回 {ledge, tx(落点脚 x), standX(起跳脚 x), dh} 或 null。bottom（块的下沿）、底边本身、太低/太高/够不着的都不要
  // lim = {winH, waY}：弧顶（台面 - 窗口高 - clear）不能超出工作区上沿，airFrame 会在那里把它顶回去
function pickClimbTarget(list, fx, fy, groundY, K, rand, lim, T = JUMP, endArt = LEDGE.endArt) {
    const out = [];
    for (const l of list || []) {
      const dh = fy - l.y;
      if (lim && l.y - lim.winH - T.clearArt * K < lim.waY) continue;
      if (l.bottom || l.y >= groundY - 2 || dh < T.upMinArt * K || dh > T.upMaxArt * K) continue;
      const pad = (endArt + T.marginArt) * K;
      const a = Math.max(l.x0 + pad, fx - T.reachArt * K), b = Math.min(l.x1 - pad, fx + T.reachArt * K);
      if (a > b) continue;
      const tx = a + (b - a) * rand();
      const hop = T.hopArt * K, need = tx - fx;
      const standX = Math.abs(need) <= hop ? fx : tx - Math.sign(need) * hop * 0.6;
      out.push({ ledge: l, tx, standX, dh });
    }
    return out.length ? out[Math.floor(rand() * out.length)] : null;
  }

  // 站在台面上想跳下去：挑一个真实的端点（open 的一头不算），够得着（edgeArt 以内）才行。
  // 返回 {outDir(往外的方向 ±1), standX(走到这儿起跳，就是 ledgeWalkRange 的边), dx(落点相对起跳点的水平距离)} 或 null
  function pickHopDown(ledge, fx, K, rand, T = JUMP, endArt = LEDGE.endArt) {
    const c = [];
    if (!ledge.open0) c.push({ outDir: -1, edge: ledge.x0 });
    if (!ledge.open1) c.push({ outDir: 1, edge: ledge.x1 });
    const ok = c.map(e => ({ ...e, standX: e.edge - e.outDir * endArt * K }))
      .filter(e => Math.abs(e.standX - fx) <= T.edgeArt * K);
    if (!ok.length) return null;
    const e = ok[Math.floor(rand() * ok.length)];
    return { outDir: e.outDir, standX: e.standX, dx: e.outDir * (endArt + T.outArt) * K };
  }

  const baseName = p => String(p).split(/[\\/]/).filter(Boolean).pop() || String(p);

  return {
    BUBBLE_H, FALLBACK, HOLD, POOL, LABELED, AI_EMOTES, PHYS, DIZZY, EYE, SLEEP, FOLLOW, STRINGS, FEED, POUNCE, SHAKE,
    feedInit, isFull, recordEat, feedCookie, inPounceZone, shouldPounce, shakeInit, shakeStep, greeting, dayKey, needGreet,
    pickLang, t, landingKind, eyeOffset, shouldSleep, nearBody, followDir, isDoubleClick, ASK_MAX_MS, LOOP_MAX_MS,
    resolveMove, idleWait, pickNext, mapEvent, enqueue, BUSY_TTL_MS, busyStep, isBusy, busyMayStart, toWindow, hitTest, pickMonitor,
    stepPhysics, releaseVelocity, bubbleLayout, baseName, cut,
    LEDGE, ledgeToLogical, ledgeBelow, ledgeTrack, ledgeWalkRange,
    JUMP, jumpDelay, jumpAllowed, simArc, planArc, pickClimbTarget, pickHopDown,
  };
});
