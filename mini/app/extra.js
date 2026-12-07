// mini 版附加脚本：在 prelude 之后、panel.js 之前注入
// 负责：去掉圆角（由窗口 Region 裁剪）、顶栏拖动、托盘/烟测事件、搜索框聚焦
(function () {
  'use strict';
  var api = window.petAPI;

  function whenReady(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  }

  whenReady(function () {
    // 窗口已经是圆角（Region 裁剪），页面内不再重复圆角与阴影
    var style = document.createElement('style');
    style.textContent = '.app{border-radius:0 !important;box-shadow:none !important;border:none !important;}';
    document.head.appendChild(style);

    // 顶栏拖动窗口：WebView2 不支持 -webkit-app-region，这里自己发消息
    var bar = document.querySelector('.topbar');
    if (bar && window.chrome && window.chrome.webview) {
      var dragging = false;
      var lastX = 0, lastY = 0;
      var raf = 0;
      function flush() {
        raf = 0;
        if (!dragging) return;
        window.chrome.webview.postMessage(JSON.stringify({
          kind: 'call', id: 'drag' + Date.now(), method: 'panel.dragMove',
          payload: { sx: lastX, sy: lastY }
        }));
      }
      bar.addEventListener('pointerdown', function (e) {
        if (e.button !== 0) return;
        var t = e.target;
        if (t && t.closest && t.closest('button, input, select, .tabs')) return;
        dragging = true;
        lastX = e.screenX;
        lastY = e.screenY;
        try { bar.setPointerCapture(e.pointerId); } catch (err) { }
        window.chrome.webview.postMessage(JSON.stringify({
          kind: 'call', id: 'dragstart' + Date.now(), method: 'panel.dragStart',
          payload: { sx: e.screenX, sy: e.screenY }
        }));
      });
      window.addEventListener('pointermove', function (e) {
        if (!dragging) return;
        lastX = e.screenX;
        lastY = e.screenY;
        if (!raf) raf = window.requestAnimationFrame(flush);
      });
      window.addEventListener('pointerup', function () {
        dragging = false;
        if (raf) { window.cancelAnimationFrame(raf); raf = 0; }
      });
    }

    // 搜索模式自动聚焦输入框
    if (api && api.on) {
      api.on('panel:mode', function (mode) {
        if (mode === 'search') {
          var input = document.getElementById('searchInput');
          if (input) { try { input.focus(); input.select(); } catch (e) { } }
        }
      });
    }
  });

  // 托盘 / 右键菜单转发过来的动作
  if (api && api.on) {
    api.on('pet:importPick', function () { api.importPick(); });
    api.on('pet:exportPick', function () { api.exportPick(); });
    api.on('smoke:add', function (payload) {
      api.add({ url: (payload && payload.url) || 'https://www.figma.com/smoke-test', source: 'smoke', fetchKeywords: true });
    });
  }
})();
