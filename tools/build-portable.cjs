// 绿色版打包：Electron 运行时 + resources/app 目录，输出 dist/书签小宠/
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const electronDist = path.join(root, 'node_modules', 'electron', 'dist');
const outRoot = path.join(root, 'dist');
const appDir = path.join(outRoot, '书签小宠');
const appRes = path.join(appDir, 'resources', 'app');
const exeName = '书签小宠.exe';

function copyDir(src, dst, filter) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (filter && !filter(entry, s)) continue;
    if (entry.isDirectory()) copyDir(s, d, filter);
    else if (entry.isFile()) fs.copyFileSync(s, d);
  }
}

// 只清理应用目录，别动 dist 里的其他分发包
function cleanDir(dir) {
  if (!fs.existsSync(dir)) return;
  try { fs.rmSync(dir, { recursive: true, force: true }); }
  catch (e) {
    // 部分环境禁止脚本批量递归删除，退化处理：改名让位，不阻塞构建
    const aside = dir + '.old-' + Date.now();
    fs.renameSync(dir, aside);
    console.log('  旧目录改名为 ' + path.basename(aside) + '，可稍后手动删除');
  }
}

console.log('cleaning app dir...');
cleanDir(appDir);
fs.mkdirSync(appDir, { recursive: true });

console.log('copying electron runtime...');
const keepLocales = new Set(['zh-CN.pak', 'en-US.pak']);
copyDir(electronDist, appDir, (entry, full) => {
  const parent = path.basename(path.dirname(full));
  if (entry.name === 'default_app.asar') return false;
  if (parent === 'locales') return keepLocales.has(entry.name);
  return true;
});

console.log('renaming executable...');
fs.renameSync(path.join(appDir, 'electron.exe'), path.join(appDir, exeName));

console.log('copying app files...');
fs.mkdirSync(appRes, { recursive: true });
for (const f of ['main.js', 'preload.js', 'package.json']) {
  fs.copyFileSync(path.join(root, f), path.join(appRes, f));
}
for (const d of ['shared', 'src', 'assets']) {
  copyDir(path.join(root, d), path.join(appRes, d));
}
// assets 里只需要运行资源，去掉构建源
for (const f of ['icon.ico']) {
  try { fs.unlinkSync(path.join(appRes, 'assets', f)); } catch (e) { /* 可选 */ }
}

console.log('patching exe metadata...');
const rceditCandidates = [
  path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'winCodeSign', 'winCodeSign-2.6.0', 'rcedit-x64.exe'),
  path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache', 'winCodeSign', 'winCodeSign-2.6.0', 'rcedit.exe')
];
const rcedit = rceditCandidates.find(p => fs.existsSync(p));
if (rcedit) {
  try {
    execFileSync(rcedit, [
      path.join(appDir, exeName),
      '--set-icon', path.join(root, 'assets', 'icon.ico'),
      '--set-version-string', 'ProductName', '书签小宠',
      '--set-version-string', 'FileDescription', '书签小宠 - 桌面书签管家',
      '--set-version-string', 'CompanyName', 'bookmark-pet',
      '--set-file-version', '1.0.0',
      '--set-product-version', '1.0.0'
    ], { stdio: 'pipe' });
    console.log('  rcedit ok');
  } catch (e) {
    console.log('  rcedit failed: ' + String(e.message).slice(0, 200));
  }
} else {
  console.log('  rcedit not found, skip icon/version');
}

// 体积统计
function sizeOf(dir) {
  let total = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    total += e.isDirectory() ? sizeOf(p) : fs.statSync(p).size;
  }
  return total;
}
const mb = sizeOf(appDir) / 1024 / 1024;
console.log('DONE ' + appDir + ' (' + mb.toFixed(1) + ' MB)');
console.log('EXE  ' + path.join(appDir, exeName));
