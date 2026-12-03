// 用桌宠素材生成 256x256 icon.ico（PNG-compressed ICO，Vista+ 支持）
const fs = require('fs');
const path = require('path');
const { decode, encode } = require('./png-lib.cjs');

const root = path.resolve(__dirname, '..');
const src = decode(fs.readFileSync(path.join(root, 'assets', 'pet.png')));
const SIZE = 256;
const out = Buffer.alloc(SIZE * SIZE * 4, 0);

// 等比缩放并居中，底部留 8px
const scale = Math.min((SIZE - 16) / src.height, (SIZE - 16) / src.width);
const dw = Math.round(src.width * scale);
const dh = Math.round(src.height * scale);
const dx = Math.round((SIZE - dw) / 2);
const dy = Math.round((SIZE - dh) / 2 + 4);

function sample(x, y, k) {
  x = Math.max(0, Math.min(src.width - 1, x));
  y = Math.max(0, Math.min(src.height - 1, y));
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const x1 = Math.min(src.width - 1, x0 + 1), y1 = Math.min(src.height - 1, y0 + 1);
  const fx = x - x0, fy = y - y0;
  const a = src.data[(y0 * src.width + x0) * 4 + k];
  const b = src.data[(y0 * src.width + x1) * 4 + k];
  const c = src.data[(y1 * src.width + x0) * 4 + k];
  const d = src.data[(y1 * src.width + x1) * 4 + k];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}
for (let y = 0; y < dh; y++) {
  for (let x = 0; x < dw; x++) {
    const tx = dx + x, ty = dy + y;
    if (tx < 0 || ty < 0 || tx >= SIZE || ty >= SIZE) continue;
    const di = (ty * SIZE + tx) * 4;
    for (let k = 0; k < 4; k++) {
      out[di + k] = Math.round(sample((x + 0.5) * src.width / dw - 0.5, (y + 0.5) * src.height / dh - 0.5, k));
    }
  }
}

const png = encode({ width: SIZE, height: SIZE, data: out });
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4);
const entry = Buffer.alloc(16);
entry[0] = 0; entry[1] = 0; entry[2] = 0; entry[3] = 0;
entry.writeUInt16LE(1, 4); entry.writeUInt16LE(32, 6);
entry.writeUInt32LE(png.length, 8);
entry.writeUInt32LE(22, 12);

const ico = Buffer.concat([header, entry, png]);
const dest = path.join(root, 'assets', 'icon.ico');
fs.writeFileSync(dest, ico);
console.log('wrote ' + dest + ' (' + ico.length + ' bytes)');
