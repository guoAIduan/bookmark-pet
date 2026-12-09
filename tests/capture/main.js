// 一次性截图测试壳：用真实 preload/HTML/CSS 渲染宠物与面板并落盘 PNG
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const root = path.resolve(__dirname, '..', '..');
const { publicCategories } = require(path.join(root, 'shared', 'classifier'));

app.disableHardwareAcceleration();
app.on('window-all-closed', e => { e.preventDefault(); });

const sample = [
  ['GitHub', 'https://github.com/torvalds/linux', 'dev', '开发技术', '#5B8DEF', 18],
  ['DeepSeek 深度求索', 'https://www.deepseek.com/', 'ai', 'AI 工具', '#9B6BE8', 42],
  ['Figma 设计稿', 'https://www.figma.com/file/abc', 'design', '设计创意', '#E76F9C', 9],
  ['腾讯文档', 'https://docs.qq.com/doc/abc', 'work', '效率办公', '#39A98B', 7],
  ['哔哩哔哩', 'https://www.bilibili.com/', 'video', '影音娱乐', '#F08C5A', 31],
  ['知乎热榜', 'https://www.zhihu.com/hot', 'learn', '学习知识', '#4E9BD8', 12],
  ['京东商城', 'https://www.jd.com/', 'shop', '购物生活', '#E8A33D', 5]
].map((r, i) => ({
  id: 'sample-' + i, title: r[0], url: r[1], category: r[2], categoryName: r[3],
  color: r[4], visits: r[5], lastVisited: Date.now() - i * 3600000,
  tags: [r[3], new URL(r[1]).hostname], createdAt: Date.now() - i * 86400000
}));

ipcMain.handle('store:load', () => ({ bookmarks: sample, rules: {}, categories: publicCategories(), settings: {} }));
ipcMain.handle('pet:ready', () => true);
ipcMain.handle('panel:ready', () => true);
ipcMain.handle('pet:hover', () => true);
ipcMain.handle('panel:close', () => true);
ipcMain.handle('quotes:get', () => fs.readFileSync(path.join(root, 'assets', 'quotes.txt'), 'utf8').split(/\r?\n/).map(s => s.trim()).filter(Boolean));
ipcMain.handle('frames:meta', (evt, payload) => {
  const variant = payload && payload.variant === 'rest' ? 'frames-rest' : 'frames';
  return JSON.parse(fs.readFileSync(path.join(root, 'assets', variant, 'meta.json'), 'utf8'));
});

function capture(file, width, height, outName, mode, delayMs, query) {
  return new Promise(resolve => {
    const win = new BrowserWindow({
      width, height, show: false, frame: false,
      webPreferences: { preload: path.join(root, 'preload.js'), contextIsolation: true, nodeIntegration: false }
    });
    win.loadFile(path.join(root, 'src', file), query ? { query } : undefined).then(() => {
      win.webContents.insertCSS('*{transition:none!important;animation:none!important}');
      if (mode) win.webContents.send('panel:mode', mode);
      setTimeout(async () => {
        try {
          if (file === 'pet.html') {
            const bubbleState = await win.webContents.executeJavaScript(
              "(()=>{const b=document.getElementById('bubble');const s=getComputedStyle(b);const r=b.getBoundingClientRect();return JSON.stringify({text:b.textContent,cls:b.className,display:s.display,opacity:s.opacity,h:r.height,top:r.top})})()");
            console.log('BUBBLE ' + bubbleState);
          }
          const image = await win.webContents.capturePage();
          fs.writeFileSync(path.join(root, 'tests', outName), image.toPNG());
        } catch (e) { console.error('capture failed: ' + e.message); }
        win.destroy();
        resolve();
      }, delayMs || 1400);
    });
  });
}

app.whenReady().then(async () => {
  await capture('pet.html', 154, 232, 'pet-preview.png', null, 2400);
  // 休息态：rest=800 毫秒后入睡，等淡入完成再截
  await capture('pet.html', 154, 232, 'pet-rest-preview.png', null, 3200, { rest: '800' });
  await capture('panel.html', 720, 568, 'panel-preview.png', 'manage');
  app.quit();
}).catch(e => { console.error(e); app.quit(); });
