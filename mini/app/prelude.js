// mini 版注入脚本：在页面脚本之前运行，提供与 Electron 版一致的 window.petAPI
// 依赖宿主（main.ps1）注入 shared/*.js 与 electron 桩，业务逻辑全部在这里复用原实现
(function () {
  'use strict';

  /* ---------- 1. 极简 CommonJS 兼容层 ---------- */
  // 宿主会先注入 __miniModules（shared/*.js 的包装），这里只负责实例化
  var factories = window.__miniModules || {};
  var cache = {};
  window.__miniDefine = function (name, factory) { factories[name] = factory; };
  function requireModule(name) {
    name = String(name || '').replace(/^\.\//, '');
    if (cache[name]) return cache[name].exports;
    var f = factories[name];
    if (!f) throw new Error('module not found: ' + name);
    var m = { exports: {} };
    cache[name] = m;
    f(m, m.exports, requireModule);
    return m.exports;
  }

  /* ---------- 2. 与宿主通信 ---------- */
  var seq = 0;
  var pending = {};
  var listeners = {};
  var hasHost = !!(window.chrome && window.chrome.webview && window.chrome.webview.postMessage);

  function post(obj) {
    if (!hasHost) return;
    try { window.chrome.webview.postMessage(JSON.stringify(obj)); }
    catch (e) { console.error('[mini] post failed', e); }
  }

  function hostCall(method, payload) {
    return new Promise(function (resolve, reject) {
      if (!hasHost) { reject(new Error('宿主不可用')); return; }
      var id = 'c' + (++seq);
      pending[id] = { resolve: resolve, reject: reject };
      post({ kind: 'call', id: id, method: method, payload: payload || null });
      setTimeout(function () {
        if (pending[id]) { delete pending[id]; reject(new Error('请求超时')); }
      }, 30000);
    });
  }

  function dispatch(name, payload) {
    var arr = listeners[name] || [];
    for (var i = 0; i < arr.length; i++) {
      try { arr[i](payload); } catch (e) { console.error('[mini] listener ' + name, e); }
    }
  }

  if (hasHost) {
    window.chrome.webview.addEventListener('message', function (ev) {
      var msg = ev.data;
      if (typeof msg === 'string') { try { msg = JSON.parse(msg); } catch (e) { return; } }
      if (!msg || !msg.kind) return;
      if (msg.kind === 'reply') {
        var p = pending[msg.id];
        if (!p) return;
        delete pending[msg.id];
        if (msg.ok) p.resolve(msg.data);
        else p.reject(new Error(msg.error || '宿主错误'));
      } else if (msg.kind === 'event') {
        dispatch(msg.name, msg.payload);
      }
    });
  }

  /* ---------- 3. electron.net 桩：抓网页走宿主 ---------- */
  window.__miniDefine('electron', function (module) {
    module.exports = {
      net: {
        fetch: function (url, opts) {
          var signal = opts && opts.signal;
          var base = hostCall('http.fetch', { url: String(url) }).then(function (r) {
            return {
              ok: r.status >= 200 && r.status < 400,
              status: r.status,
              url: r.finalUrl || String(url),
              headers: {
                get: function (k) {
                  return String(k).toLowerCase() === 'content-type' ? (r.contentType || '') : '';
                }
              },
              text: function () { return Promise.resolve(r.body || ''); }
            };
          });
          if (!signal) return base;
          return new Promise(function (resolve, reject) {
            var settled = false;
            signal.addEventListener('abort', function () {
              if (settled) return;
              settled = true;
              var err = new Error('aborted');
              err.name = 'AbortError';
              reject(err);
            });
            base.then(function (v) {
              if (settled) return;
              settled = true; resolve(v);
            }, function (e) {
              if (settled) return;
              settled = true; reject(e);
            });
          });
        }
      }
    };
  });

  /* ---------- 4. 复用共享模块 ---------- */
  var urlUtil = requireModule('url-util');
  var classifier = requireModule('classifier');
  var htmlUtil = requireModule('bookmark-html');
  var fetcher = requireModule('keyword-fetcher');

  var normalizeUrl = urlUtil.normalizeUrl, hostOf = urlUtil.hostOf, baseDomain = urlUtil.baseDomain;
  var dedupeKey = urlUtil.dedupeKey, titleFromUrl = urlUtil.titleFromUrl, colorFromUrl = urlUtil.colorFromUrl;
  var classify = classifier.classify, buildTags = classifier.buildTags, publicCategories = classifier.publicCategories;
  var parseHtml = htmlUtil.parseHtml, serializeHtml = htmlUtil.serializeHtml;
  var fetchPageKeywords = fetcher.fetchPageKeywords;

  /* ---------- 5. 数据层（移植自 Electron 版 main.js） ---------- */
  var SEEDS = [
    ['GitHub', 'https://github.com/'],
    ['掘金', 'https://juejin.cn/'],
    ['MDN Web Docs', 'https://developer.mozilla.org/zh-CN/'],
    ['DeepSeek', 'https://www.deepseek.com/'],
    ['Figma', 'https://www.figma.com/'],
    ['腾讯文档', 'https://docs.qq.com/'],
    ['哔哩哔哩', 'https://www.bilibili.com/'],
    ['知乎', 'https://www.zhihu.com/'],
    ['淘宝', 'https://www.taobao.com/'],
    ['京东', 'https://www.jd.com/'],
    ['雪球', 'https://xueqiu.com/'],
    ['12306', 'https://www.12306.cn/']
  ];

  var data = { version: 1, bookmarks: [], rules: {} };
  var settings = { alwaysOnTop: true };
  var loadPromise = null;

  function uuid() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
      var r = Math.random() * 16 | 0;
      var v = c === 'x' ? r : ((r & 3) | 8);
      return v.toString(16);
    });
  }

  function save() {
    return hostCall('data.save', { json: JSON.stringify(data) }).catch(function (e) {
      console.error('[mini] save failed', e);
    });
  }
  function saveSettings() {
    return hostCall('settings.save', { settings: settings }).catch(function () {});
  }

  function seedIfEmpty() {
    if (data.bookmarks.length) return;
    for (var i = 0; i < SEEDS.length; i++) {
      var item = { url: SEEDS[i][1], title: SEEDS[i][0], folderPath: '', createdAt: Date.now() };
      var cat = classify(item, data.rules);
      data.bookmarks.push({
        id: uuid(), url: item.url, title: item.title, folderPath: '', createdAt: Date.now(),
        visits: 0, lastVisited: null, source: 'seed',
        category: cat.id, categoryName: cat.name, categoryReason: cat.reason, categoryConfidence: cat.confidence,
        tags: buildTags(item, cat), color: colorFromUrl(item.url), manualCategory: false
      });
    }
    save();
  }

  function ensureLoaded() {
    if (loadPromise) return loadPromise;
    loadPromise = hostCall('data.load').then(function (res) {
      var b = {}, c = {};
      try { b = JSON.parse((res && res.bookmarksText) || '{}') || {}; } catch (e) { b = {}; }
      try { c = JSON.parse((res && res.configText) || '{}') || {}; } catch (e) { c = {}; }
      data.bookmarks = b.bookmarks || [];
      data.rules = b.rules || {};
      settings = Object.assign({ alwaysOnTop: true }, c.settings || {});
      seedIfEmpty();
      return res;
    }).catch(function (e) {
      console.error('[mini] load failed', e);
      seedIfEmpty();
    });
    return loadPromise;
  }

  function findCategory(id) {
    var all = publicCategories();
    for (var i = 0; i < all.length; i++) if (all[i].id === id) return all[i];
    for (var j = 0; j < all.length; j++) if (all[j].id === 'other') return all[j];
    return { id: 'other', name: '其他', color: '#9aa0b5' };
  }

  function findBookmark(id) {
    for (var i = 0; i < data.bookmarks.length; i++) if (data.bookmarks[i].id === id) return data.bookmarks[i];
    return null;
  }

  function learnRule(url, catId) {
    var base = baseDomain(hostOf(url));
    if (!base || base.split('.').length < 2) return;
    data.rules[base] = catId;
  }

  function addBookmark(payload) {
    var url = normalizeUrl(payload && payload.url);
    if (!url) throw new Error('这不是有效的网址（支持 example.com 或 https://...）');

    var key = dedupeKey(url);
    for (var i = 0; i < data.bookmarks.length; i++) {
      if (dedupeKey(data.bookmarks[i].url) === key) {
        var existing = data.bookmarks[i];
        existing.visits = (existing.visits || 0) + 1;
        existing.lastVisited = Date.now();
        save();
        return { bookmark: existing, duplicate: true };
      }
    }

    var item = {
      url: url,
      title: String((payload && payload.title) || '').trim() || titleFromUrl(url),
      folderPath: String((payload && payload.folderPath) || ''),
      createdAt: Number((payload && payload.createdAt) || Date.now()) || Date.now()
    };
    var cat = classify(item, data.rules);
    var bookmark = {
      id: uuid(), url: item.url, title: item.title, folderPath: item.folderPath, createdAt: item.createdAt,
      visits: 0, lastVisited: null,
      source: String((payload && payload.source) || 'manual'),
      category: cat.id, categoryName: cat.name, categoryReason: cat.reason, categoryConfidence: cat.confidence,
      tags: (payload && Array.isArray(payload.tags) && payload.tags.length) ? payload.tags.slice(0, 8) : buildTags(item, cat),
      color: colorFromUrl(url), manualCategory: false
    };
    data.bookmarks.unshift(bookmark);
    save();
    return { bookmark: bookmark, duplicate: false, category: cat };
  }

  function updateBookmark(id, patch) {
    var b = findBookmark(id);
    if (!b) throw new Error('找不到这个书签');
    if (patch.title !== undefined) b.title = String(patch.title || '').trim() || b.title;
    if (patch.url !== undefined) {
      var url = normalizeUrl(patch.url);
      if (!url) throw new Error('网址无效');
      b.url = url;
      b.color = colorFromUrl(url);
    }
    if (patch.tags !== undefined) b.tags = Array.isArray(patch.tags) ? patch.tags.slice(0, 8) : [];
    if (patch.category !== undefined && patch.category !== b.category) {
      b.category = patch.category;
      b.categoryName = findCategory(patch.category).name;
      b.categoryReason = '你手动指定';
      b.categoryConfidence = '高';
      b.manualCategory = true;
      learnRule(b.url, patch.category);
    }
    save();
    return b;
  }

  function deleteBookmark(id) {
    var before = data.bookmarks.length;
    data.bookmarks = data.bookmarks.filter(function (b) { return b.id !== id; });
    if (data.bookmarks.length === before) throw new Error('找不到这个书签');
    save();
    return { ok: true };
  }

  function notifyAnalysis(b) {
    var payload = {
      id: b.id, category: b.category, categoryName: b.categoryName,
      reason: b.categoryReason, keywords: b.keywords || []
    };
    dispatch('bookmark:analyzed', payload);
    hostCall('pet.say', { text: '识别为「' + b.categoryName + '」· ' + String(b.title).slice(0, 12) }).catch(function () {});
  }

  function analyzeBookmark(bookmark) {
    if (!bookmark || !bookmark.url) return Promise.resolve(null);
    return fetchPageKeywords(bookmark.url).then(function (result) {
      var b = findBookmark(bookmark.id);
      if (!b) return null;
      if (result.ok && result.keywords && result.keywords.length) {
        b.keywords = result.keywords;
        b.description = result.description;
        if (result.title && (!b.title || b.title === titleFromUrl(b.url))) b.title = result.title;
        var cat = classify({
          url: b.url, title: b.title, keywords: b.keywords,
          pageText: result.text, folderPath: b.folderPath
        }, data.rules);
        b.category = cat.id;
        b.categoryName = cat.name;
        b.categoryReason = cat.id === 'other' ? '网页关键词无法判断' : ('网页关键词：' + cat.reason);
        b.categoryConfidence = cat.confidence;
        var merged = (b.tags || []).slice();
        result.keywords.slice(0, 4).forEach(function (k) {
          if (merged.indexOf(k) === -1) merged.push(k);
        });
        b.tags = merged.slice(0, 8);
      } else if (b.categoryConfidence === '低' && b.category !== 'other') {
        b.category = 'other';
        b.categoryName = '其他';
        b.categoryReason = '无法判断，已归入其他';
      }
      save();
      notifyAnalysis(b);
      return b;
    });
  }

  function analyzeInBackground(list) {
    var cursor = 0;
    var workers = [];
    var n = Math.min(3, list.length);
    for (var i = 0; i < n; i++) {
      workers.push((function () {
        var chain = Promise.resolve();
        return chain.then(function loop() {
          if (cursor >= list.length) return null;
          var item = list[cursor++];
          return analyzeBookmark(item).catch(function (e) {
            console.error('[mini] analyze ' + (item && item.url), e);
          }).then(loop);
        });
      })());
    }
    return Promise.all(workers);
  }

  function importText(text, name) {
    var items = parseHtml(String(text || ''));
    var added = 0, skipped = 0, fresh = [];
    for (var i = 0; i < items.length; i++) {
      var result = addBookmark(Object.assign({ source: 'import' }, items[i]));
      if (result.duplicate) skipped++;
      else { added++; fresh.push(result.bookmark); }
    }
    save();
    if (fresh.length) analyzeInBackground(fresh.slice(0, 60));
    return { total: items.length, added: added, skipped: skipped, name: name || '' };
  }

  /* ---------- 6. 宠物事件（宿主投递） ---------- */
  listeners['pet:add'] = [function (payload) {
    ensureLoaded().then(function () {
      try {
        var r = addBookmark({ url: payload && payload.url, title: payload && payload.title, source: 'drag', fetchKeywords: true });
        var text = r.duplicate ? '这个标签已经收藏过啦' : ('已收藏到「' + (r.category ? r.category.name : r.bookmark.categoryName) + '」');
        hostCall('pet.say', { text: text }).catch(function () {});
        dispatch('bookmark:analyzed', { id: r.bookmark.id });
        if (!r.duplicate) analyzeInBackground([r.bookmark]);
      } catch (e) {
        hostCall('pet.say', { text: '收藏失败：' + ((e && e.message) || e) }).catch(function () {});
      }
    });
  }];

  listeners['pet:import'] = [function (payload) {
    ensureLoaded().then(function () {
      var sum = importText(payload && payload.text, payload && payload.name);
      hostCall('pet.say', { text: '导入完成：新增 ' + sum.added + ' 个标签' }).catch(function () {});
      dispatch('bookmark:analyzed', {});
    });
  }];

  /* ---------- 7. petAPI ---------- */
  function ok(v) { return { ok: true, data: v === undefined ? null : v }; }
  function fail(e) { return { ok: false, error: String((e && e.message) || e) }; }
  function wrap(fn) {
    try {
      var r = fn();
      if (r && typeof r.then === 'function') return r.then(ok, fail);
      return Promise.resolve(ok(r));
    } catch (e) {
      return Promise.resolve(fail(e));
    }
  }

  window.petAPI = {
    isMac: false,
    on: function (name, listener) {
      (listeners[name] = listeners[name] || []).push(listener);
      return function () {
        listeners[name] = (listeners[name] || []).filter(function (f) { return f !== listener; });
      };
    },
    invoke: function (channel, payload) {
      return hostCall('raw.call', { channel: channel, payload: payload })
        .then(function (v) { return { ok: true, data: v }; }, fail);
    },
    ready: function () { return Promise.resolve(ok(true)); },
    panelReady: function () { return Promise.resolve(ok(true)); },
    hover: function () { return Promise.resolve(ok(true)); },
    dragStart: function () { return Promise.resolve(ok(true)); },
    dragEnd: function () { return Promise.resolve(ok(true)); },
    load: function () {
      return ensureLoaded().then(function () {
        saveSettings();
        return ok({
          bookmarks: data.bookmarks,
          rules: data.rules,
          categories: publicCategories(),
          settings: settings
        });
      }, fail);
    },
    getSettings: function () { return Promise.resolve(ok(settings)); },
    setSettings: function (patch) {
      return wrap(function () {
        if (patch && 'alwaysOnTop' in patch) {
          settings.alwaysOnTop = !!patch.alwaysOnTop;
          hostCall('window.setTopmost', { value: settings.alwaysOnTop }).catch(function () {});
        }
        saveSettings();
        return settings;
      });
    },
    getQuotes: function () {
      return hostCall('quotes.read').then(ok, fail);
    },
    getFrameMeta: function () {
      return hostCall('frames.meta').then(ok, fail);
    },
    add: function (payload) {
      return wrap(function () {
        return ensureLoaded().then(function () {
          var r = addBookmark(payload);
          if (!r.duplicate && payload && payload.fetchKeywords) analyzeInBackground([r.bookmark]);
          return { bookmark: r.bookmark, duplicate: r.duplicate, category: r.category };
        });
      });
    },
    analyze: function (id) {
      return wrap(function () {
        return ensureLoaded().then(function () {
          var b = findBookmark(id);
          if (!b) throw new Error('找不到这个书签');
          return analyzeBookmark(b);
        });
      });
    },
    analyzeAll: function () {
      return wrap(function () {
        return ensureLoaded().then(function () {
          var list = data.bookmarks.slice(0, 100);
          analyzeInBackground(list);
          return { queued: list.length };
        });
      });
    },
    update: function (id, patch) {
      return wrap(function () {
        return ensureLoaded().then(function () { return updateBookmark(id, patch || {}); });
      });
    },
    remove: function (id) {
      return wrap(function () {
        return ensureLoaded().then(function () { return deleteBookmark(id); });
      });
    },
    open: function (id) {
      return wrap(function () {
        return ensureLoaded().then(function () {
          var b = findBookmark(id);
          if (!b) throw new Error('找不到这个书签');
          b.visits = (b.visits || 0) + 1;
          b.lastVisited = Date.now();
          save();
          return hostCall('shell.open', { url: b.url }).then(function () { return { url: b.url }; });
        });
      });
    },
    importPicker: function () { return window.petAPI.importPick(); },
    importPick: function () {
      return wrap(function () {
        return ensureLoaded().then(function () {
          return hostCall('dialog.openHtml').then(function (r) {
            if (!r || r.canceled) return { canceled: true };
            var sum = importText(r.text, r.name);
            hostCall('pet.say', { text: '导入完成：新增 ' + sum.added + ' 个标签' }).catch(function () {});
            return sum;
          });
        });
      });
    },
    importHtml: function (filePath) {
      return wrap(function () {
        return ensureLoaded().then(function () {
          return hostCall('file.readText', { path: filePath }).then(function (r) {
            return importText(r.text, r.name);
          });
        });
      });
    },
    exportPick: function () {
      return wrap(function () {
        return ensureLoaded().then(function () {
          var html = serializeHtml(data.bookmarks.map(function (b) {
            return Object.assign({}, b, { categoryName: b.categoryName || findCategory(b.category).name });
          }));
          return hostCall('dialog.saveHtml', { html: html, count: data.bookmarks.length }).then(function (r) {
            return r || { canceled: true };
          });
        });
      });
    },
    openPanel: function (mode) {
      return hostCall('panel.open', { mode: mode === 'manage' ? 'manage' : 'search' }).then(ok, fail);
    },
    closePanel: function () {
      return hostCall('panel.close').then(ok, fail);
    },
    quit: function () {
      return hostCall('app.quit').then(ok, fail);
    }
  };

  // 提前加载数据，避免宠物首次投递时阻塞
  ensureLoaded();
})();
