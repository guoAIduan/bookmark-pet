// 探测视频元信息并抽 5 帧
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

app.disableHardwareAcceleration();
app.on('window-all-closed', e => e.preventDefault());

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 800, height: 800, show: false,
    webPreferences: { webSecurity: false, contextIsolation: false, nodeIntegration: false }
  });
  await win.loadFile(path.join(__dirname, 'index.html'));
  await new Promise(r => setTimeout(r, 800));

  const info = await win.webContents.executeJavaScript('(async()=>{ await window.grab(0); return window.probeInfo; })()', true);
  console.log('INFO ' + JSON.stringify(info));

  const times = [0, 0.25, 0.5, 0.75, 0.95].map(r => info.duration * r);
  for (let i = 0; i < times.length; i++) {
    const dataUrl = await win.webContents.executeJavaScript('window.grab(' + times[i] + ')', true);
    const base64 = String(dataUrl).split(',')[1];
    const out = path.join(__dirname, 'frame-' + i + '.png');
    fs.writeFileSync(out, Buffer.from(base64, 'base64'));
    console.log('WROTE ' + out + ' at ' + times[i].toFixed(2) + 's');
  }
  app.quit();
}).catch(e => { console.error('ERR ' + (e && e.stack || e)); app.quit(); });
