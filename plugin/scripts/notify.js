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
const NOTIFY_TYPES = new Set(['permission', 'idle', 'done', 'subagent_done', 'session_start', 'session_end']);
const NOTIFICATION_KIND = { permission_prompt: 'permission', idle_prompt: 'idle' };
const HOOK_NOTIFY_TYPE = {
  Stop: 'done',
  SubagentStop: 'subagent_done',
  SessionStart: 'session_start',
  SessionEnd: 'session_end',
};

const DELETE_COMMANDS = new Set(['rm', 'del', 'erase', 'rmdir', 'rd', 'remove-item', 'ri', 'unlink']);
// 命令分段：&&、||、;、|、换行。单个 & 不切（它常出现在 2>&1 里）。
const SEGMENT_SPLIT = /&&|\|\||;|\||\r\n|\r|\n/;
// Windows 开关：/q、/s 这种 1–2 个字母。/tmp/x 这种 Unix 绝对路径不算开关。
const WIN_SWITCH = /^\/[A-Za-z]{1,2}(:.*)?$/;

const str = (v) => (typeof v === 'string' ? v : '');
// 按码点截断，避免把一个 emoji 或汉字的代理对从中间切开。
const clip = (s, n = 60) => Array.from(s).slice(0, n).join('');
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

function normalizeTool(name, input) {
  const tool = str(name);

  if (tool === 'Bash' || tool === 'PowerShell') {
    const command = str(input.command);
    const del = deleteTarget(command);
    if (del !== null) return { action: 'delete', target: del };
    return { action: 'run', target: clip(oneLine(command), 40) };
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
      target = str(input.pattern) || str(input.query);
      break;
    case 'web':
      target = tool === 'WebFetch' ? hostOf(input.url) : str(input.query);
      break;
    case 'agent':
      target = str(input.description);
      break;
    default:
      target = '';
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

module.exports = { toEvent, normalizeTool, deleteTarget, tokenize };
