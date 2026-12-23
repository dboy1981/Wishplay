// 最先运行，写法照顾旧浏览器。游戏打不开时告诉玩家原因，不让“正在载入”一直停在那里。
// 两个模板用的是同一份。
(function () {
  var button = document.querySelector('#start button');

  function explain(reason) {
    if (document.documentElement.getAttribute('data-phase') !== 'loading') return;
    button.textContent = '打不开';
    document.querySelector('#start .reason').textContent = reason;
  }

  if (location.protocol === 'file:') {
    explain('直接双击文件打不开。请放到网站上，或者用本机预览打开。');
  } else if (!window.HTMLScriptElement.supports || !HTMLScriptElement.supports('importmap')) {
    explain('这个浏览器太旧了。请更新系统，或者换一个新一点的浏览器。');
  }
  function onError() { explain('游戏没有载入完整。请刷新试试，还不行就换一个浏览器。'); }
  window.addEventListener('error', onError, true); // 文件没载入的消息不会往上传，要在路上拦
  window.addEventListener('unhandledrejection', onError);
})();
