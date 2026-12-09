// 书签小宠 · Electron 主进程
// 铁律：透明窗 CPU 合成 / canvas 位图×DPR / setBounds 钉死尺寸 / IPC 永不 reject / 失败落盘
const { app, BrowserWindow, ipcMain, Tray, Menu, screen, shell, dialog, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

app.disableHardwareAcceleration();

// 会话注入的 ELECTRON_RUN_AS_NODE=1 会让 electron.exe 退化成纯 Node，启动前剥掉
function stripElectronEnv() {
  for (const key of Object.keys(process.env)) {
    if (key.indexOf('ELECTRON_') === 0) delete process.env[key];
  }
}
stripElectronEnv();

const P = require('./shared/paths').init(app);
const { classify, buildTags, publicCategories } = require('./shared/classifier');
const { parseHtml, serializeHtml } = require('./shared/bookmark-html');
const { normalizeUrl, hostOf, baseDomain, dedupeKey, titleFromUrl, colorFromUrl } = require('./shared/url-util');
const { fetchPageKeywords } = require('./shared/keyword-fetcher');

const PET_W = 154;
const PET_H = 232; // 顶部留出金句气泡空间（约 88px）
const PANEL_W_SEARCH = 680;
const PANEL_H_SEARCH = 502;
const PANEL_W_MANAGE = 720;
const PANEL_H_MANAGE = 568;

let petWin = null;
let panelWin = null;
let tray = null;
let pendingPanelMode = 'search';
let isQuitting = false;
let dragTimer = null;
let saveBoundsTimer = null;

// ---------- 日志：失败必须吵出来，不静默 ----------
function stamp() { return '[' + new Date().toISOString() + '] '; }
function log(msg) {
  try { fs.appendFileSync(P.file('boot.log'), stamp() + msg + '\n'); } catch (e) { /* ignore */ }
}
function logError(where, err) {
  const text = stamp() + where + ': ' + ((err && (err.stack || err.message)) || String(err)) + '\n';
  try { fs.appendFileSync(P.file('boot_err.log'), text); } catch (e) { /* ignore */ }
  console.error(text);
}
process.on('uncaughtException', e => logError('uncaughtException', e));
process.on('unhandledRejection', e => logError('unhandledRejection', e));
app.on('child-process-gone', (event, details) => {
  if (details && details.type !== 'GPU') logError('child-process-gone', JSON.stringify(details));
});

// ---------- 配置与数据 ----------
const DEFAULT_CONFIG = {
  petBounds: null,
  settings: { alwaysOnTop: true, showHints: true }
};

function loadJSON(file, fallback) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Object.assign({}, fallback, parsed);
  } catch (e) {
    return JSON.parse(JSON.stringify(fallback));
  }
}

function saveJSON(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

let config = loadJSON(P.file('config.json'), DEFAULT_CONFIG);
let data = loadJSON(P.file('bookmarks.json'), { version: 1, bookmarks: [], rules: {} });
if (!Array.isArray(data.bookmarks)) data.bookmarks = [];
if (!data.rules || typeof data.rules !== 'object') data.rules = {};

function saveData() { saveJSON(P.file('bookmarks.json'), data); }
function saveConfig() { saveJSON(P.file('config.json'), config); }

const SEEDS = [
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

function seedIfEmpty() {
  if (data.bookmarks.length) return;
  for (const [title, url] of SEEDS) {
    const item = { url, title, folderPath: '', createdAt: Date.now() };
    const cat = classify(item, data.rules);
    data.bookmarks.push({
      id: crypto.randomUUID(),
      url, title,
      folderPath: '',
      createdAt: Date.now(),
      visits: 0,
      lastVisited: null,
      source: 'seed',
      category: cat.id,
      categoryName: cat.name,
      categoryReason: cat.reason,
      categoryConfidence: cat.confidence,
      tags: buildTags(item, cat),
      color: colorFromUrl(url),
      manualCategory: false
    });
  }
  saveData();
  log('seeded ' + SEEDS.length + ' bookmarks');
}

function findCategory(id) {
  return publicCategories().find(c => c.id === id) || publicCategories().find(c => c.id === 'other');
}

function learnRule(url, catId) {
  const base = baseDomain(hostOf(url));
  if (!base || base.split('.').length < 2) return;
  data.rules[base] = catId;
}

// ---------- 书签业务 ----------
function addBookmark(payload, deferSave) {
  const url = normalizeUrl(payload && payload.url);
  if (!url) throw new Error('这不是有效的网址（支持 example.com 或 https://...）');

  const key = dedupeKey(url);
  const existing = data.bookmarks.find(b => dedupeKey(b.url) === key);
  if (existing) {
    existing.visits = (existing.visits || 0) + 1;
    existing.lastVisited = Date.now();
    if (!deferSave) saveData();
    return { bookmark: existing, duplicate: true };
  }

  const item = {
    url,
    title: String((payload && payload.title) || '').trim() || titleFromUrl(url),
    folderPath: String((payload && payload.folderPath) || ''),
    createdAt: Number((payload && payload.createdAt) || Date.now()) || Date.now()
  };
  const cat = classify(item, data.rules);
  const bookmark = {
    id: crypto.randomUUID(),
    url: item.url,
    title: item.title,
    folderPath: item.folderPath,
    createdAt: item.createdAt,
    visits: 0,
    lastVisited: null,
    source: String((payload && payload.source) || 'manual'),
    category: cat.id,
    categoryName: cat.name,
    categoryReason: cat.reason,
    categoryConfidence: cat.confidence,
    tags: Array.isArray(payload && payload.tags) && payload.tags.length ? payload.tags.slice(0, 8) : buildTags(item, cat),
    color: colorFromUrl(url),
    manualCategory: false
  };
  data.bookmarks.unshift(bookmark);
  if (!deferSave) saveData();
  return { bookmark, duplicate: false, category: cat };
}

function updateBookmark(id, patch) {
  const b = data.bookmarks.find(x => x.id === id);
  if (!b) throw new Error('找不到这个书签');
  if (patch.title !== undefined) b.title = String(patch.title || '').trim() || b.title;
  if (patch.url !== undefined) {
    const url = normalizeUrl(patch.url);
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
  saveData();
  return b;
}

function importFromHtml(filePath) {
  let buf = fs.readFileSync(filePath);
  let text = buf.toString('utf8');
  if (text.indexOf('\ufffd') !== -1) {
    try { text = new TextDecoder('gb18030').decode(buf); } catch (e) { /* keep utf8 */ }
  }
  const items = parseHtml(text);
  let added = 0, skipped = 0;
  const fresh = [];
  for (const item of items) {
    const result = addBookmark(Object.assign({ source: 'import' }, item), true);
    if (result.duplicate) skipped++;
    else { added++; fresh.push(result.bookmark); }
  }
  saveData();
  log('import ' + path.basename(filePath) + ': total=' + items.length + ' added=' + added + ' skipped=' + skipped);
  // 导入后后台抓取网页关键词重新分类（限量 + 低并发，避免拖慢大批量导入）
  if (fresh.length) analyzeInBackground(fresh.slice(0, 60));
  return { total: items.length, added, skipped };
}

// 抓取网页 -> 英译中关键词 -> 重新分类；失败时保留原分类，无法判断则归「其他」
async function analyzeBookmark(bookmark) {
  if (!bookmark || !bookmark.url) return null;
  const result = await fetchPageKeywords(bookmark.url);
  const b = data.bookmarks.find(x => x.id === bookmark.id);
  if (!b) return null;

  if (result.ok && result.keywords.length) {
    b.keywords = result.keywords;
    b.description = result.description;
    if (result.title && (!b.title || b.title === titleFromUrl(b.url))) b.title = result.title;
    const cat = classify({
      url: b.url,
      title: b.title,
      keywords: b.keywords,
      pageText: result.text,
      folderPath: b.folderPath
    }, data.rules);
    b.category = cat.id;
    b.categoryName = cat.name;
    b.categoryReason = cat.id === 'other' ? '网页关键词无法判断' : ('网页关键词：' + cat.reason);
    b.categoryConfidence = cat.confidence;
    const merged = (b.tags || []).slice();
    for (const k of result.keywords.slice(0, 4)) if (merged.indexOf(k) === -1) merged.push(k);
    b.tags = merged.slice(0, 8);
  } else {
    // 抓取失败：仅依据已有信息判断，仍无法判断则明确归入其他
    if (b.categoryConfidence === '低' && b.category !== 'other') {
      b.category = 'other';
      b.categoryName = '其他';
      b.categoryReason = '无法判断，已归入其他';
    }
  }
  saveData();
  notifyAnalysis(b);
  return b;
}

function notifyAnalysis(bookmark) {
  const payload = {
    id: bookmark.id,
    category: bookmark.category,
    categoryName: bookmark.categoryName,
    reason: bookmark.categoryReason,
    keywords: bookmark.keywords || []
  };
  if (panelWin && !panelWin.isDestroyed()) panelWin.webContents.send('bookmark:analyzed', payload);
  if (petWin && !petWin.isDestroyed()) {
    petWin.webContents.send('pet:say', '识别为「' + bookmark.categoryName + '」· ' + bookmark.title.slice(0, 12));
  }
}

// 低并发后台分析：3 路并行，失败不影响其它
function analyzeInBackground(list) {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(3, list.length) }, async () => {
    while (cursor < list.length) {
      const item = list[cursor++];
      try { await analyzeBookmark(item); }
      catch (e) { logError('analyze ' + item.url, e); }
    }
  });
  Promise.all(workers).then(() => log('background analysis done: ' + list.length)).catch(e => logError('analysis workers', e));
}

// ---------- IPC：统一 try/catch，永不 reject ----------
function handle(channel, fn) {
  ipcMain.handle(channel, async (event, payload) => {
    try {
      const result = await fn(payload, event);
      return { ok: true, data: result === undefined ? null : result };
    } catch (e) {
      logError('ipc ' + channel, e);
      return { ok: false, error: String((e && e.message) || e) };
    }
  });
}

function registerIPC() {
  handle('store:load', () => ({
    bookmarks: data.bookmarks,
    rules: data.rules,
    categories: publicCategories(),
    settings: config.settings
  }));

  handle('settings:get', () => config.settings);

  // 金句库：assets/quotes.txt，每行一句，可自行编辑
  handle('quotes:get', () => {
    try {
      const text = fs.readFileSync(P.resource(path.join('assets', 'quotes.txt')), 'utf8');
      return text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    } catch (e) {
      logError('quotes:get', e);
      return [];
    }
  });

  // 帧序列元信息（帧数/帧率），供渲染层做循环动画
  // variant: 'idle'（默认，assets/frames）/ 'rest'（休息态，assets/frames-rest）
  handle('frames:meta', payload => {
    const variant = payload && payload.variant === 'rest' ? 'frames-rest' : 'frames';
    try {
      return JSON.parse(fs.readFileSync(P.resource(path.join('assets', variant, 'meta.json')), 'utf8'));
    } catch (e) {
      return null;
    }
  });

  handle('settings:set', payload => {
    if (!payload || typeof payload !== 'object') throw new Error('设置格式错误');
    if ('alwaysOnTop' in payload) applyAlwaysOnTop(!!payload.alwaysOnTop);
    saveConfig();
    return config.settings;
  });

  handle('bookmark:add', payload => {
    const result = addBookmark(payload);
    // 拖拽收藏：先即时入库，再后台抓关键词修正分类
    if (!result.duplicate && payload && payload.fetchKeywords) analyzeInBackground([result.bookmark]);
    return { bookmark: result.bookmark, duplicate: result.duplicate, category: result.category };
  });

  handle('bookmark:analyze', payload => {
    if (!payload || !payload.id) throw new Error('缺少书签 ID');
    const b = data.bookmarks.find(x => x.id === payload.id);
    if (!b) throw new Error('找不到这个书签');
    return analyzeBookmark(b);
  });

  handle('bookmark:analyzeAll', () => {
    const list = data.bookmarks.slice(0, 100);
    analyzeInBackground(list);
    return { queued: list.length };
  });

  handle('bookmark:update', payload => {
    if (!payload || !payload.id) throw new Error('缺少书签 ID');
    return updateBookmark(payload.id, payload.patch || {});
  });

  handle('bookmark:delete', payload => {
    const before = data.bookmarks.length;
    data.bookmarks = data.bookmarks.filter(b => b.id !== payload.id);
    if (data.bookmarks.length === before) throw new Error('找不到这个书签');
    saveData();
    return { ok: true };
  });

  handle('bookmark:open', payload => {
    const b = data.bookmarks.find(x => x.id === payload.id);
    if (!b) throw new Error('找不到这个书签');
    b.visits = (b.visits || 0) + 1;
    b.lastVisited = Date.now();
    saveData();
    shell.openExternal(b.url).catch(e => logError('shell.openExternal', e));
    return { url: b.url };
  });

  handle('bookmark:importHtml', payload => {
    if (!payload || !payload.filePath) throw new Error('没有收到文件');
    return importFromHtml(payload.filePath);
  });

  handle('bookmark:importPick', async () => {
    const result = await dialog.showOpenDialog({
      title: '选择浏览器导出的书签 HTML',
      properties: ['openFile'],
      filters: [{ name: 'HTML 书签文件', extensions: ['html', 'htm'] }]
    });
    if (result.canceled || !result.filePaths.length) return { canceled: true };
    const summary = importFromHtml(result.filePaths[0]);
    say('导入完成：新增 ' + summary.added + ' 个标签');
    return summary;
  });

  handle('bookmark:exportHtml', async () => {
    const result = await dialog.showSaveDialog({
      title: '导出书签 HTML',
      defaultPath: path.join(app.getPath('documents'), '书签小宠-导出.html'),
      filters: [{ name: 'HTML 书签文件', extensions: ['html'] }]
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    const html = serializeHtml(data.bookmarks.map(b => Object.assign({}, b, {
      categoryName: b.categoryName || findCategory(b.category).name
    })));
    fs.writeFileSync(result.filePath, html, 'utf8');
    return { filePath: result.filePath, count: data.bookmarks.length };
  });

  handle('panel:open', payload => openPanel(payload && payload.mode === 'manage' ? 'manage' : 'search'));
  handle('panel:close', () => { if (panelWin && !panelWin.isDestroyed()) panelWin.hide(); });

  // 点击穿透：渲染层只在“悬停状态变化时”调用，边沿触发
  handle('pet:hover', payload => {
    if (!petWin || petWin.isDestroyed()) return;
    petWin.setIgnoreMouseEvents(!(payload && payload.over), { forward: true });
  });

  handle('pet:dragStart', payload => {
    if (!petWin || petWin.isDestroyed()) return;
    const offX = Number((payload && payload.x) || 0);
    const offY = Number((payload && payload.y) || 0);
    if (dragTimer) clearInterval(dragTimer);
    dragTimer = setInterval(() => {
      try {
        if (!petWin || petWin.isDestroyed()) return stopDrag();
        const cursor = screen.getCursorScreenPoint();
        const bounds = petWin.getBounds();
        let x = Math.round(cursor.x - offX);
        let y = Math.round(cursor.y - offY);
        const wa = screen.getDisplayNearestPoint(cursor).workArea;
        x = Math.max(wa.x - PET_W + 30, Math.min(x, wa.x + wa.width - 30));
        y = Math.max(wa.y - PET_H + 30, Math.min(y, wa.y + wa.height - 30));
        if (x !== bounds.x || y !== bounds.y) {
          petWin.setBounds({ x, y, width: PET_W, height: PET_H });
        }
      } catch (e) { logError('drag tick', e); stopDrag(); }
    }, 16);
  });

  handle('pet:dragEnd', () => {
    stopDrag();
    if (petWin && !petWin.isDestroyed()) savePetBounds(true);
  });

  handle('pet:ready', () => { log('pet renderer ready'); return true; });
  handle('panel:ready', () => { log('panel renderer ready'); return true; });

  handle('app:version', () => app.getVersion());
  handle('app:quit', () => { isQuitting = true; app.quit(); });
}

function stopDrag() {
  if (dragTimer) { clearInterval(dragTimer); dragTimer = null; }
}

function savePetBounds(immediate) {
  if (saveBoundsTimer) { clearTimeout(saveBoundsTimer); saveBoundsTimer = null; }
  const write = () => {
    if (!petWin || petWin.isDestroyed()) return;
    const b = petWin.getBounds();
    config.petBounds = { x: b.x, y: b.y, width: PET_W, height: PET_H };
    saveConfig();
  };
  if (immediate) write();
  else saveBoundsTimer = setTimeout(write, 400);
}

function say(text) {
  if (petWin && !petWin.isDestroyed()) petWin.webContents.send('pet:say', String(text));
}

// 置顶开关：宠物面板同步，配置落盘，托盘勾选态刷新
function applyAlwaysOnTop(value) {
  config.settings.alwaysOnTop = !!value;
  for (const win of [petWin, panelWin]) {
    if (win && !win.isDestroyed()) {
      win.setAlwaysOnTop(config.settings.alwaysOnTop);
      if (config.settings.alwaysOnTop) win.setAlwaysOnTop(true, 'floating');
    }
  }
  if (tray && !tray.isDestroyed()) refreshTrayMenu();
  saveConfig();
}

// ---------- 窗口 ----------
function validBounds(b) {
  return b && [b.x, b.y, b.width, b.height].every(n => typeof n === 'number' && isFinite(n));
}

function createPetWindow() {
  const wa = screen.getPrimaryDisplay().workArea;
  const saved = validBounds(config.petBounds) ? config.petBounds : null;
  const bounds = saved
    ? { x: saved.x, y: saved.y, width: PET_W, height: PET_H }
    : { x: wa.x + wa.width - PET_W - 28, y: wa.y + wa.height - PET_H - 28, width: PET_W, height: PET_H };
  // 窗口高度变化后，旧坐标可能让宠物底部超出工作区，先钳回屏幕
  bounds.x = Math.max(wa.x, Math.min(bounds.x, wa.x + wa.width - PET_W));
  bounds.y = Math.max(wa.y, Math.min(bounds.y, wa.y + wa.height - PET_H));

  petWin = new BrowserWindow({
    x: bounds.x, y: bounds.y,
    width: PET_W, height: PET_H,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    resizable: false,
    hasShadow: false,
    alwaysOnTop: config.settings.alwaysOnTop !== false,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  petWin.setIgnoreMouseEvents(true, { forward: true });
  petWin.loadFile(path.join(__dirname, 'src', 'pet.html'));

  // setBounds 钉死尺寸：150% 缩放屏裸 setPosition 会每次漂移 +1~2px
  petWin.on('resize', () => {
    if (!petWin || petWin.isDestroyed()) return;
    const b = petWin.getBounds();
    if (Math.abs(b.width - PET_W) > 1 || Math.abs(b.height - PET_H) > 1) {
      petWin.setBounds({ x: b.x, y: b.y, width: PET_W, height: PET_H });
    }
  });
  petWin.on('moved', () => savePetBounds(false));
  petWin.webContents.on('render-process-gone', (event, details) => {
    logError('pet render-process-gone', JSON.stringify(details));
    if (!isQuitting) setTimeout(() => { if (!isQuitting && petWin && !petWin.isDestroyed()) petWin.reload(); }, 600);
  });
  petWin.webContents.on('did-fail-load', (event, code, desc) => logError('pet did-fail-load', desc));
  petWin.on('closed', () => { petWin = null; stopDrag(); });
  log('pet window created: ' + JSON.stringify(bounds));
}

function panelDefaultBounds(mode) {
  const w = mode === 'manage' ? PANEL_W_MANAGE : PANEL_W_SEARCH;
  const h = mode === 'manage' ? PANEL_H_MANAGE : PANEL_H_SEARCH;
  const anchor = petWin && !petWin.isDestroyed() ? petWin.getBounds() : screen.getPrimaryDisplay().workArea;
  const wa = screen.getDisplayNearestPoint({ x: anchor.x, y: anchor.y }).workArea;
  return {
    x: Math.round(wa.x + (wa.width - w) / 2),
    y: Math.round(wa.y + (wa.height - h) / 2),
    width: w,
    height: h
  };
}

function createPanelWindow() {
  const b = panelDefaultBounds('search');
  panelWin = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    resizable: false,
    show: false,
    hasShadow: false,
    alwaysOnTop: config.settings.alwaysOnTop !== false,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  panelWin.loadFile(path.join(__dirname, 'src', 'panel.html'));
  panelWin.webContents.on('did-finish-load', () => {
    panelWin.webContents.send('panel:mode', pendingPanelMode);
  });
  panelWin.webContents.on('render-process-gone', (event, details) => {
    logError('panel render-process-gone', JSON.stringify(details));
  });
  panelWin.on('close', e => {
    if (!isQuitting) { e.preventDefault(); panelWin.hide(); }
  });
  panelWin.on('closed', () => { panelWin = null; });
}

function openPanel(mode) {
  if (!panelWin || panelWin.isDestroyed()) createPanelWindow();
  pendingPanelMode = mode === 'manage' ? 'manage' : 'search';
  const b = panelDefaultBounds(pendingPanelMode);
  panelWin.setBounds({ x: b.x, y: b.y, width: b.width, height: b.height });
  panelWin.webContents.send('panel:mode', pendingPanelMode);
  panelWin.show();
  panelWin.focus();
}

// ---------- 托盘 ----------
function createTray() {
  let icon;
  const iconPath = P.resource(path.join('assets', 'tray.png'));
  try {
    icon = nativeImage.createFromBuffer(fs.readFileSync(iconPath));
    if (icon.isEmpty()) throw new Error('empty icon');
  } catch (e) {
    logError('tray icon', e);
    icon = nativeImage.createEmpty();
  }
  tray = new Tray(icon);
  tray.setToolTip('书签小宠 · 双击搜索，右键管理');
  refreshTrayMenu();
  tray.on('click', () => openPanel('search'));
}

function refreshTrayMenu() {
  if (!tray || tray.isDestroyed()) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '书签小宠', enabled: false },
    { type: 'separator' },
    { label: '搜索网站标签', click: () => openPanel('search') },
    { label: '管理我的标签', click: () => openPanel('manage') },
    { type: 'separator' },
    {
      label: '宠物置顶',
      type: 'checkbox',
      checked: config.settings.alwaysOnTop !== false,
      click: item => applyAlwaysOnTop(item.checked)
    },
    { type: 'separator' },
    { label: '导入浏览器书签 HTML…', click: () => { dialogImport(); } },
    { label: '导出书签 HTML…', click: () => { dialogExport(); } },
    { type: 'separator' },
    { label: '退出', click: () => { isQuitting = true; app.quit(); } }
  ]));
}

async function dialogImport() {
  const result = await dialog.showOpenDialog({
    title: '选择浏览器导出的书签 HTML',
    properties: ['openFile'],
    filters: [{ name: 'HTML 书签文件', extensions: ['html', 'htm'] }]
  });
  if (result.canceled || !result.filePaths.length) return;
  try {
    const summary = importFromHtml(result.filePaths[0]);
    say('导入完成：新增 ' + summary.added + ' 个标签');
  } catch (e) { logError('tray import', e); say('导入失败，详情见 boot_err.log'); }
}

async function dialogExport() {
  try {
    const result = await dialog.showSaveDialog({
      title: '导出书签 HTML',
      defaultPath: path.join(app.getPath('documents'), '书签小宠-导出.html'),
      filters: [{ name: 'HTML 文件', extensions: ['html'] }]
    });
    if (result.canceled || !result.filePath) return;
    fs.writeFileSync(result.filePath, serializeHtml(data.bookmarks.map(b => Object.assign({}, b, {
      categoryName: b.categoryName || findCategory(b.category).name
    }))), 'utf8');
    say('已导出 ' + data.bookmarks.length + ' 个标签');
  } catch (e) { logError('tray export', e); say('导出失败，详情见 boot_err.log'); }
}

// ---------- 生命周期 ----------
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (petWin && !petWin.isDestroyed()) {
      petWin.show();
      petWin.focus();
    }
  });

  app.whenReady().then(() => {
    seedIfEmpty();
    registerIPC();
    createPetWindow();
    createPanelWindow();
    createTray();
    log('ready: electron=' + process.versions.electron + ' userData=' + P.USER_DATA + ' portable=' + P.PORTABLE);
  }).catch(e => logError('whenReady', e));

  app.on('before-quit', () => {
    isQuitting = true;
    stopDrag();
    if (petWin && !petWin.isDestroyed()) savePetBounds(true);
    saveConfig();
  });

  app.on('window-all-closed', e => {
    // 桌宠常驻托盘，不因窗口全部关闭而退出
    e.preventDefault();
  });
}
