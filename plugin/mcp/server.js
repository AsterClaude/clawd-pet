#!/usr/bin/env node
'use strict';
// 零依赖 MCP stdio 服务器（JSON-RPC 2.0，每行一条消息）。
// 给 AI 两个工具：pet_say（冒气泡）、pet_emote（做动作）。
//
// 硬规矩：stdout 只写 JSON-RPC 消息，任何日志都不写（包括 stderr），
// 否则会破坏 MCP 的消息流。

const { send } = require('../lib/endpoint');

const SERVER_VERSION = '0.3.0';
const PROTOCOL_FALLBACK = '2024-11-05'; // 客户端没给 protocolVersion 时用的版本
const SAY_MAX = 80;
const PET_OFFLINE_TEXT = 'Desktop pet is not running; message not delivered';

// AI 可点播的动作，必须与 docs/PROTOCOL.md「动作名」里的列表一致。改动先改协议。
const EMOTE_MOVES = [
  'wave', 'hop', 'dance', 'think', 'done', 'pout', 'star', 'cookie',
  'sneeze', 'butterfly', 'umbrella', 'sweep', 'stretch', 'sleep', 'look',
  'juggle', 'bubbles',
];

const INSTRUCTIONS =
  'The desktop pet acts out your tool calls automatically; you do not need to call any tool for that. ' +
  'Use pet_say / pet_emote only now and then, when you want to say something to the user or show a mood. Do not spam.';

const TOOLS = [
  {
    name: 'pet_say',
    description: 'Make the desktop pet show a speech bubble with one short line. Max 80 characters; anything longer is cut off. Speak in the language the user is currently using.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', description: 'What the pet says, in the language the user is currently using' },
      },
      required: ['text'],
      additionalProperties: false,
    },
  },
  {
    name: 'pet_emote',
    description: 'Make the desktop pet perform one action (e.g. dance, juggle a ball, blow bubbles).',
    inputSchema: {
      type: 'object',
      properties: {
        move: { type: 'string', enum: EMOTE_MOVES },
      },
      required: ['move'],
      additionalProperties: false,
    },
  },
];

function write(msg) {
  process.stdout.write(JSON.stringify(msg) + '\n');
}

function reply(id, result) {
  write({ jsonrpc: '2.0', id, result });
}

function replyError(id, code, message) {
  write({ jsonrpc: '2.0', id, error: { code, message } });
}

// 参数不合法用 isError，告诉 AI 它传错了；桌宠没开不是调用方的错，不算 isError。
function toolError(text) {
  return { content: [{ type: 'text', text }], isError: true };
}

async function deliver(event) {
  const ok = await send(event);
  return { content: [{ type: 'text', text: ok ? 'ok' : PET_OFFLINE_TEXT }] };
}

async function callTool(id, params) {
  const name = params.name;
  const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};

  if (name === 'pet_say') {
    const text = typeof args.text === 'string' ? args.text.trim() : '';
    if (!text) return reply(id, toolError('text must be a non-empty string'));
    // 按码点截断，避免把汉字或 emoji 切成半个。
    const clipped = Array.from(text).slice(0, SAY_MAX).join('');
    return reply(id, await deliver({ v: 1, kind: 'say', text: clipped }));
  }

  if (name === 'pet_emote') {
    const move = args.move;
    if (!EMOTE_MOVES.includes(move)) {
      return reply(id, toolError(`move must be one of: ${EMOTE_MOVES.join(' ')}`));
    }
    return reply(id, await deliver({ v: 1, kind: 'emote', move }));
  }

  return replyError(id, -32602, `Unknown tool: ${name}`);
}

async function handle(msg) {
  // 没有 id 的是通知（如 notifications/initialized），按规范不回复。
  if (msg.id === undefined) return;
  // 没有 method 的是客户端对我们请求的回应，本服务器不发请求，所以忽略。
  if (typeof msg.method !== 'string') return;

  const { id, method } = msg;
  const params = msg.params && typeof msg.params === 'object' ? msg.params : {};

  switch (method) {
    case 'initialize': {
      // 回显客户端的协议版本，是 MCP 握手的常规做法。
      const version = typeof params.protocolVersion === 'string' ? params.protocolVersion : PROTOCOL_FALLBACK;
      return reply(id, {
        protocolVersion: version,
        capabilities: { tools: {} },
        serverInfo: { name: 'clawd-pet', version: SERVER_VERSION },
        instructions: INSTRUCTIONS,
      });
    }
    case 'tools/list':
      return reply(id, { tools: TOOLS });
    case 'tools/call':
      return callTool(id, params);
    case 'ping':
      return reply(id, {});
    default:
      return replyError(id, -32601, `Method not found: ${method}`);
  }
}

function dispatch(line) {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return replyError(null, -32700, 'Parse error');
  }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    return replyError(null, -32600, 'Invalid Request');
  }
  handle(msg).catch(() => {
    if (msg.id !== undefined) replyError(msg.id, -32603, 'Internal error');
  });
}

// 对端提前关掉管道时写 stdout 会 EPIPE，直接忽略，别让进程崩出噪音。
process.stdout.on('error', () => {});

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  let nl;
  while ((nl = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (line) dispatch(line);
  }
});
process.stdin.on('end', () => {
  const line = buffer.trim();
  if (line) dispatch(line);
});
