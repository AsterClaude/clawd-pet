// 把 moves.js 里的动作预先算成逐帧方块，写成桌宠前端直接加载的数据。
// 用法：
//   node art/build.js           公开版 → app/ui/art.js（没有头上的花，进仓库）
//   node art/build.js --flower  另外生成 app/ui/art.local.js（带花的私人版，不进仓库；桌宠有它就用它）
// 改完 moves.js 后重跑。
const fs = require('fs');
const path = require('path');

function bake(flower) {
  // moves.js 在加载时按 CLAWD_FLOWER 决定画不画花，所以每个版本都要清掉缓存重新加载
  process.env.CLAWD_FLOWER = flower ? '1' : '0';
  const mod = require.resolve('./moves.js');
  delete require.cache[mod];
  const { moves, meta = {}, STAGE } = require(mod);
  return {
    stage: STAGE,
    fps: 12,
    moves: Object.fromEntries(Object.entries(moves).map(([name, [label, frames]]) =>
      [name, { label, frames: frames.map(f => f.r), ...(meta[name] || {}) }])),
  };
}

function write(name, data) {
  const file = path.join(__dirname, '..', 'app', 'ui', name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '// 由 art/build.js 生成，别手改\nwindow.CLAWD_ART = ' + JSON.stringify(data) + ';\n');
  console.log(`${name}: ${Object.keys(data.moves).length} moves, ${(fs.statSync(file).size / 1024).toFixed(0)} KB`);
}

write('art.js', bake(false));
if (process.argv.includes('--flower')) write('art.local.js', bake(true));
