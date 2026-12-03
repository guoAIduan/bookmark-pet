/* 书签小宠 · 搜索 / 管理面板（零依赖） */
(function () {
  'use strict';

  var ALIASES = {
    design: '设计', dev: '开发', ai: 'ai', work: '办公', learn: '学习',
    video: '视频', game: '游戏', social: '社交', news: '新闻',
    shop: '购物', finance: '理财', travel: '出行'
  };

  var state = {
    mode: 'search',
    bookmarks: [],
    categories: [],
    rules: {},
    query: '',
    filterCat: 'all',
    selected: 0,
    flat: [],
    editingId: null
  };

  var els = {
    searchView: document.getElementById('searchView'),
    manageView: document.getElementById('manageView'),
    searchInput: document.getElementById('searchInput'),
    searchCount: document.getElementById('searchCount'),
    filterChips: document.getElementById('filterChips'),
    results: document.getElementById('results'),
    categoryList: document.getElementById('categoryList'),
    manageList: document.getElementById('manageList'),
    manageHint: document.getElementById('manageHint'),
    addForm: document.getElementById('addForm'),
    newTitle: document.getElementById('newTitle'),
    newUrl: document.getElementById('newUrl'),
    newTags: document.getElementById('newTags'),
    newCategory: document.getElementById('newCategory'),
    analyzeAllBtn: document.getElementById('analyzeAllBtn'),
    importBtn: document.getElementById('importBtn'),
    exportBtn: document.getElementById('exportBtn'),
    alwaysOnTopChk: document.getElementById('alwaysOnTopChk'),
    closeBtn: document.getElementById('closeBtn'),
    tabs: Array.prototype.slice.call(document.querySelectorAll('.tab'))
  };

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function hint(text) { els.manageHint.textContent = String(text || ''); }

  async function refresh() {
    if (!window.petAPI) return;
    var res = await window.petAPI.load();
    if (!res.ok) { hint('加载失败：' + res.error); return; }
    state.bookmarks = res.data.bookmarks || [];
    state.categories = res.data.categories || [];
    state.rules = res.data.rules || {};
    if (res.data.settings) els.alwaysOnTopChk.checked = res.data.settings.alwaysOnTop !== false;
    var selectedCat = els.newCategory.value || 'auto';
    els.newCategory.innerHTML = '<option value="auto">自动分类</option>' + state.categories.map(function (c) {
      return '<option value="' + escapeHtml(c.id) + '">' + escapeHtml(c.name) + '</option>';
    }).join('');
    els.newCategory.value = selectedCat;
    renderChips();
    renderSearch();
    renderManage();
  }

  // ---------- 搜索排名 ----------
  function splitTerms(query) {
    return String(query || '').toLowerCase().trim().split(/\s+/).filter(Boolean);
  }

  function scoreBookmark(b, terms) {
    var title = (b.title || '').toLowerCase();
    var url = (b.url || '').toLowerCase();
    var tags = (b.tags || []).join(' ').toLowerCase();
    var cat = (b.categoryName || '').toLowerCase();
    var total = 0;

    for (var i = 0; i < terms.length; i++) {
      var t = terms[i];
      var variants = ALIASES[t] ? [t, ALIASES[t]] : [t];
      var best = 0;
      for (var v = 0; v < variants.length; v++) {
        var x = variants[v];
        var s = 0;
        if (title === x) s = 140;
        else if (title.indexOf(x) >= 0) s = 95;
        if (url.indexOf(x) >= 0) s = Math.max(s, 60);
        if (tags.indexOf(x) >= 0) s = Math.max(s, 50);
        if (cat.indexOf(x) >= 0) s = Math.max(s, 45);
        if (!s) {
          var short = x.length > 3 ? x.slice(0, x.length - 1) : x;
          if (title.indexOf(short) >= 0) s = 20;
          else if (url.indexOf(short) >= 0) s = 12;
        }
        best = Math.max(best, s);
      }
      if (!best) return -1;
      total += best;
    }

    total += Math.min((b.visits || 0) * 3, 30);
    if (b.lastVisited && Date.now() - b.lastVisited < 7 * 86400000) total += 10;
    return total;
  }

  function faviconHtml(b) {
    var ch = (b.title || '?').trim().charAt(0).toUpperCase() || '?';
    return '<span class="favicon" style="background:' + escapeHtml(b.color || '#6C7BF5') + '">' + escapeHtml(ch) + '</span>';
  }

  function tagsHtml(b) {
    return (b.tags || []).slice(0, 2).map(function (t) {
      return '<span class="tag">' + escapeHtml(t) + '</span>';
    }).join('');
  }

  function renderChips() {
    var counts = {};
    state.bookmarks.forEach(function (b) { counts[b.category] = (counts[b.category] || 0) + 1; });
    var html = '<button class="chip' + (state.filterCat === 'all' ? ' active' : '') + '" data-cat="all">全部 ' + state.bookmarks.length + '</button>';
    state.categories.forEach(function (c) {
      if (!counts[c.id]) return;
      html += '<button class="chip' + (state.filterCat === c.id ? ' active' : '') + '" data-cat="' + escapeHtml(c.id) + '">' +
        escapeHtml(c.name) + ' ' + counts[c.id] + '</button>';
    });
    els.filterChips.innerHTML = html;
  }

  function renderSearch() {
    var terms = splitTerms(state.query);
    var list = state.bookmarks.map(function (b) {
      return { b: b, s: scoreBookmark(b, terms) };
    }).filter(function (x) { return x.s >= 0; });

    if (state.filterCat !== 'all') {
      list = list.filter(function (x) { return x.b.category === state.filterCat; });
    }
    list.sort(function (a, b) {
      return b.s - a.s || (b.b.lastVisited || 0) - (a.b.lastVisited || 0);
    });

    state.flat = list.map(function (x) { return x.b; });
    if (state.selected >= state.flat.length) state.selected = 0;
    els.searchCount.textContent = state.flat.length + ' 个标签';

    if (!state.flat.length) {
      els.results.innerHTML = '<div class="empty">没有找到匹配的标签<br>换个关键词试试，或把网址拖到宠物身上收藏</div>';
      return;
    }

    var html = '';
    var lastCat = '';
    for (var i = 0; i < list.length; i++) {
      var b = list[i].b;
      if (b.category !== lastCat) {
        var cat = state.categories.find(function (c) { return c.id === b.category; });
        html += '<div class="group-title"><span class="dot" style="background:' +
          escapeHtml((cat && cat.color) || '#999') + '"></span>' +
          escapeHtml(b.categoryName || (cat && cat.name) || '其他') + '</div>';
        lastCat = b.category;
      }
      html += '<div class="row" data-index="' + i + '" data-id="' + escapeHtml(b.id) + '">' +
        faviconHtml(b) +
        '<div class="row-main"><div class="row-title">' + escapeHtml(b.title) + '</div>' +
        '<div class="row-url">' + escapeHtml(b.url) + '</div></div>' +
        '<div class="row-tags">' + tagsHtml(b) + '</div>' +
        (b.visits ? '<span class="visits">' + b.visits + ' 次</span>' : '') +
        '</div>';
    }
    els.results.innerHTML = html;
    highlight();
  }

  function highlight() {
    var rows = els.results.querySelectorAll('.row');
    for (var i = 0; i < rows.length; i++) rows[i].classList.remove('active');
    var active = rows[state.selected];
    if (active) {
      active.classList.add('active');
      active.scrollIntoView({ block: 'nearest' });
    }
  }

  function moveSelection(delta) {
    if (!state.flat.length) return;
    state.selected = (state.selected + delta + state.flat.length) % state.flat.length;
    highlight();
  }

  async function openBookmark(id) {
    if (!window.petAPI) return;
    var res = await window.petAPI.open(id);
    if (!res.ok) { hint('打开失败：' + res.error); return; }
    window.petAPI.closePanel().catch(function () {});
  }

  // ---------- 管理 ----------
  function renderManage() {
    var counts = {};
    state.bookmarks.forEach(function (b) { counts[b.category] = (counts[b.category] || 0) + 1; });

    var html = '<div class="cat-item' + (state.filterCat === 'all' ? ' active' : '') + '" data-cat="all">' +
      '<span class="dot" style="background:#c9c5d8"></span>全部<span class="num">' + state.bookmarks.length + '</span></div>';
    state.categories.forEach(function (c) {
      html += '<div class="cat-item' + (state.filterCat === c.id ? ' active' : '') + '" data-cat="' + escapeHtml(c.id) + '">' +
        '<span class="dot" style="background:' + escapeHtml(c.color) + '"></span>' +
        escapeHtml(c.name) + '<span class="num">' + (counts[c.id] || 0) + '</span></div>';
    });
    els.categoryList.innerHTML = html;

    var list = state.bookmarks.filter(function (b) {
      return state.filterCat === 'all' || b.category === state.filterCat;
    });

    if (!list.length) {
      els.manageList.innerHTML = '<div class="empty">这里还没有标签<br>用上方表单添加，或导入浏览器书签</div>';
      return;
    }

    html = '';
    for (var i = 0; i < list.length; i++) {
      var b = list[i];
      if (state.editingId === b.id) {
        html += '<div class="manage-row">' + editFormHtml(b) + '</div>';
        continue;
      }
      var cat = state.categories.find(function (c) { return c.id === b.category; });
      html += '<div class="manage-row" draggable="true" data-id="' + escapeHtml(b.id) + '">' +
        faviconHtml(b) +
        '<div class="manage-info"><div class="manage-title">' + escapeHtml(b.title) + '</div>' +
        '<div class="manage-url">' + escapeHtml(b.url) + '</div></div>' +
        '<span class="badge" style="background:' + escapeHtml((cat && cat.color) || '#9098A8') + '">' +
        escapeHtml(b.categoryName || (cat && cat.name) || '其他') + '</span>' +
        '<div class="row-actions">' +
        '<button class="mini" data-act="open" data-id="' + escapeHtml(b.id) + '">打开</button>' +
        '<button class="mini" data-act="analyze" data-id="' + escapeHtml(b.id) + '" title="重新抓取网页关键词并分类">识别</button>' +
        '<button class="mini" data-act="edit" data-id="' + escapeHtml(b.id) + '">编辑</button>' +
        '<button class="mini del" data-act="delete" data-id="' + escapeHtml(b.id) + '">删除</button>' +
        '</div></div>';
    }
    els.manageList.innerHTML = html;
  }

  function editFormHtml(b) {
    var options = state.categories.map(function (c) {
      return '<option value="' + escapeHtml(c.id) + '"' + (c.id === b.category ? ' selected' : '') + '>' + escapeHtml(c.name) + '</option>';
    }).join('');
    return '<div class="edit-form" data-id="' + escapeHtml(b.id) + '">' +
      '<input class="e-title" value="' + escapeHtml(b.title) + '" placeholder="名称">' +
      '<input class="e-url" value="' + escapeHtml(b.url) + '" placeholder="网址">' +
      '<input class="e-tags" value="' + escapeHtml((b.tags || []).join('，')) + '" placeholder="标签">' +
      '<select class="e-cat">' + options + '</select>' +
      '<button class="btn primary" data-act="save" data-id="' + escapeHtml(b.id) + '">保存</button>' +
      '<button class="btn" data-act="cancel">取消</button>' +
      '</div>';
  }

  function splitTags(text) {
    return String(text || '').split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean);
  }

  // ---------- 事件 ----------
  els.searchInput.addEventListener('input', function () {
    state.query = els.searchInput.value;
    state.selected = 0;
    renderSearch();
  });

  els.results.addEventListener('click', function (e) {
    var row = e.target.closest('.row');
    if (row) openBookmark(row.getAttribute('data-id'));
  });
  els.results.addEventListener('mousemove', function (e) {
    var row = e.target.closest('.row');
    if (!row) return;
    var idx = Number(row.getAttribute('data-index'));
    if (idx !== state.selected && isFinite(idx)) { state.selected = idx; highlight(); }
  });

  els.filterChips.addEventListener('click', function (e) {
    var chip = e.target.closest('.chip');
    if (!chip) return;
    state.filterCat = chip.getAttribute('data-cat') || 'all';
    state.selected = 0;
    renderChips();
    renderSearch();
    renderManage();
  });

  els.categoryList.addEventListener('click', function (e) {
    var item = e.target.closest('.cat-item');
    if (!item) return;
    state.filterCat = item.getAttribute('data-cat') || 'all';
    state.editingId = null;
    renderChips();
    renderSearch();
    renderManage();
  });

  els.categoryList.addEventListener('dragover', function (e) {
    var item = e.target.closest('.cat-item');
    if (!item) return;
    e.preventDefault();
    Array.prototype.forEach.call(els.categoryList.querySelectorAll('.cat-item'), function (el) {
      el.classList.remove('dragover');
    });
    item.classList.add('dragover');
  });
  els.categoryList.addEventListener('dragleave', function (e) {
    var item = e.target.closest('.cat-item');
    if (item) item.classList.remove('dragover');
  });
  els.categoryList.addEventListener('drop', async function (e) {
    var item = e.target.closest('.cat-item');
    if (!item) return;
    e.preventDefault();
    item.classList.remove('dragover');
    var id = e.dataTransfer.getData('text/plain');
    var cat = item.getAttribute('data-cat');
    if (!id || !cat || cat === 'all' || !window.petAPI) return;
    var res = await window.petAPI.update(id, { category: cat });
    hint(res.ok ? ('已移动到「' + res.data.categoryName + '」，并记住了这条规则') : ('移动失败：' + res.error));
    refresh();
  });

  els.manageList.addEventListener('click', async function (e) {
    var btn = e.target.closest('[data-act]');
    if (!btn || !window.petAPI) return;
    var act = btn.getAttribute('data-act');
    var id = btn.getAttribute('data-id');

    if (act === 'open') { openBookmark(id); return; }
    if (act === 'analyze') {
      hint('正在抓取网页关键词并翻译分类…');
      var res = await window.petAPI.analyze(id);
      hint(res.ok
        ? ('识别完成：' + res.data.categoryName + '（' + res.data.categoryReason + '）')
        : ('识别失败：' + res.error));
      refresh();
      return;
    }
    if (act === 'edit') { state.editingId = id; renderManage(); return; }
    if (act === 'cancel') { state.editingId = null; renderManage(); return; }
    if (act === 'delete') {
      var b = state.bookmarks.find(function (x) { return x.id === id; });
      if (!window.confirm('确定删除「' + ((b && b.title) || '这个标签') + '」吗？')) return;
      var del = await window.petAPI.remove(id);
      hint(del.ok ? '已删除' : ('删除失败：' + del.error));
      refresh();
      return;
    }
    if (act === 'save') {
      var form = btn.closest('.edit-form');
      var res = await window.petAPI.update(id, {
        title: form.querySelector('.e-title').value,
        url: form.querySelector('.e-url').value,
        tags: splitTags(form.querySelector('.e-tags').value),
        category: form.querySelector('.e-cat').value
      });
      hint(res.ok ? '已保存' : ('保存失败：' + res.error));
      state.editingId = null;
      refresh();
    }
  });

  els.manageList.addEventListener('dragstart', function (e) {
    var row = e.target.closest('.manage-row[draggable="true"]');
    if (!row || !e.dataTransfer) return;
    e.dataTransfer.setData('text/plain', row.getAttribute('data-id'));
    e.dataTransfer.effectAllowed = 'move';
  });

  els.addForm.addEventListener('submit', async function (e) {
    e.preventDefault();
    if (!window.petAPI) return;
    var cat = els.newCategory.value;
    var payload = {
      title: els.newTitle.value.trim(),
      url: els.newUrl.value.trim(),
      tags: splitTags(els.newTags.value)
    };
    if (cat && cat !== 'auto') payload.category = cat;
    var res = await window.petAPI.add(payload);
    if (!res.ok) { hint('添加失败：' + res.error); return; }
    hint(res.data.duplicate
      ? ('「' + res.data.bookmark.title + '」已经收藏过了，已更新访问次数')
      : ('已添加「' + res.data.bookmark.title + '」→ ' + res.data.category.name + '（' + res.data.category.reason + '）'));
    els.newTitle.value = '';
    els.newUrl.value = '';
    els.newTags.value = '';
    refresh();
  });

  els.alwaysOnTopChk.addEventListener('change', async function () {
    if (!window.petAPI) return;
    var res = await window.petAPI.setSettings({ alwaysOnTop: els.alwaysOnTopChk.checked });
    if (!res.ok) {
      els.alwaysOnTopChk.checked = !els.alwaysOnTopChk.checked;
      hint('置顶设置失败：' + res.error);
    } else {
      hint(els.alwaysOnTopChk.checked ? '宠物已置顶' : '已取消置顶');
    }
  });

  els.analyzeAllBtn.addEventListener('click', async function () {
    if (!window.petAPI) return;
    var res = await window.petAPI.analyzeAll();
    if (res.ok) hint('已开始后台识别 ' + res.data.queued + ' 个标签，结果会自动更新');
    else hint('批量识别失败：' + res.error);
  });

  els.importBtn.addEventListener('click', async function () {
    if (!window.petAPI) return;
    var res = await window.petAPI.importPick();
    if (!res.ok) { hint('导入失败：' + res.error); return; }
    if (res.data.canceled) { hint('已取消导入'); return; }
    hint('导入完成：新增 ' + res.data.added + ' 个，跳过重复 ' + res.data.skipped + ' 个');
    refresh();
  });

  els.exportBtn.addEventListener('click', async function () {
    if (!window.petAPI) return;
    var res = await window.petAPI.exportPick();
    if (!res.ok) { hint('导出失败：' + res.error); return; }
    if (res.data.canceled) { hint('已取消导出'); return; }
    hint('已导出 ' + res.data.count + ' 个标签');
  });

  els.closeBtn.addEventListener('click', function () {
    if (window.petAPI) window.petAPI.closePanel().catch(function () {});
  });

  els.tabs.forEach(function (tab) {
    tab.addEventListener('click', function () { setMode(tab.getAttribute('data-mode')); });
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (state.editingId) { state.editingId = null; renderManage(); return; }
      if (window.petAPI) window.petAPI.closePanel().catch(function () {});
      return;
    }
    if (state.mode !== 'search') return;
    if (e.key === 'ArrowDown') { e.preventDefault(); moveSelection(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveSelection(-1); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      var b = state.flat[state.selected];
      if (b) openBookmark(b.id);
    }
  });

  function setMode(mode) {
    state.mode = mode === 'manage' ? 'manage' : 'search';
    els.searchView.classList.toggle('hidden', state.mode !== 'search');
    els.manageView.classList.toggle('hidden', state.mode !== 'manage');
    els.tabs.forEach(function (tab) {
      tab.classList.toggle('active', tab.getAttribute('data-mode') === state.mode);
    });
    if (state.mode === 'search') {
      setTimeout(function () { els.searchInput.focus(); }, 60);
    } else {
      hint('');
    }
    refresh();
  }

  if (window.petAPI) {
    window.petAPI.panelReady().catch(function () {});
    window.petAPI.on('panel:mode', function (mode) { setMode(mode); });
    window.petAPI.on('bookmark:analyzed', function () { refresh(); });
  }
  refresh();
})();
