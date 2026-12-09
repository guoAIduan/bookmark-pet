/* 书签小宠 · Canvas 渲染与交互（零依赖） */
(function () {
  'use strict';

  var W = 154, H = 232;
  var canvas = document.getElementById('pet');
  var ctx = canvas.getContext('2d');
  var bubble = document.getElementById('bubble');
  var dropHint = document.getElementById('dropHint');

  // canvas 位图 = 逻辑尺寸 × DPR，否则 150% 缩放屏必模糊
  var dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  var state = {
    hover: false,
    dragging: false,
    pressX: 0,
    pressY: 0,
    moved: false,
    bubbleTimer: null
  };

  var bubbleUntil = 0;

  function say(text, duration, isQuote) {
    bubble.textContent = String(text || '');
    bubble.classList.toggle('quote', !!isQuote);
    bubble.classList.remove('hidden');
    var ms = duration || 2800;
    bubbleUntil = Date.now() + ms;
    if (state.bubbleTimer) clearTimeout(state.bubbleTimer);
    state.bubbleTimer = setTimeout(function () { bubble.classList.add('hidden'); }, ms);
  }

  // 视频抽帧序列（透明底）循环播放；静态图作为加载前的占位回退
  var IMG_W = 154, IMG_H = 140, IMG_TOP = 88;
  var FRAMES = [];
  var frameMeta = null;
  var startClock = 0;
  var petImage = new Image();
  var imageReady = false;
  petImage.onload = function () { imageReady = true; };
  petImage.onerror = function () { imageReady = false; };
  petImage.src = '../assets/pet.png';

  // 休息态帧序列（睡觉视频）
  var REST_FRAMES = [];
  var restMeta = null;
  var restClock = 0;

  function loadVariant(variant) {
    return window.petAPI.getFrameMeta(variant).then(function (res) {
      if (!res.ok || !res.data || !res.data.count) return null;
      var list = [];
      var dir = variant === 'rest' ? '../assets/frames-rest/' : '../assets/frames/';
      for (var i = 0; i < res.data.count; i++) {
        var img = new Image();
        img.src = dir + 'frame-' + String(i).padStart(3, '0') + '.png';
        list.push(img);
      }
      return { meta: res.data, list: list };
    }).catch(function () { return null; });
  }

  function loadFrames() {
    if (!window.petAPI) return;
    loadVariant('idle').then(function (r) {
      if (r) { frameMeta = r.meta; FRAMES = r.list; }
    });
    loadVariant('rest').then(function (r) {
      if (r) { restMeta = r.meta; REST_FRAMES = r.list; }
    });
  }

  function pickFrame(list, meta, clock, now) {
    if (!meta || !list.length) return null;
    var idx = Math.floor(((now - clock) / 1000) * meta.fps) % meta.count;
    if (idx < 0) idx = 0;
    var img = list[idx];
    return (img && img.complete && img.naturalWidth) ? img : null;
  }

  function currentFrame(now) {
    if (!frameMeta || !FRAMES.length) return null;
    if (!startClock) startClock = now;
    return pickFrame(FRAMES, frameMeta, startClock, now);
  }

  // ---------- 状态机：待机 ↔ 休息（无操作超时） ----------
  var MODE_IDLE = 'idle', MODE_REST = 'rest';
  // 40 秒无操作进入休息态；?rest=毫秒 可用于截图/自测时缩短等待
  var REST_AFTER = 40000;
  var qRest = /[?&]rest=(\d+)/.exec(location.search);
  if (qRest) REST_AFTER = Math.max(200, Number(qRest[1]) || REST_AFTER);
  var mode = MODE_IDLE;
  var lastActive = Date.now();
  var fade = { from: null, at: 0, dur: 280 };

  function hasRest() { return !!(restMeta && REST_FRAMES.length); }

  function enterRest() {
    if (mode === MODE_REST || !hasRest()) return;
    fade.from = currentFrame(performance.now()) || (imageReady ? petImage : null);
    fade.at = performance.now();
    mode = MODE_REST;
    restClock = performance.now();
    if (Date.now() >= bubbleUntil - 200) say('Zzz…', 2200);
  }

  function wakeUp() {
    lastActive = Date.now();
    if (mode !== MODE_REST) return;
    fade.from = pickFrame(REST_FRAMES, restMeta, restClock, performance.now());
    fade.at = performance.now();
    mode = MODE_IDLE;
    startClock = performance.now();
  }

  function touch() { wakeUp(); }

  function hit(x, y) {
    // 与素材主体匹配的椭圆命中区（顶部留给气泡）
    var dx = (x - W / 2) / 56;
    var dy = (y - (IMG_TOP + IMG_H / 2)) / 69;
    return dx * dx + dy * dy <= 1;
  }

  function draw(now) {
    var t = now || 0;

    // 无操作超时 -> 休息态（拖拽时不睡）
    if (mode === MODE_IDLE && hasRest() && !state.dragging && Date.now() - lastActive > REST_AFTER) {
      enterRest();
    }

    ctx.clearRect(0, 0, W, H);
    var img = mode === MODE_REST
      ? pickFrame(REST_FRAMES, restMeta, restClock, t)
      : currentFrame(t);
    if (!img && imageReady) img = petImage;

    if (img || fade.from) {
      // 视频自带呼吸，这里只做轻微倾斜与悬停放大，避免叠加变形；睡觉时保持静止
      var tilt = state.dragging ? -0.07 : (mode === MODE_REST ? 0 : Math.sin(t / 1700) * 0.008);
      ctx.save();
      ctx.translate(W / 2, IMG_TOP + IMG_H / 2);
      ctx.rotate(tilt);
      if (state.hover && !state.dragging && mode !== MODE_REST) ctx.scale(1.025, 1.025);

      if (fade.from && t - fade.at < fade.dur) {
        // 待机↔休息的交叉淡入，避免姿态硬切
        var k = Math.max(0, Math.min(1, (t - fade.at) / fade.dur));
        ctx.globalAlpha = 1 - k;
        ctx.drawImage(fade.from, -IMG_W / 2, -IMG_H / 2, IMG_W, IMG_H);
        if (img) {
          ctx.globalAlpha = k;
          ctx.drawImage(img, -IMG_W / 2, -IMG_H / 2, IMG_W, IMG_H);
        }
        ctx.globalAlpha = 1;
        if (k >= 1) fade.from = null;
      } else if (img) {
        ctx.drawImage(img, -IMG_W / 2, -IMG_H / 2, IMG_W, IMG_H);
      }
      ctx.restore();

      // 悬停时的小星光（睡着时不撒）
      if (state.hover && !state.dragging && mode !== MODE_REST) {
        var a = 0.45 + Math.sin(t / 260) * 0.3;
        ctx.fillStyle = 'rgba(255, 255, 255, ' + a.toFixed(3) + ')';
        ctx.beginPath(); ctx.arc(24, 128, 3.2, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(132, 150, 2.4, 0, Math.PI * 2); ctx.fill();
      }
    }
    requestAnimationFrame(draw);
  }

  // ---------- 鼠标：边沿触发点击穿透 + 拖拽 ----------
  var lastHover = false;
  function setHover(inside) {
    if (inside === lastHover) return;
    lastHover = inside;
    state.hover = inside;
    document.body.classList.toggle('over', inside);
    if (window.petAPI) window.petAPI.hover(inside).catch(function () {});
  }

  window.addEventListener('mousemove', function (e) {
    if (state.dragging && (Math.abs(e.clientX - state.pressX) > 5 || Math.abs(e.clientY - state.pressY) > 5)) {
      state.moved = true;
    }
    var inside = hit(e.clientX, e.clientY);
    if (inside) touch();
    setHover(inside);
  });
  window.addEventListener('mouseleave', function () { setHover(false); });

  window.addEventListener('mousedown', function (e) {
    if (e.button !== 0 || !hit(e.clientX, e.clientY)) return;
    touch();
    state.pressX = e.clientX;
    state.pressY = e.clientY;
    state.moved = false;
    state.dragging = true;
    document.body.classList.add('dragging');
    if (window.petAPI) window.petAPI.dragStart(e.clientX, e.clientY).catch(function () {});
  });

  window.addEventListener('mouseup', function () {
    if (!state.dragging) return;
    state.dragging = false;
    document.body.classList.remove('dragging');
    if (window.petAPI) window.petAPI.dragEnd().catch(function () {});
  });

  window.addEventListener('dblclick', function (e) {
    if (!hit(e.clientX, e.clientY) || state.moved) return;
    touch();
    say('找哪个网站？');
    if (window.petAPI) window.petAPI.openPanel('search').catch(function () {});
  });

  window.addEventListener('contextmenu', function (e) {
    e.preventDefault();
    if (!hit(e.clientX, e.clientY)) return;
    touch();
    say('管理我的标签');
    if (window.petAPI) window.petAPI.openPanel('manage').catch(function () {});
  });

  // ---------- 拖拽投放：网址文本 / 浏览器书签 HTML ----------
  document.addEventListener('dragenter', function (e) {
    e.preventDefault();
    touch();
    dropHint.classList.remove('hidden');
  });
  document.addEventListener('dragover', function (e) {
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  });
  document.addEventListener('dragleave', function (e) {
    if (!e.relatedTarget) dropHint.classList.add('hidden');
  });
  document.addEventListener('drop', function (e) {
    e.preventDefault();
    touch();
    dropHint.classList.add('hidden');
    if (!window.petAPI) return;

    var files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length) {
      var file = files[0];
      if (/\.html?$/i.test(file.name || '')) {
        window.petAPI.importHtml(file.path).then(function (res) {
          say(res.ok
            ? ('导入完成：新增 ' + res.data.added + ' 个标签')
            : ('导入失败：' + res.error));
        }).catch(function () { say('导入失败'); });
      } else {
        say('把书签 HTML 文件拖给我吧');
      }
      return;
    }

    var dt = e.dataTransfer;
    var text = (dt && (dt.getData('text/uri-list') || dt.getData('text/plain'))) || '';
    text = String(text).split(/\r?\n/)[0].trim();
    if (/^https?:\/\//i.test(text)) {
      say('收到，正在抓取网页关键词…');
      window.petAPI.add({ url: text, source: 'drag', fetchKeywords: true }).then(function (res) {
        if (!res.ok) return say('收藏失败：' + res.error);
        say(res.data.duplicate ? '这个标签已经收藏过啦' : ('已收藏到「' + res.data.category.name + '」，正在识别关键词…'));
      }).catch(function () { say('收藏失败'); });
    } else {
      say('把网址或书签 HTML 拖给我吧');
    }
  });

  // ---------- 金句：不定时随机从金句库弹出 ----------
  var QUOTES = [];
  var lastQuote = -1;
  var quoteTimer = null;

  function loadQuotes() {
    if (!window.petAPI) return;
    window.petAPI.getQuotes().then(function (res) {
      if (res.ok && Array.isArray(res.data)) QUOTES = res.data;
    }).catch(function () { /* 没有金句库就静默 */ });
  }

  function showQuote() {
    if (!QUOTES.length) return;
    var i = Math.floor(Math.random() * QUOTES.length);
    if (QUOTES.length > 1 && i === lastQuote) i = (i + 1) % QUOTES.length;
    lastQuote = i;
    say(QUOTES[i], 5200, true);
  }

  function scheduleQuote(delay) {
    if (quoteTimer) clearTimeout(quoteTimer);
    quoteTimer = setTimeout(function () {
      // 拖拽中或操作提示正在显示时，让路并稍后重试
      if (state.dragging || Date.now() < bubbleUntil - 200) {
        scheduleQuote(4500);
        return;
      }
      showQuote();
      scheduleQuote(28000 + Math.random() * 32000);
    }, delay);
  }

  if (window.petAPI) {
    window.petAPI.ready().catch(function () {});
    window.petAPI.on('pet:say', function (text) { say(text); });
  }

  loadFrames();
  loadQuotes();
  scheduleQuote(7000 + Math.random() * 4000);

  requestAnimationFrame(draw);
  setTimeout(function () { say('双击搜索 · 右键管理'); }, 700);
})();
