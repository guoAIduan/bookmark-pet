// 从视频抽帧 -> 键控去背景 -> 统一裁剪缩放 -> assets/frames/*.png
// 用法: electron --no-sandbox tools/frames-extract [fps] [outHeight]
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');

app.disableHardwareAcceleration();
app.on('window-all-closed', e => e.preventDefault());

const FPS = Number(process.env.PET_FPS || 12);
const OUT_H = Number(process.env.PET_OUT_H || 140);
const OUT_W = 154;
const SRC_NAME = process.env.PET_SRC || 'source.mp4';
const OUT_NAME = process.env.PET_OUT_DIR || 'frames';
const OUT_DIR = path.resolve(__dirname, '..', '..', 'assets', OUT_NAME);

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1200, height: 1200, show: false,
    webPreferences: { webSecurity: false, contextIsolation: false, nodeIntegration: false }
  });
  await win.loadFile(path.join(__dirname, 'index.html'));
  await new Promise(r => setTimeout(r, 600));

  const srcUrl = './' + SRC_NAME;

  // 可选：先用参考视频（如待机动画）标定统一缩放，保证两种姿态下宠物大小一致
  let fixedScale = Number(process.env.PET_SCALE || 0);
  if (!fixedScale && process.env.PET_REF) {
    const refUrl = './' + process.env.PET_REF;
    const ref = await win.webContents.executeJavaScript(
      'window.init(' + JSON.stringify(refUrl) + ')', true);
    fixedScale = (OUT_H - 6) / ref.bbox.h;
    console.log('REF ' + JSON.stringify(ref) + ' scale=' + fixedScale.toFixed(5));
  }
  const align = process.env.PET_ALIGN || 'center';

  const init = await win.webContents.executeJavaScript('window.init(' + JSON.stringify(srcUrl) + ')', true);
  console.log('META ' + JSON.stringify(init));

  const count = Math.max(2, Math.round(init.meta.duration * FPS));
  fs.mkdirSync(OUT_DIR, { recursive: true });
  // 清掉旧帧，避免尺寸/数量混用
  for (const f of fs.readdirSync(OUT_DIR)) {
    if (/^frame-\d+\.png$/.test(f)) fs.unlinkSync(path.join(OUT_DIR, f));
  }

  for (let i = 0; i < count; i++) {
    const t = (i * init.meta.duration) / count; // 最后一帧不取 duration，避免与首帧重叠
    const dataUrl = await win.webContents.executeJavaScript(
      'window.extract(' + t.toFixed(4) + ',' + OUT_W + ',' + OUT_H + ',' +
      JSON.stringify({ scale: fixedScale, align }) + ')', true);
    const base64 = String(dataUrl).split(',')[1];
    const file = path.join(OUT_DIR, 'frame-' + String(i).padStart(3, '0') + '.png');
    fs.writeFileSync(file, Buffer.from(base64, 'base64'));
    if (i % 10 === 0 || i === count - 1) console.log('FRAME ' + i + '/' + count + ' t=' + t.toFixed(2));
  }

  fs.writeFileSync(path.join(OUT_DIR, 'meta.json'), JSON.stringify({
    fps: FPS, count, width: OUT_W, height: OUT_H, duration: init.meta.duration,
    source: SRC_NAME, align, scale: Number(fixedScale.toFixed(5)) || null,
    generatedAt: new Date().toISOString()
  }, null, 2), 'utf8');

  // 首尾帧接缝检测（数值越小越顺滑）
  try {
    const { decode } = require('../png-lib.cjs');
    const a = decode(fs.readFileSync(path.join(OUT_DIR, 'frame-000.png')));
    const b = decode(fs.readFileSync(path.join(OUT_DIR, 'frame-' + String(count - 1).padStart(3, '0') + '.png')));
    let sum = 0, n = 0;
    for (let p = 0; p < a.width * a.height; p++) {
      for (let k = 0; k < 4; k++) { sum += Math.abs(a.data[p * 4 + k] - b.data[p * 4 + k]); n++; }
    }
    console.log('SEAM diff(首帧,末帧) = ' + (sum / n).toFixed(2) + ' / 255');
  } catch (e) { console.log('SEAM check skipped: ' + e.message); }

  const total = fs.readdirSync(OUT_DIR).filter(f => /^frame-\d+\.png$/.test(f))
    .reduce((s, f) => s + fs.statSync(path.join(OUT_DIR, f)).size, 0);
  console.log('DONE frames=' + count + ' totalBytes=' + total);
  app.quit();
}).catch(e => { console.error('ERR ' + ((e && e.stack) || e)); app.quit(); });
