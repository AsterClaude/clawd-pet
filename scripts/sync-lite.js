#!/usr/bin/env node
'use strict';
// 把 plugin/ 里的 hook 代码字节级复制到 plugin-lite/，让两个插件共用同一份源码。
//
// 为什么要复制：Claude Code 安装插件时会把插件目录拷进缓存，插件只能用自己目录里的文件，
// plugin-lite 不能引用 ../plugin。为了不手工维护两份，plugin/ 是唯一来源，这里负责复制。
//
// 用法（在仓库根目录）：
//   node scripts/sync-lite.js          改了 plugin/ 之后运行，写入副本
//   node scripts/sync-lite.js --check  只比对，有漂移就列出文件并以 1 退出
// plugin/test/run.js 会调用 driftedFiles()，所以忘了同步，测试会失败。

const fs = require('fs');
const path = require('path');

const REPO = path.resolve(__dirname, '..');
const FULL = path.join(REPO, 'plugin');
const LITE = path.join(REPO, 'plugin-lite');

// 需要共享的文件，路径相对于各自的插件根目录。
// plugin-lite 自己的 manifest、package.json 和 README 不在这里，是它独有的。
const SHARED = [
  'scripts/notify.js',
  'lib/endpoint.js',
  'hooks/hooks.json',
];

// 返回与 plugin/ 不一致（内容不同或缺失）的共享文件相对路径。
function driftedFiles() {
  const drifted = [];
  for (const rel of SHARED) {
    const src = fs.readFileSync(path.join(FULL, rel));
    let dst = null;
    try {
      dst = fs.readFileSync(path.join(LITE, rel));
    } catch {
      // 副本不存在，算漂移
    }
    if (!dst || !src.equals(dst)) drifted.push(rel);
  }
  return drifted;
}

function sync() {
  for (const rel of SHARED) {
    const dest = path.join(LITE, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(FULL, rel), dest);
  }
}

module.exports = { SHARED, FULL, LITE, driftedFiles, sync };

if (require.main === module) {
  if (process.argv.includes('--check')) {
    const drifted = driftedFiles();
    if (drifted.length) {
      console.error(`plugin-lite 与 plugin 不一致：${drifted.join(', ')}`);
      console.error('运行 node scripts/sync-lite.js 同步');
      process.exit(1);
    }
    console.log('plugin-lite 与 plugin 一致');
  } else {
    sync();
    console.log(`已同步 ${SHARED.length} 个文件到 plugin-lite/`);
  }
}
