'use strict';
// 零依赖测试：node plugin/test/run.js
// 全过输出 ok 并以 0 退出；有失败列出测试名并以非 0 退出。
// 临时文件放在 CLAWD_PET_TEST_TMP（没设就用系统临时目录），测完删掉。

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const PLUGIN_DIR = path.resolve(__dirname, '..');
const NOTIFY = path.join(PLUGIN_DIR, 'scripts', 'notify.js');
const SERVER = path.join(PLUGIN_DIR, 'mcp', 'server.js');
const { toEvent } = require(NOTIFY);
const endpoint = require(path.join(PLUGIN_DIR, 'lib', 'endpoint.js'));
const REPO_DIR = path.resolve(PLUGIN_DIR, '..');
const syncLite = require(path.join(REPO_DIR, 'scripts', 'sync-lite.js'));

const TOKEN = 'a'.repeat(32);
// 与 docs/PROTOCOL.md「AI 可点播的动作」一致。这里写死一份，用来发现有人改了 server.js 却没改协议。
const EMOTE_MOVES = [
  'wave', 'hop', 'dance', 'think', 'done', 'pout', 'star', 'cookie',
  'sneeze', 'butterfly', 'umbrella', 'sweep', 'stretch', 'sleep', 'look',
  'juggle', 'bubbles',
];
const TMP_ROOT = process.env.CLAWD_PET_TEST_TMP || os.tmpdir();

const tests = [];
function test(name, fn) {
  tests.push({ name, fn });
}

// ---------- 辅助 ----------

async function withTmp(fn) {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const dir = fs.mkdtempSync(path.join(TMP_ROOT, 'clawd-pet-test-'));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function writeEndpoint(dir, port, token = TOKEN, pid = process.pid) {
  const file = path.join(dir, 'endpoint.json');
  fs.writeFileSync(file, JSON.stringify({ v: 1, port, token, pid }));
  return file;
}

// 假桌宠：记录收到的请求；按 token 校验，返回 PROTOCOL 规定的状态码。
function startFakeDesktop({ hang = false, token = TOKEN } = {}) {
  const received = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      received.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', body });
      if (hang) return; // 故意不回应，用来测超时
      if (req.method !== 'POST' || req.url !== '/event') return void res.writeHead(404).end();
      if (req.headers.authorization !== `Bearer ${token}`) return void res.writeHead(401).end();
      try {
        JSON.parse(body);
      } catch {
        return void res.writeHead(400).end();
      }
      res.writeHead(204).end();
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve({
      port: server.address().port,
      received,
      lastEvent: () => JSON.parse(received[received.length - 1].body),
      close: () => new Promise((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
    }));
  });
}

async function withEndpointEnv(file, fn) {
  const prev = process.env.CLAWD_PET_ENDPOINT;
  process.env.CLAWD_PET_ENDPOINT = file;
  try {
    return await fn();
  } finally {
    if (prev === undefined) delete process.env.CLAWD_PET_ENDPOINT;
    else process.env.CLAWD_PET_ENDPOINT = prev;
  }
}

// 用子进程跑 notify.js，喂 stdin，收集 stdout/stderr/退出码和耗时。
function runNotify(args, stdin, endpointFile) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const env = { ...process.env, CLAWD_PET_ENDPOINT: endpointFile };
    const child = spawn(process.execPath, [NOTIFY, ...args], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    // 子进程提前退出时写 stdin 会 EPIPE，这里不关心。
    child.stdin.on('error', () => {});
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr, ms: Date.now() - started }));
    child.stdin.end(stdin);
  });
}

// 与 MCP 服务器对话：按 id 匹配响应；收到没有对应请求的输出（含非 JSON 行）记进 unmatched，应为空。
function mcpSession(env) {
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const waiting = new Map();
  const unmatched = [];
  let buf = '';
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      if (!line.trim()) continue;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        unmatched.push(line);
        continue;
      }
      const resolve = waiting.get(msg.id);
      if (resolve) {
        waiting.delete(msg.id);
        resolve(msg);
      } else {
        unmatched.push(msg);
      }
    }
  });
  child.stdin.on('error', () => {});
  return {
    unmatched,
    request(id, method, params) {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`超时：${method}`)), 3000);
        waiting.set(id, (msg) => {
          clearTimeout(timer);
          resolve(msg);
        });
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      });
    },
    notify(method, params) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
    },
    close() {
      child.stdin.end();
      child.kill();
    },
  };
}

const tool = (tool_name, tool_input, extra = {}) => ({
  hook_event_name: extra.hook_event_name || 'PreToolUse',
  session_id: 'a1b2c3d4e5',
  tool_name,
  tool_input,
});

// ---------- toEvent：工具归一化 ----------

test('toEvent：各工具归一化成 action 和 target', () => {
  const cases = [
    [tool('Read', { file_path: 'D:\\proj\\src\\a.ts' }), 'read', 'a.ts'],
    [tool('NotebookRead', { notebook_path: '/x/n.ipynb' }), 'read', 'n.ipynb'],
    [tool('Edit', { file_path: 'b.md' }), 'write', 'b.md'],
    [tool('Write', { file_path: '/x/y/c.json' }), 'write', 'c.json'],
    [tool('MultiEdit', { file_path: 'd.txt' }), 'write', 'd.txt'],
    [tool('NotebookEdit', { notebook_path: 'nb.ipynb' }), 'write', 'nb.ipynb'],
    [tool('Grep', { pattern: 'TODO' }), 'search', 'TODO'],
    [tool('Glob', { pattern: '**/*.ts' }), 'search', '**/*.ts'],
    [tool('ToolSearch', { query: 'select:Foo' }), 'search', 'select:Foo'],
    [tool('WebFetch', { url: 'https://example.com/a/b?x=1' }), 'web', 'example.com'],
    [tool('WebSearch', { query: 'node 24' }), 'web', 'node 24'],
    [tool('Agent', { description: '查日志' }), 'agent', '查日志'],
    [tool('Task', { description: '跑测试' }), 'agent', '跑测试'],
    [tool('mcp__github__create_issue', {}), 'other', 'create_issue'],
    [tool('mcp__plugin_clawd-pet_clawd-pet__pet_say', {}), 'other', 'pet_say'],
    [tool('SomeNewTool', {}), 'other', 'SomeNewTool'],
    [tool('constructor', {}), 'other', 'constructor'],
    [tool('Bash', { command: 'npm test' }), 'run', 'npm test'],
    [tool('PowerShell', { command: 'Get-ChildItem' }), 'run', 'Get-ChildItem'],
    [tool('Bash', { command: 'npm run build\nnpm test' }), 'run', 'npm run build npm test'],
  ];
  for (const [input, action, target] of cases) {
    const ev = toEvent(input);
    assert.strictEqual(ev.kind, 'tool', `${input.tool_name} kind`);
    assert.strictEqual(ev.action, action, `${input.tool_name} action`);
    assert.strictEqual(ev.target, target, `${input.tool_name} target`);
    assert.strictEqual(ev.tool, input.tool_name);
    assert.strictEqual(ev.session, 'a1b2c3');
    assert.strictEqual(ev.v, 1);
  }
});

test('run/search/web/agent 的 target 在 hook 进程里抹掉密钥', () => {
  const run = (command) => toEvent(tool('Bash', { command })).target;
  const sk = 'sk-ant-api03-' + 'A1b2C3d4'.repeat(4);
  assert.strictEqual(run('echo ' + sk), 'echo …');
  assert.strictEqual(run('git push ghp_' + 'x'.repeat(36)), 'git push …');
  assert.strictEqual(run('curl --token abc123 https://x.io'), 'curl --token … https://x.io');
  assert.strictEqual(run('curl --api-key=abc123'), 'curl --api-key=…');
  assert.strictEqual(run('mysql -u root -p hunter2'), 'mysql -u root -p …');
  assert.strictEqual(run('mysql -uroot -phunter2'), 'mysql -uroot -p …');
  assert.strictEqual(run('PASSWORD=hunter2 node a.js'), 'PASSWORD=… node a.js');
  assert.strictEqual(run('true && export GITHUB_TOKEN="abc def" && ls'), 'true && export GITHUB_TOKEN=… && ls');
  assert.strictEqual(run('curl -H "Authorization: Bearer abc.def" x'), 'curl -H "Authorization: …" x');
  assert.strictEqual(run('curl -H "authorization: token abc" x'), 'curl -H "authorization: …" x');
  assert.strictEqual(run('wget https://bob:s3cret@host/x'), 'wget https://bob:…@host/x');
  // 引号紧挨着关键字也要抹
  assert.strictEqual(run("curl -H 'X-Token: abc123' u"), "curl -H 'X-Token: …' u");
  assert.strictEqual(run("curl -d 'password=abc' x"), "curl -d 'password=…' x");
  // curl/wget 的 -u / --user，--otp，URL 里只有 token 的 userinfo
  assert.strictEqual(run('curl -u user:pw x'), 'curl -u … x');
  assert.strictEqual(run('curl --user bob:pw x'), 'curl --user … x');
  assert.strictEqual(run('curl -uuser:pw x'), 'curl -u … x');
  assert.strictEqual(run('cmd --otp 123456'), 'cmd --otp …');
  assert.strictEqual(run('git clone https://ghp_' + 'a'.repeat(36) + '@github.com/a/b'), 'git clone https://…@github.com/a/b');
  assert.strictEqual(run('git clone ssh://git@github.com/a/b'), 'git clone ssh://git@github.com/a/b');   // 普通用户名不抹
  // -p 只在要密码的程序里才抹；别的 -p 保持可读
  assert.strictEqual(run('mysql -u root -p hunter2'), 'mysql -u root -p …');
  assert.strictEqual(run('sshpass -p pw ssh h'), 'sshpass -p … ssh h');
  assert.strictEqual(run('docker login -u a -p pw'), 'docker login -u a -p …');
  assert.strictEqual(run('redis-cli -a secret'), 'redis-cli -a …');
  assert.strictEqual(run('redis-cli --pass secret -h x'), 'redis-cli --pass … -h x');
  assert.strictEqual(run('sudo mysql -phunter2 && mkdir -p x'), 'sudo mysql -p … && mkdir -p x');
  for (const ok of ['mkdir -p dir', 'cp -p a b', 'docker run -p 80:80 x', 'ssh -p 22 h', 'git diff -p', 'psql -p 5432', 'redis-cli -p 6379']) assert.strictEqual(run(ok), ok);
  // URL 查询串里的 ?token= / &api_key=
  assert.strictEqual(run("curl 'https://x.com/a?token=abc123def'"), "curl 'https://x.com/a?token=…'");
  assert.strictEqual(run('curl "https://x.com/a?id=1&api_key=abc123"'), 'curl "https://x.com/a?id=1&api_key=…"');
  // sudo / env 的选项不当成程序名
  assert.strictEqual(run('sudo -u bob mysql -pabc'), 'sudo -u bob mysql -p …');
  assert.strictEqual(run('sudo -E mysql -p abc'), 'sudo -E mysql -p …');
  assert.strictEqual(run('env -i FOO=1 mysql -pabc'), 'env -i FOO=1 mysql -p …');
  assert.strictEqual(run('sudo -u bob mkdir -p dir'), 'sudo -u bob mkdir -p dir');
  // 路径里的长目录名不抹
  assert.strictEqual(run('cat /very-long-directory-name-here/a'), 'cat a');            // 不抹，也缩成最后一段
  assert.strictEqual(run('cat very-long-directory-name-here/a'), 'cat very-long-directory-name-here/a');
  assert.strictEqual(require(NOTIFY).maskSecrets('/home/user/very-long-directory-name-here/file.txt'), '/home/user/very-long-directory-name-here/file.txt');
  // 没有可疑内容的不动；19 个字符的不抹，20 个抹
  assert.strictEqual(run('npm run build -- --watch'), 'npm run build -- --watch');
  assert.strictEqual(run('echo ' + 'a'.repeat(19)), 'echo ' + 'a'.repeat(19));
  assert.strictEqual(run('echo ' + 'a'.repeat(20)), 'echo …');
  // 先抹再截断：密钥不会因为被 80 字截断而露出半截
  const t = run('echo ' + 'k'.repeat(25) + ' tail');
  assert(!t.includes('kkkk'), t);
  assert.strictEqual(toEvent(tool('Grep', { pattern: 'a'.repeat(30) })).target, '…');
  assert.strictEqual(toEvent(tool('WebSearch', { query: 'token=abc123 foo' })).target, 'token=… foo');
  assert.strictEqual(toEvent(tool('Agent', { description: 'use ' + 'Z'.repeat(40) })).target, 'use …');
  // 文件名不抹
  assert.strictEqual(toEvent(tool('Read', { file_path: '/x/' + 'n'.repeat(25) + '.md' })).target, 'n'.repeat(25) + '.md');
});

test('toEvent：target 截断到 60 字，run 的命令截断到 80 字', () => {
  const longName = 'a'.repeat(100) + '.txt';
  assert.strictEqual(toEvent(tool('Read', { file_path: longName })).target.length, 60);
  const cmd = 'echo ' + '汉'.repeat(100);
  const ev = toEvent(tool('Bash', { command: cmd }));
  assert.strictEqual(ev.action, 'run');
  assert.strictEqual(Array.from(ev.target).length, 80);
  // 密钥落在 80 字边界附近也不会露出半截：先抹再截
  const edge = toEvent(tool('Bash', { command: 'echo ' + 'x'.repeat(70) + ' --token ' + 's'.repeat(30) })).target;
  assert(!edge.includes('ssss'), edge);
});

test('toEvent：run 的命令跳过开头的铺垫、缩短绝对路径、去掉注释行', () => {
  const run = (command) => toEvent(tool('Bash', { command })).target;
  assert.strictEqual(run('cd /c/Users/me/proj && npm test'), 'npm test');
  assert.strictEqual(run('cd C:\\Users\\me\\proj; source venv/bin/activate; export A=1\nset -euo pipefail\nFOO=bar && python "C:/Users/me/proj/foo.py" --x /q'), 'python "foo.py" --x /q');
  assert.strictEqual(run('. ./env.sh && make'), 'make');
  assert.strictEqual(run('cd a && cd b && git status'), 'git status');
  assert.strictEqual(run('cd x'), 'cd x');                                   // 只有铺垫：保留
  assert.strictEqual(run('export A=1 && FOO=2'), 'export A=1 && FOO=2');
  assert.strictEqual(run('FOO=1 npm test'), 'FOO=1 npm test');               // 命令前缀的赋值是命令的一部分
  assert.strictEqual(run('# build\n# again\nnode build.js'), 'node build.js');
  assert.strictEqual(run('node /home/u/app/build.js --out=C:/o/dist/ 2>/dev/null'), 'node build.js --out=dist 2>/dev/null');
  assert.strictEqual(run('cp "C:/Program Files/z/in file.txt" ./out/'), 'cp "in file.txt" ./out/');
  assert.strictEqual(run('curl https://x.com/a/b/c -o ./a/b.zip'), 'curl https://x.com/a/b/c -o ./a/b.zip');   // URL、相对路径不动
  assert.strictEqual(run('find / -name x'), 'find / -name x');
  assert.strictEqual(run('cd x && export TOKEN=abcdef && ls'), 'ls');
  assert.strictEqual(run('echo ' + 'word '.repeat(30)), ('echo ' + 'word '.repeat(30)).slice(0, 80).trimEnd());
});

// ---------- toEvent：delete 识别 ----------

test('toEvent：delete 识别与目标路径', () => {
  const deletes = [
    ['rm -rf build/out.js', 'out.js'],
    ['cd x && rm "a b.txt"', 'a b.txt'],
    ['Remove-Item -Recurse .\\old', 'old'],
    ['del /q C:\\tmp\\x.log', 'x.log'],
    ['git rm src/a.ts', 'a.ts'],
    ['rm /tmp/abs.txt', 'abs.txt'],
    ['RM -r Dir/', 'Dir'],
    ['rmdir /s /q build', 'build'],
    ['erase C:\\x\\y.bak', 'y.bak'],
    ['rd /s old', 'old'],
    ['ls && echo done; rm x.txt | cat', 'x.txt'],
    ['ri -Force gone.log', 'gone.log'],
    ['unlink node_modules/.cache', '.cache'],
    ['rm', ''],
  ];
  for (const [command, target] of deletes) {
    const ev = toEvent(tool('Bash', { command }));
    assert.strictEqual(ev.action, 'delete', `delete: ${command}`);
    assert.strictEqual(ev.target, target, `target: ${command}`);
  }
});

test('toEvent：不是删除的命令不误判', () => {
  const notDelete = [
    ['echo rm', 'echo rm'],
    ['npm run rm-cache', 'npm run rm-cache'],
    ['git remove foo', 'git remove foo'],
  ];
  for (const [command, target] of notDelete) {
    const ev = toEvent(tool('Bash', { command }));
    assert.strictEqual(ev.action, 'run', `run: ${command}`);
    assert.strictEqual(ev.target, target);
  }
});

// ---------- toEvent：hook 生命周期 ----------

test('toEvent：各 hook 事件', () => {
  const base = { session_id: 'zzzzzzzz1' };
  assert.deepStrictEqual(
    toEvent({ ...base, hook_event_name: 'PostToolUseFailure', tool_name: 'Bash' }),
    { v: 1, kind: 'fail', tool: 'Bash', session: 'zzzzzz' },
  );
  assert.deepStrictEqual(
    toEvent({ ...base, hook_event_name: 'Notification', notification_type: 'permission_prompt' }),
    { v: 1, kind: 'notify', type: 'permission', session: 'zzzzzz' },
  );
  assert.deepStrictEqual(
    toEvent({ ...base, hook_event_name: 'Notification', notification_type: 'idle_prompt' }),
    { v: 1, kind: 'notify', type: 'idle', session: 'zzzzzz' },
  );
  const notifyCases = [
    ['Stop', 'done'],
    ['SubagentStop', 'subagent_done'],
    ['SessionStart', 'session_start'],
    ['SessionEnd', 'session_end'],
    ['UserPromptSubmit', 'busy'],
  ];
  for (const [hook, type] of notifyCases) {
    assert.deepStrictEqual(
      toEvent({ ...base, hook_event_name: hook }),
      { v: 1, kind: 'notify', type, session: 'zzzzzz' },
      hook,
    );
  }
});

test('toEvent：argv 覆盖 notify 的 type；非法值和未知事件返回 null', () => {
  // hooks.json 里 Notification 带 permission 参数，应以参数为准
  assert.deepStrictEqual(
    toEvent({ hook_event_name: 'Notification', session_id: 's', notification_type: 'idle_prompt' }, 'permission'),
    { v: 1, kind: 'notify', type: 'permission', session: 's' },
  );
  assert.deepStrictEqual(toEvent({ hook_event_name: 'Stop', session_id: 's' }, 'done').type, 'done');
  assert.strictEqual(toEvent({ hook_event_name: 'Stop' }, 'bogus'), null);
  assert.strictEqual(toEvent({ hook_event_name: 'Foo' }), null);
  assert.strictEqual(toEvent({ hook_event_name: 'Notification' }), null);
  assert.strictEqual(toEvent(null), null);
  assert.strictEqual(toEvent({}), null);
  assert.strictEqual(toEvent('not an object'), null);
});

// 按 hooks.json 里真实的 command 取 argv（node "<script>" [参数...] → 参数部分）
function hookArgs(command) {
  const words = [...command.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => (m[1] !== undefined ? m[1] : m[2]));
  assert.strictEqual(words[0], 'node', command);
  assert.ok(words[1].endsWith('notify.js'), command);
  return words.slice(2);
}

const HOOKS = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, 'hooks', 'hooks.json'), 'utf8')).hooks;

test('hooks.json：PostToolUseFailure 按真实 argv 产出 fail 事件', () => {
  const [group] = HOOKS.PostToolUseFailure;
  const args = hookArgs(group.hooks[0].command);
  assert.deepStrictEqual(
    toEvent({ hook_event_name: 'PostToolUseFailure', session_id: 'abcdef12', tool_name: 'Bash' }, args[0]),
    { v: 1, kind: 'fail', tool: 'Bash', session: 'abcdef' },
  );
});

test('hooks.json：每条 command 的 argv 都能产出非 null 事件', () => {
  // 各 hook 事件（及 Notification 的 matcher）对应的典型 stdin
  const sample = (event, matcher) => {
    const base = { hook_event_name: event, session_id: 'abcdef12', tool_name: 'Bash', tool_input: { command: 'ls' } };
    if (event === 'Notification') base.notification_type = matcher;
    return base;
  };
  let n = 0;
  for (const [event, groups] of Object.entries(HOOKS)) {
    for (const g of groups) {
      for (const h of g.hooks) {
        const args = hookArgs(h.command);
        const ev = toEvent(sample(event, g.matcher), args[0]);
        assert.ok(ev, `${event}(${g.matcher || ''}) argv=${JSON.stringify(args)} 产出了 null`);
        n++;
      }
    }
  }
  assert.ok(n >= 8, `只检查了 ${n} 条`);
});

test('endpoint：pid 已死的 endpoint.json 当作没有桌宠', async () => {
  await withTmp(async (dir) => {
    const desk = await startFakeDesktop();
    try {
      // 起一个马上退出的子进程，拿到一个确定已死的 pid
      const child = spawn(process.execPath, ['-e', '0']);
      await new Promise((r) => child.on('close', r));
      const dead = writeEndpoint(dir, desk.port, TOKEN, child.pid);
      const ev = { v: 1, kind: 'say', text: 'hi' };
      assert.strictEqual(await withEndpointEnv(dead, () => endpoint.send(ev)), false);
      assert.strictEqual(desk.received.length, 0, '死 pid 不该发请求');
      assert.strictEqual(withEndpointEnvSync(dead, () => endpoint.readEndpoint()), null);
      const alive = writeEndpoint(dir, desk.port, TOKEN, process.pid);
      assert.strictEqual(await withEndpointEnv(alive, () => endpoint.send(ev)), true);
    } finally {
      await desk.close();
    }
  });
});

function withEndpointEnvSync(file, fn) {
  const prev = process.env.CLAWD_PET_ENDPOINT;
  process.env.CLAWD_PET_ENDPOINT = file;
  try { return fn(); } finally {
    if (prev === undefined) delete process.env.CLAWD_PET_ENDPOINT;
    else process.env.CLAWD_PET_ENDPOINT = prev;
  }
}

test('endpoint：默认路径按平台取', () => {
  const prev = process.env.CLAWD_PET_ENDPOINT;
  delete process.env.CLAWD_PET_ENDPOINT;
  try {
    const p = endpoint.endpointPath();
    assert.ok(p.endsWith(path.join('clawd-pet', 'endpoint.json')), p);
    if (process.platform === 'win32' && process.env.APPDATA) {
      assert.ok(p.startsWith(process.env.APPDATA), p);
    }
  } finally {
    if (prev !== undefined) process.env.CLAWD_PET_ENDPOINT = prev;
  }
});

// ---------- notify.js 子进程 + 假桌宠 ----------

test('notify.js：PreToolUse 删除命令送达，token 正确，stdout 为空', async () => {
  await withTmp(async (dir) => {
    const desk = await startFakeDesktop();
    try {
      const file = writeEndpoint(dir, desk.port);
      const input = JSON.stringify(tool('Bash', { command: 'rm -rf build/out.js' }));
      const r = await runNotify([], input, file);
      assert.strictEqual(r.code, 0);
      assert.strictEqual(r.stdout, '');
      assert.strictEqual(r.stderr, '');
      assert.strictEqual(desk.received.length, 1);
      assert.strictEqual(desk.received[0].method, 'POST');
      assert.strictEqual(desk.received[0].url, '/event');
      assert.strictEqual(desk.received[0].auth, `Bearer ${TOKEN}`);
      assert.deepStrictEqual(desk.lastEvent(), {
        v: 1, kind: 'tool', action: 'delete', target: 'out.js', tool: 'Bash', session: 'a1b2c3',
      });
    } finally {
      await desk.close();
    }
  });
});

test('notify.js：argv 参数 permission 送达 notify', async () => {
  await withTmp(async (dir) => {
    const desk = await startFakeDesktop();
    try {
      const file = writeEndpoint(dir, desk.port);
      const input = JSON.stringify({ hook_event_name: 'Notification', session_id: 'abcdef12', notification_type: 'permission_prompt' });
      const r = await runNotify(['permission'], input, file);
      assert.strictEqual(r.code, 0);
      assert.strictEqual(r.stdout, '');
      assert.deepStrictEqual(desk.lastEvent(), { v: 1, kind: 'notify', type: 'permission', session: 'abcdef' });
    } finally {
      await desk.close();
    }
  });
});

test('notify.js：坏 JSON 和空 stdin 都 exit 0 且不送', async () => {
  await withTmp(async (dir) => {
    const desk = await startFakeDesktop();
    try {
      const file = writeEndpoint(dir, desk.port);
      for (const stdin of ['not json {', '', '   ']) {
        const r = await runNotify([], stdin, file);
        assert.strictEqual(r.code, 0, `stdin=${JSON.stringify(stdin)}`);
        assert.strictEqual(r.stdout, '');
        assert.strictEqual(r.stderr, '');
      }
      assert.strictEqual(desk.received.length, 0);
    } finally {
      await desk.close();
    }
  });
});

test('notify.js：endpoint 不存在时 exit 0 且很快返回', async () => {
  await withTmp(async (dir) => {
    const missing = path.join(dir, 'nope', 'endpoint.json');
    const input = JSON.stringify(tool('Read', { file_path: 'a.md' }));
    const r = await runNotify([], input, missing);
    assert.strictEqual(r.code, 0);
    assert.strictEqual(r.stdout, '');
    assert.strictEqual(r.stderr, '');
    assert.ok(r.ms < 1500, `耗时 ${r.ms} ms`);
  });
});

test('notify.js：桌宠不回应时 exit 0，且在超时内返回', async () => {
  await withTmp(async (dir) => {
    const desk = await startFakeDesktop({ hang: true });
    try {
      const file = writeEndpoint(dir, desk.port);
      const r = await runNotify([], JSON.stringify(tool('Read', { file_path: 'a.md' })), file);
      assert.strictEqual(r.code, 0);
      assert.strictEqual(r.stdout, '');
      assert.ok(r.ms < 1500, `耗时 ${r.ms} ms`);
    } finally {
      await desk.close();
    }
  });
});

// ---------- endpoint.send ----------

test('endpoint.send：成功 true；token 错 false；不存在 false；超时 false', async () => {
  await withTmp(async (dir) => {
    const desk = await startFakeDesktop();
    const hang = await startFakeDesktop({ hang: true });
    try {
      const good = writeEndpoint(dir, desk.port);
      fs.mkdirSync(path.join(dir, 'bad'));
      const badFile = writeEndpoint(path.join(dir, 'bad'), desk.port, 'wrong');
      fs.mkdirSync(path.join(dir, 'hang'));
      const hangFile = writeEndpoint(path.join(dir, 'hang'), hang.port);

      const ev = { v: 1, kind: 'say', text: 'hi' };
      assert.strictEqual(await withEndpointEnv(good, () => endpoint.send(ev)), true);
      assert.strictEqual(await withEndpointEnv(badFile, () => endpoint.send(ev)), false);
      assert.strictEqual(desk.received[desk.received.length - 1].auth, 'Bearer wrong');
      assert.strictEqual(await withEndpointEnv(path.join(dir, 'none.json'), () => endpoint.send(ev)), false);

      const t0 = Date.now();
      assert.strictEqual(await withEndpointEnv(hangFile, () => endpoint.send(ev)), false);
      const elapsed = Date.now() - t0;
      assert.ok(elapsed >= 400 && elapsed < 1200, `超时耗时 ${elapsed} ms`);
    } finally {
      await desk.close();
      await hang.close();
    }
  });
});

// ---------- MCP 服务器 ----------

test('MCP：握手、tools/list、tools/call、错误处理', async () => {
  await withTmp(async (dir) => {
    const desk = await startFakeDesktop();
    const file = writeEndpoint(dir, desk.port);
    const mcp = mcpSession({ CLAWD_PET_ENDPOINT: file });
    try {
      const init = await mcp.request(1, 'initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test', version: '0' },
      });
      assert.strictEqual(init.result.protocolVersion, '2025-06-18', '回显客户端版本');
      assert.deepStrictEqual(init.result.capabilities, { tools: {} });
      assert.strictEqual(init.result.serverInfo.name, 'clawd-pet');
      assert.strictEqual(init.result.serverInfo.version, '0.5.0');
      assert.ok(init.result.instructions.includes('pet_say'));
      mcp.notify('notifications/initialized', {});

      const list = await mcp.request(2, 'tools/list', {});
      assert.deepStrictEqual(list.result.tools.map((t) => t.name), ['pet_say', 'pet_emote']);
      assert.deepStrictEqual(list.result.tools[1].inputSchema.properties.move.enum, EMOTE_MOVES);

      const say = await mcp.request(3, 'tools/call', { name: 'pet_say', arguments: { text: '测试全过啦' } });
      assert.strictEqual(say.result.content[0].text, 'ok');
      assert.ok(!say.result.isError);
      assert.deepStrictEqual(desk.lastEvent(), { v: 1, kind: 'say', text: '测试全过啦' });

      const before = desk.received.length;
      const longSay = await mcp.request(4, 'tools/call', { name: 'pet_say', arguments: { text: 'a'.repeat(100) } });
      assert.strictEqual(longSay.result.content[0].text, 'ok');
      assert.strictEqual(desk.lastEvent().text.length, 80, '超长截断到 80 字');
      assert.strictEqual(desk.received.length, before + 1);

      const emote = await mcp.request(5, 'tools/call', { name: 'pet_emote', arguments: { move: 'dance' } });
      assert.strictEqual(emote.result.content[0].text, 'ok');
      assert.deepStrictEqual(desk.lastEvent(), { v: 1, kind: 'emote', move: 'dance' });

      const countBeforeBad = desk.received.length;
      const badMove = await mcp.request(6, 'tools/call', { name: 'pet_emote', arguments: { move: 'fly' } });
      assert.strictEqual(badMove.result.isError, true, '非法 move 是 isError');
      assert.strictEqual(desk.received.length, countBeforeBad, '非法参数不送');

      const emptySay = await mcp.request(7, 'tools/call', { name: 'pet_say', arguments: { text: '   ' } });
      assert.strictEqual(emptySay.result.isError, true, '空文字是 isError');

      const ping = await mcp.request(8, 'ping', {});
      assert.deepStrictEqual(ping.result, {});

      const unknownMethod = await mcp.request(9, 'foo/bar', {});
      assert.strictEqual(unknownMethod.error.code, -32601);

      const unknownTool = await mcp.request(10, 'tools/call', { name: 'pet_fly', arguments: {} });
      assert.strictEqual(unknownTool.error.code, -32602);

      assert.deepStrictEqual(mcp.unmatched, [], 'stdout 只能有 JSON-RPC 响应');
    } finally {
      mcp.close();
      await desk.close();
    }
  });
});

test('MCP：桌宠没开时返回「没送到」，不是 isError', async () => {
  await withTmp(async (dir) => {
    const mcp = mcpSession({ CLAWD_PET_ENDPOINT: path.join(dir, 'missing', 'endpoint.json') });
    try {
      await mcp.request(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: {} });
      const say = await mcp.request(2, 'tools/call', { name: 'pet_say', arguments: { text: 'hi' } });
      assert.strictEqual(say.result.content[0].text, 'Desktop pet is not running; message not delivered');
      assert.ok(!say.result.isError);
      const emote = await mcp.request(3, 'tools/call', { name: 'pet_emote', arguments: { move: 'wave' } });
      assert.strictEqual(emote.result.content[0].text, 'Desktop pet is not running; message not delivered');
      assert.ok(!emote.result.isError);
      assert.deepStrictEqual(mcp.unmatched, []);
    } finally {
      mcp.close();
    }
  });
});

// ---------- plugin-lite ----------

test('plugin-lite：共享文件与 plugin/ 逐字节一致（漂移时运行 node scripts/sync-lite.js）', () => {
  const drifted = syncLite.driftedFiles();
  assert.deepStrictEqual(drifted, [], `漂移：${drifted.join(', ')}`);
});

test('plugin-lite：只有 hooks 没有 MCP，manifest 与 marketplace 对得上', () => {
  const LITE = syncLite.LITE;
  const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.ok(!fs.existsSync(path.join(LITE, '.mcp.json')), 'lite 不能带 .mcp.json');
  assert.ok(!fs.existsSync(path.join(LITE, 'mcp')), 'lite 不能带 mcp/');

  const full = readJson(path.join(PLUGIN_DIR, '.claude-plugin', 'plugin.json'));
  const lite = readJson(path.join(LITE, '.claude-plugin', 'plugin.json'));
  assert.strictEqual(lite.name, 'clawd-pet-lite');
  assert.strictEqual(lite.version, full.version, 'lite 与完整版版本号必须一致');
  assert.ok(lite.description.includes('MCP'), 'description 要说明没有 MCP');

  // 安装后插件只能用自己目录里的文件，hooks 不能引用上级目录。
  const liteHooks = fs.readFileSync(path.join(LITE, 'hooks', 'hooks.json'), 'utf8');
  assert.ok(!liteHooks.includes('..'), 'lite 的 hooks 不能引用 ..');
  assert.ok(!liteHooks.includes('mcp'), 'lite 的 hooks 不能提到 MCP');

  const market = readJson(path.join(REPO_DIR, '.claude-plugin', 'marketplace.json'));
  const byName = new Map(market.plugins.map((p) => [p.name, p]));
  for (const [name, dir] of [['clawd-pet', 'plugin'], ['clawd-pet-lite', 'plugin-lite']]) {
    const entry = byName.get(name);
    assert.ok(entry, `marketplace 缺少 ${name}`);
    assert.strictEqual(entry.source, `./${dir}`, `${name} 的 source`);
    assert.ok(fs.existsSync(path.join(REPO_DIR, dir, '.claude-plugin', 'plugin.json')), `${dir} 缺 plugin.json`);
  }
});

// ---------- 运行 ----------

(async () => {
  fs.mkdirSync(TMP_ROOT, { recursive: true });
  const failures = [];
  for (const t of tests) {
    try {
      await t.fn();
    } catch (e) {
      const msg = String(e && e.message ? e.message : e).split('\n')[0];
      failures.push(t.name);
      console.error(`FAIL ${t.name}\n  ${msg}`);
    }
  }
  const passed = tests.length - failures.length;
  console.log(`通过 ${passed}/${tests.length}`);
  if (failures.length) {
    console.error(`失败 ${failures.length} 项`);
    process.exit(1);
  }
  console.log('ok');
  process.exit(0);
})();
