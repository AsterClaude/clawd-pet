// 启动器：art.local.js 是可选的私人美术（会覆盖 window.CLAWD_ART），不存在是正常情况。
// 必须等它加载结束（成功或 404）再启动 pet.js，否则 pet.js 会读到公开版动画。
(() => {
  const load = (src, optional) => new Promise(resolve => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => resolve(true);
    s.onerror = () => { if (!optional) console.error('加载失败：' + src); resolve(false); };
    document.body.appendChild(s);
  });
  load('art.local.js', true).then(() => load('pet.js', false));
})();
