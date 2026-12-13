'use strict';
// 找到本机正在运行的桌宠，并把事件 POST 过去。约定见 docs/PROTOCOL.md。
//
// 零依赖。任何失败（桌宠没开、文件坏了、连不上、超时）都返回 false，绝不抛异常：
// 调用方是 hook 和 MCP 服务器，桌宠没开不能影响 Claude Code 的正常工作。

const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const TIMEOUT_MS = 500; // PROTOCOL：调用方超时上限 500 ms
const MAX_BODY = 4 * 1024; // PROTOCOL：正文不超过 4 KB

// CLAWD_PET_ENDPOINT 是给测试用的覆盖口，指向一个具体的 endpoint.json 文件。
function endpointPath() {
  if (process.env.CLAWD_PET_ENDPOINT) return process.env.CLAWD_PET_ENDPOINT;

  const home = os.homedir();
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return path.join(appData, 'clawd-pet', 'endpoint.json');
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'clawd-pet', 'endpoint.json');
  }
  // Linux 及其他类 Unix 走 XDG。XDG 规定相对路径无效，所以忽略非绝对路径的值。
  const xdg = process.env.XDG_CONFIG_HOME;
  const base = xdg && path.isAbsolute(xdg) ? xdg : path.join(home, '.config');
  return path.join(base, 'clawd-pet', 'endpoint.json');
}

// 读不到、解析不了、版本不认识，都当桌宠没开。v 不是 1 时不乱发，免得协议不通还误以为送到了。
function readEndpoint() {
  try {
    const ep = JSON.parse(fs.readFileSync(endpointPath(), 'utf8'));
    if (!ep || ep.v !== 1) return null;
    if (!Number.isInteger(ep.port) || ep.port < 1 || ep.port > 65535) return null;
    if (typeof ep.token !== 'string' || ep.token === '') return null;
    if (!processAlive(ep.pid)) return null;
    return ep;
  } catch {
    return null;
  }
}

// 桌宠崩溃或被杀后 endpoint.json 会残留，端口可能已被别的程序占用（还会收到 token）。
// 用 pid 探活：ESRCH 才算死了；EPERM 说明进程在、只是不归我们管，算活着。
// pid 字段缺失或不是正整数的旧文件，无从判断，按活着处理。
function processAlive(pid) {
  if (pid === undefined) return true;
  if (!Number.isInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return !!e && e.code === 'EPERM';
  }
}

// 返回 Promise<boolean>：桌宠收到（2xx）为 true，其余为 false。永远 resolve，不 reject。
function send(event) {
  return new Promise((resolve) => {
    let settled = false;
    let req = null;
    let timer = null;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (req) req.destroy();
      resolve(ok);
    };

    try {
      const ep = readEndpoint();
      if (!ep) return done(false);

      const body = JSON.stringify(event);
      if (Buffer.byteLength(body) > MAX_BODY) return done(false);

      // agent: false 与 Connection: close 一起用：不留 keep-alive 连接，
      // 否则 hook 进程会因为连接池里的 socket 多挂着，拖慢每次工具调用。
      req = http.request({
        host: '127.0.0.1',
        port: ep.port,
        path: '/event',
        method: 'POST',
        agent: false,
        headers: {
          Authorization: `Bearer ${ep.token}`,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          Connection: 'close',
        },
      }, (res) => {
        res.resume();
        done(res.statusCode >= 200 && res.statusCode < 300);
      });
      req.on('error', () => done(false));
      // 整次请求的总时限。不用 socket 的 idle timeout，那个管不住慢速的连接。
      timer = setTimeout(() => done(false), TIMEOUT_MS);
      req.end(body);
    } catch {
      done(false);
    }
  });
}

module.exports = { send, endpointPath, readEndpoint, TIMEOUT_MS, MAX_BODY };
