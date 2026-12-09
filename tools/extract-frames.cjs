// 抽帧入口：用 Electron 内置视频解码生成透明帧序列
// 用法: node tools/extract-frames.cjs [idle|rest]
//   idle -> assets/frames       （待机动画，12fps）
//   rest -> assets/frames-rest  （睡觉动画，10fps，参考待机缩放并底部对齐）
const { spawnSync } = require('child_process');
const path = require('path');

const root = path.resolve(__dirname, '..');
const exe = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const variant = (process.argv[2] || 'idle').toLowerCase();

const env = Object.assign({}, process.env);
// 会话里可能注入 ELECTRON_RUN_AS_NODE，会让 Electron 当 Node 跑
for (const k of Object.keys(env)) if (k.indexOf('ELECTRON_') === 0) delete env[k];

env.PET_OUT_H = '140';
if (variant === 'rest') {
  env.PET_SRC = 'source-rest.mp4';
  env.PET_OUT_DIR = 'frames-rest';
  env.PET_FPS = '10';
  env.PET_REF = 'source.mp4';   // 用待机视频标定缩放，两种姿态大小一致
  env.PET_ALIGN = 'bottom';     // 躺在同一条地面线上
} else {
  env.PET_SRC = 'source.mp4';
  env.PET_OUT_DIR = 'frames';
  env.PET_FPS = '12';
  env.PET_ALIGN = 'center';
}

const r = spawnSync(exe, ['--no-sandbox', path.join(root, 'tools', 'frames-extract')], {
  env, cwd: root, encoding: 'utf8', stdio: 'inherit'
});
if (r.error) {
  console.error('抽帧失败: ' + r.error.message);
  process.exit(1);
}
process.exit(r.status === null ? 1 : r.status);
