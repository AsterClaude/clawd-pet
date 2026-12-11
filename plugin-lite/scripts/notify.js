#!/usr/bin/env node
'use strict';
// Claude Code hook 入口：从 stdin 读 hook 输入，归一化成桌宠事件，POST 给桌宠。
//
// 硬规矩：任何情况都 exit 0，stdout / stderr 一个字都不写。
// 原因：PreToolUse 的 stdout 会被 Claude Code 解析，乱写会干扰工具调用；
// 桌宠没开、插件出错，都不能影响用户的正常工作。

const { send } = require('../lib/endpoint');

// 等 stdin 的上限。Claude Code 写完 JSON 就会关闭 stdin，正常几毫秒结束；
// 这个兜底防止在终端里直接运行时一直挂着。hook 总超时是 2 秒，
// 这里 1 秒 + send 最多 500 ms，仍在 2 秒内。
const STDIN_TIMEOUT_MS = 1000;

// 工具名 → action，对应 docs/PROTOCOL.md「action 归一化表」。
// 用 Map 而不是普通对象：工具名如果叫 constructor 之类，普通对象会误中 Object.prototype。
const TOOL_ACTIONS = new Map([
  ['Read', 'read'], ['NotebookRead', 'read'],
  ['Edit', 'write'], ['Write', 'write'], ['MultiEdit', 'write'], ['NotebookEdit', 'write'],
  ['Grep', 'search'], ['Glob', 'search'], ['ToolSearch', 'search'],
  ['WebFetch', 'web'], ['WebSearch', 'web'],
  ['Bash', 'run'], ['PowerShell', 'run'],
  ['Agent', 'agent'], ['Task', 'agent'],
]);

// notify 的 type。argv[2] 只能是这些值，别的不发。
const NOTIFY_TYPES = new Set(['permission', 'idle', 'done', 'subagent_done', 'session_start', 'session_end', 'busy']);
const NOTIFICATION_KIND = { permission_prompt: 'permission', idle_prompt: 'idle' };
const HOOK_NOTIFY_TYPE = {
  Stop: 'done',
  SubagentStop: 'subagent_done',
  SessionStart: 'session_start',
  SessionEnd: 'session_end',
  UserPromptSubmit: 'busy',
};

const DELETE_COMMANDS = new Set(['rm', 'del', 'erase', 'rmdir', 'rd', 'remove-item', 'ri', 'unlink']);
// 命令分段：&&、||、;、|、换行。单个 & 不切（它常出现在 2>&1 里）。
const SEGMENT_SPLIT = /&&|\|\||;|\||\r\n|\r|\n/;
// Windows 开关：/q、/s 这种 1–2 个字母。/tmp/x 这种 Unix 绝对路径不算开关。
const WIN_SWITCH = /^\/[A-Za-z]{1,2}(:.*)?$/;

const str = (v) => (typeof v === 'string' ? v : '');
// 按码点截断，避免把一个 emoji 或汉字的代理对从中间切开。
const clip = (s, n = 60) => Array.from(s).slice(0, n).join('');
// run 的命令最多留这么多字（桌宠一行放不下会分段打字）
const RUN_MAX = 80;
const oneLine = (s) => str(s).replace(/[\r\n]+/g, ' ').trim();

// 同时认 / 和 \ 作为分隔符，Windows 路径在 Unix 上也能取到文件名。
function baseName(p) {
  const parts = str(p).split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

function hostOf(url) {
  try {
    return new URL(str(url)).hostname;
  } catch {
    return '';
  }
}

// 把命令切成词：支持 "..." 和 '...' 包住的空格，去掉引号。不处理反斜杠转义，
// 因为 Windows 路径里的 \ 是路径分隔符，不是转义。
function tokenize(segment) {
  const words = [];
  let cur = '';
  let inWord = false;
  let quote = null;
  for (const ch of segment) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      inWord = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (inWord) {
        words.push(cur);
        cur = '';
        inWord = false;
      }
      continue;
    }
    cur += ch;
    inWord = true;
  }
  if (inWord) words.push(cur);
  return words;
}

const isPathArg = (w) => w !== '' && !w.startsWith('-') && !WIN_SWITCH.test(w);

// 返回 null 表示这条命令不是删除；返回字符串（可能是 ''）表示是删除，值是第一个要删的路径的文件名。
function deleteTarget(command) {
  let result = null;
  for (const seg of str(command).split(SEGMENT_SPLIT)) {
    const words = tokenize(seg);
    const first = (words[0] || '').toLowerCase();
    let argStart;
    if (DELETE_COMMANDS.has(first)) {
      argStart = 1;
    } else if (first === 'git' && (words[1] || '').toLowerCase() === 'rm') {
      argStart = 2;
    } else {
      continue;
    }
    if (result === null) result = '';
    if (result !== '') continue; // 取第一个带路径的删除段
    const p = words.slice(argStart).find(isPathArg);
    if (p !== undefined) result = clip(baseName(p));
  }
  return result;
}

// 标签里可能带出密钥：在 hook 进程里就抹掉，原文不会离开这里。宁可多抹：只为显示，抹错不影响功能。
// 顺序：先按命令段抹（-p、-u 这类只对特定命令才是密码），再抹“某某=值 / --token 值 / Authorization: 值”，最后抹剩下的长串 token 样子的字符。
const SECRET_NAME = '[\\w.-]*(?:token|secret|passw(?:or)?d|pwd|api[_-]?key|access[_-]?key|credential|auth)[\\w.-]*';
const BOUND = '(^|[\\s;&|(?\'"])';                                 // 关键字前面可以是空白、分隔符、引号、URL 查询串的 ? 和 &
const VALUE = '("[^"]*"|\'[^\']*\'|[^\\s"\']+)';
const PASSWORD_P_TOOLS = new Set(['mysql', 'mariadb', 'mysqldump', 'mysqladmin', 'sshpass', 'mongo', 'mongosh']);   // psql、redis-cli 的 -p 是端口，不在里面
const REDIS_RULE = new RegExp('(^|\\s)(-a|--pass|--askpass)(?:\\s*=\\s*|\\s+|(?=[^\\s=-]))' + VALUE, 'g');
const USER_PW_TOOLS = new Set(['curl', 'wget', 'http', 'https', 'xh', 'aria2c']);

// 这一段命令的程序名（跳过 sudo、env、VAR=x 前缀）；docker login 连子命令一起返回
function segmentTool(seg) {
  const words = seg.trim().split(/\s+/);
  let i = 0, wrapper = '';
  for (; i < words.length; i++) {
    const w = words[i], lw = w.toLowerCase();
    if (/^[A-Za-z_]\w*=/.test(w)) continue;
    if (['sudo', 'env', 'command', 'exec', 'nohup'].includes(lw)) { wrapper = lw; continue; }
    if (wrapper && w.startsWith('-')) {                                // 包装命令自己的选项：sudo -u bob、env -u X，带参数的连参数一起跳
      if ((wrapper === 'sudo' && /^-[ughpCDRTU]$/.test(w)) || (wrapper === 'env' && /^-[uCS]$/.test(w))) i++;
      continue;
    }
    break;
  }
  const name = (words[i] || '').split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, '');
  return name === 'docker' && (words[i + 1] || '').toLowerCase() === 'login' ? 'docker login' : name;
}
const P_RULE = new RegExp('(^|\\s)-p(?:\\s+|(?=[^\\s-]))' + VALUE, 'g');
const U_RULE = new RegExp('(^|\\s)(-u|--user|--proxy-user)(?:\\s*=\\s*|\\s+|(?=[^\\s=-]))' + VALUE, 'g');
function maskSegments(s) {
  return s.split(/(&&|\|\||;|\||\r\n|\r|\n)/).map((seg, i) => {
    if (i % 2) return seg;                                          // 分隔符原样
    const tool = segmentTool(seg);
    if (PASSWORD_P_TOOLS.has(tool) || tool === 'docker login') seg = seg.replace(P_RULE, '$1-p …');
    if (tool === 'redis-cli') seg = seg.replace(REDIS_RULE, '$1$2 …');
    if (USER_PW_TOOLS.has(tool)) seg = seg.replace(U_RULE, '$1$2 …');
    return seg;
  }).join('');
}
const MASK_RULES = [
  [/(:\/\/[^\s/:@]*:)[^\s/@]+@/g, '$1…@'],                                    // https://user:pass@host
  [/(:\/\/)(?:[A-Za-z0-9_-]{20,}|(?:gh[pousr]_|github_pat_|glpat-|xox[abp]-|sk-)[\w-]+)@/g, '$1…@'],   // https://token@host
  [/\b(authorization|proxy-authorization|x-api-key|x-auth-token|cookie|set-cookie)(\s*[:=]\s*)[^"'\n]*/gi, '$1$2…'],
  [/\b(bearer|basic)\s+[^\s"']+/gi, '$1 …'],
  [new RegExp(BOUND + '(--otp)(\\s*=\\s*|\\s+)' + VALUE, 'gi'), '$1$2$3…'],
  [new RegExp(BOUND + '(--?' + SECRET_NAME + ')(\\s*=\\s*|\\s+)' + VALUE, 'gi'), '$1$2$3…'],   // --token x、--password=x
  [new RegExp(BOUND + '(' + SECRET_NAME + ')(\\s*[=:]\\s*)' + VALUE, 'gi'), '$1$2$3…'],      // PASSWORD=x、token: x
];
// 长得像 token 的一长串；紧挨着 / 或 \ 的是路径的一段，不抹
const LONG_RUN = /[A-Za-z0-9_-]{20,}/g;
const maskLongRuns = (s) => s.replace(LONG_RUN, (m, off, all) => (/[/\\]/.test(all[off - 1] || '') || /[/\\]/.test(all[off + m.length] || '') ? m : '…'));
function maskSecrets(s) {
  const t = MASK_RULES.reduce((acc, [re, to]) => acc.replace(re, to), maskSegments(str(s)));
  return maskLongRuns(t);
}

// ---- run 的命令：挑出有意义的部分给人看 ----
// 开头那些只是在铺环境的段（cd、source、export、set -e、单独的 VAR=val）跳过，从真正干活的那一段开始；
// 全是铺垫就原样保留。注释行整行去掉。绝对路径只留最后一段，目录前缀对人没用还占地方。
const BOILERPLATE = [
  /^cd(\s|$)/i,
  /^(source|\.)\s+\S/,
  /^export\s/,
  /^set\s+[-+]\w/,
  /^(?:[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*)\s*)+$/,     // 只有赋值（VAR=val），后面没有命令
];
// 在引号外按 &&、;、换行切开（|| 和 | 不切：后面那段是否执行取决于前面，不算铺垫）
function splitLeading(cmd) {
  const parts = [];
  let quote = null, start = 0;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote) { if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '&' && cmd[i + 1] === '&') { parts.push([start, i]); start = i + 2; i++; continue; }
    if (ch === ';' || ch === '\n') { parts.push([start, i]); start = i + 1; }
  }
  parts.push([start, cmd.length]);
  return parts;
}
function skipBoilerplate(cmd) {
  const parts = splitLeading(cmd);
  for (const [a, b] of parts) {
    const seg = cmd.slice(a, b).trim();
    if (seg !== '' && !BOILERPLATE.some((re) => re.test(seg))) return cmd.slice(a);
  }
  return cmd;                                               // 全是铺垫：保留原样
}
// 引号里的绝对路径（含空格）和没引号的绝对路径（Windows 盘符或 Unix 的 /a/b）都缩成最后一段。
// URL（://）、选项、相对路径、/q 这类 Windows 开关不动
const ABS = '(?:[A-Za-z]:[\\\\/]|\\/)';
const QUOTED_PATH = new RegExp('^' + ABS);
// 引号串整段匹配：整段就是路径才缩，提交信息这类句子里提到的 /api/x 不动
const QUOTED_OR_BARE = new RegExp('"([^"]*)"|\'([^\']*)\'|(^|[\\s=(])(' + ABS + '[^\\s"\'|&;<>()]*)', 'g');
const lastPart = (p) => {
  if (!/[\\/]/.test(p.slice(1))) return p;                  // /q、/s:x
  const b = baseName(p);
  return b === '' || /^[A-Za-z]:$/.test(b) ? p : b;
};
const shortenPaths = (s) => s.replace(QUOTED_OR_BARE, (m, dq, sq, pre, p) => {
  if (p !== undefined) return pre + lastPart(p);
  const inner = dq ?? sq;
  return QUOTED_PATH.test(inner) ? m[0] + lastPart(inner) + m[0] : m;
});
const stripComments = (s) => s.split(/\r\n|\r|\n/).filter((l) => !/^\s*#/.test(l)).join('\n');
// 先抹密钥再动别的：后面的跳过和截断都不会把密钥切出半截来
function runTarget(command) {
  const masked = stripComments(maskSecrets(str(command)));
  return clip(oneLine(shortenPaths(skipBoilerplate(masked))), RUN_MAX).trimEnd();
}

// 未知 / MCP 工具只给个短名：mcp__plugin_x_y__pet_say → pet_say
function shortToolName(name) {
  const s = str(name);
  const i = s.lastIndexOf('__');
  return clip(s.startsWith('mcp__') && i > 4 ? s.slice(i + 2) : s, 30);
}

function normalizeTool(name, input) {
  const tool = str(name);

  if (tool === 'Bash' || tool === 'PowerShell') {
    const command = str(input.command);
    const del = deleteTarget(command);
    if (del !== null) return { action: 'delete', target: del };
    return { action: 'run', target: runTarget(command) };
  }

  // mcp__ 前缀的工具和未知工具都不在表里，落到 other。
  const action = TOOL_ACTIONS.get(tool) || 'other';
  let target = '';
  switch (action) {
    case 'read':
    case 'write':
      target = baseName(str(input.file_path) || str(input.notebook_path));
      break;
    case 'search':
      target = maskSecrets(str(input.pattern) || str(input.query));
      break;
    case 'web':
      target = maskSecrets(tool === 'WebFetch' ? hostOf(input.url) : str(input.query));
      break;
    case 'agent':
      target = maskSecrets(str(input.description));
      break;
    default:
      target = shortToolName(tool);
  }
  return { action, target: clip(target) };
}

// 纯函数：hook 的 stdin 对象 + argv[2] → 桌宠事件；不认识的返回 null。
// argType 有值时覆盖为 notify 的 type（Notification、Stop 等 hooks.json 里会带参数）。
function toEvent(input, argType) {
  const data = input && typeof input === 'object' ? input : {};
  const session = str(data.session_id).slice(0, 6);

  if (typeof argType === 'string' && argType !== '') {
    if (!NOTIFY_TYPES.has(argType)) return null;
    return { v: 1, kind: 'notify', type: argType, session };
  }

  switch (str(data.hook_event_name)) {
    case 'PreToolUse': {
      const tool = clip(str(data.tool_name));
      const toolInput = data.tool_input && typeof data.tool_input === 'object' ? data.tool_input : {};
      const { action, target } = normalizeTool(tool, toolInput);
      return { v: 1, kind: 'tool', action, target, tool, session };
    }
    case 'PostToolUseFailure':
      return { v: 1, kind: 'fail', tool: clip(str(data.tool_name)), session };
    case 'Notification': {
      const type = NOTIFICATION_KIND[str(data.notification_type)];
      if (!type) return null;
      return { v: 1, kind: 'notify', type, session };
    }
    default: {
      const type = HOOK_NOTIFY_TYPE[str(data.hook_event_name)];
      if (!type) return null;
      return { v: 1, kind: 'notify', type, session };
    }
  }
}

// 读完 stdin。超时或出错都直接用已读到的内容，不抛异常。
function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try {
        process.stdin.destroy();
      } catch {
        // stdin 已经关了也无所谓
      }
      resolve(data);
    };
    const timer = setTimeout(finish, STDIN_TIMEOUT_MS);
    try {
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => { data += chunk; });
      process.stdin.on('end', finish);
      process.stdin.on('error', finish);
    } catch {
      finish();
    }
  });
}

async function main() {
  const raw = await readStdin();
  let input = {};
  try {
    input = JSON.parse(raw);
  } catch {
    // 空或坏 JSON 当作没有输入，什么都不发
  }
  const event = toEvent(input, process.argv[2]);
  if (event) await send(event);
}

if (require.main === module) {
  main()
    .catch(() => {})
    .finally(() => {
      process.exitCode = 0;
    });
}

module.exports = { toEvent, normalizeTool, runTarget, deleteTarget, tokenize, maskSecrets, shortToolName };
