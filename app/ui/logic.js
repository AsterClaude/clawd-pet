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
    walk: 'idle', stretch: 'hop', typing: 'think', sleep: 'idle', carried: 'idle', fall: 'idle',
    land: 'hop', read: 'think', write: 'think', search: 'think', web: 'think',
    smash: 'sweep', summon: 'wave', oops: 'pout',
    dizzy: 'oops', startle: 'hop', giggle: 'pet',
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
  const HOLD = { walk: 60, sleep: 96, umbrella: 96, dance: 96 };
  const POOL = [
    'walk', 'walk', 'walk', 'walk', 'look', 'look', 'wave', 'hop', 'cookie', 'sneeze', 'water',
    'butterfly', 'umbrella', 'dance', 'sweep', 'think', 'star', 'stretch', 'typing', 'sleep',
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
    'butterfly', 'umbrella', 'sweep', 'stretch', 'sleep', 'look'];
  const TOOL_MOVE = {
    read: 'read', write: 'write', search: 'search', web: 'web', run: 'typing',
    delete: 'smash', agent: 'summon', other: 'think',
  };
  // 只有这几个动作会把 target 写成小标签
  const LABELED = ['read', 'write', 'smash'];
  const NOTIFY_MOVE = { idle: 'look', done: 'done', subagent_done: 'hop', session_start: 'wave' };
  const ASK_MAX_MS = 20000;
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
        const target = cut(ev.target, 60);
        return { kind: 'play', move, label: LABELED.includes(move) && target ? target : null, maxMs: LOOP_MAX_MS };
      }
      case 'fail': return { kind: 'play', move: 'oops', label: null, maxMs: LOOP_MAX_MS };
      case 'notify': {
        if (ev.type === 'permission') return { kind: 'play', move: 'ask', label: null, forceLoop: true, maxMs: ASK_MAX_MS };
        const move = NOTIFY_MOVE[ev.type];
        return move ? { kind: 'play', move, label: null, maxMs: LOOP_MAX_MS } : null; // session_end 不演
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

  const baseName = p => String(p).split(/[\\/]/).filter(Boolean).pop() || String(p);

  return {
    BUBBLE_H, FALLBACK, HOLD, POOL, AI_EMOTES, PHYS, DIZZY, EYE, SLEEP, FOLLOW, STRINGS,
    pickLang, t, landingKind, eyeOffset, shouldSleep, nearBody, followDir, isDoubleClick, ASK_MAX_MS, LOOP_MAX_MS,
    resolveMove, idleWait, pickNext, mapEvent, enqueue, toWindow, hitTest, pickMonitor,
    stepPhysics, releaseVelocity, bubbleLayout, baseName, cut,
  };
});
