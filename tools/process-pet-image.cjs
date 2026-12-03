// 桌宠素材处理：原图已是透明底(RGBA)，按 alpha 求 bbox 后双线性缩放居中
// 用法: node tools/process-pet-image.cjs [输入png] [输出png] [目标高度]
const fs = require('fs');
const path = require('path');
const { decode, encode } = require('./png-lib.cjs');

const input = process.argv[2] || 'E:/下载/图片节点_3 (3).png';
const output = process.argv[3] || path.join(__dirname, '..', 'assets', 'pet.png');
const targetH = Number(process.argv[4] || 156);
const targetW = 154;

const img = decode(fs.readFileSync(input));
const { width: W, height: H } = img;
const src = img.data;
console.log('decoded', W + 'x' + H, '->', output);

// 1) 按 alpha 求内容 bbox（过滤掉半透明噪点）
let minX = W, minY = H, maxX = -1, maxY = -1;
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    if (src[(y * W + x) * 4 + 3] > 12) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
}
console.log('content bbox:', { minX, minY, maxX, maxY });
if (maxX < 0) throw new Error('image has no visible content');

// 2) 等比缩放，居中偏下（给气泡留顶部空间）
const cw = maxX - minX + 1, ch = maxY - minY + 1;
const scale = Math.min(targetH / ch, (targetW - 8) / cw);
const dw = Math.max(1, Math.round(cw * scale));
const dh = Math.max(1, Math.round(ch * scale));
const dx = Math.max(0, Math.min(targetW - dw, Math.round((targetW - dw) / 2)));
const dy = Math.max(0, Math.min(targetH - dh, Math.round((targetH - dh) / 2 + 4)));
const out = Buffer.alloc(targetW * targetH * 4, 0);

function sample(x, y, chIdx) {
  x = Math.max(0, Math.min(cw - 1, x));
  y = Math.max(0, Math.min(ch - 1, y));
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(cw - 1, x0 + 1), y1 = Math.min(ch - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  const a = src[((minY + y0) * W + minX + x0) * 4 + chIdx];
  const b = src[((minY + y0) * W + minX + x1) * 4 + chIdx];
  const c = src[((minY + y1) * W + minX + x0) * 4 + chIdx];
  const d = src[((minY + y1) * W + minX + x1) * 4 + chIdx];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

for (let y = 0; y < dh; y++) {
  for (let x = 0; x < dw; x++) {
    const tx = dx + x, ty = dy + y;
    if (tx < 0 || ty < 0 || tx >= targetW || ty >= targetH) continue;
    const sy = (y + 0.5) * ch / dh - 0.5;
    const sx = (x + 0.5) * cw / dw - 0.5;
    const di = (ty * targetW + tx) * 4;
    for (let k = 0; k < 4; k++) out[di + k] = Math.round(sample(sx, sy, k));
  }
}

fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, encode({ width: targetW, height: targetH, data: out }));
console.log('wrote', output, targetW + 'x' + targetH, 'scale', scale.toFixed(3), 'bytes', fs.statSync(output).size);
