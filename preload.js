// 安全桥：contextIsolation 下只暴露受控 API；IPC 永不 reject，UI 侧再套超时兜底
const { contextBridge, ipcRenderer } = require('electron');

function invoke(channel, payload) {
  const call = ipcRenderer.invoke(channel, payload).then(res => {
    if (res && typeof res === 'object' && 'ok' in res) return res;
    return { ok: true, data: res };
  }).catch(e => ({ ok: false, error: String((e && e.message) || e) }));

  const timeout = new Promise(resolve => {
    // 网页抓取可能较慢，给足预算；UI 仍有兜底不假死
    setTimeout(() => resolve({ ok: false, error: '请求超时（15 秒）' }), 15000);
  });
  return Promise.race([call, timeout]);
}

function on(channel, listener) {
  const wrapped = (event, payload) => listener(payload);
  ipcRenderer.on(channel, wrapped);
  return () => ipcRenderer.removeListener(channel, wrapped);
}

contextBridge.exposeInMainWorld('petAPI', {
  invoke,
  on,
  load: () => invoke('store:load'),
  getSettings: () => invoke('settings:get'),
  getQuotes: () => invoke('quotes:get'),
  getFrameMeta: variant => invoke('frames:meta', { variant: variant || 'idle' }),
  setSettings: patch => invoke('settings:set', patch),
  add: payload => invoke('bookmark:add', payload),
  analyze: id => invoke('bookmark:analyze', { id }),
  analyzeAll: () => invoke('bookmark:analyzeAll'),
  update: (id, patch) => invoke('bookmark:update', { id, patch }),
  remove: id => invoke('bookmark:delete', { id }),
  open: id => invoke('bookmark:open', { id }),
  importHtml: filePath => invoke('bookmark:importHtml', { filePath }),
  importPick: () => invoke('bookmark:importPick'),
  exportPick: () => invoke('bookmark:exportHtml'),
  openPanel: mode => invoke('panel:open', { mode }),
  closePanel: () => invoke('panel:close'),
  ready: () => invoke('pet:ready'),
  panelReady: () => invoke('panel:ready'),
  hover: over => invoke('pet:hover', { over }),
  dragStart: (x, y) => invoke('pet:dragStart', { x, y }),
  dragEnd: () => invoke('pet:dragEnd'),
  quit: () => invoke('app:quit'),
  isMac: process.platform === 'darwin'
});
