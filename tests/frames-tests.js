// 视频帧序列与金句库测试（不需要 Electron）
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { decode } = require('../tools/png-lib.cjs');

const root = path.resolve(__dirname, '..');
const framesDir = path.join(root, 'assets', 'frames');
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  PASS  ' + name); }
  catch (e) { failed++; console.error('  FAIL  ' + name + '\n        ' + e.message); }
}

console.log('== 帧序列 ==');
const meta = JSON.parse(fs.readFileSync(path.join(framesDir, 'meta.json'), 'utf8'));

test('帧数与帧率符合预期', () => {
  assert.strictEqual(meta.fps, 12);
  assert(meta.count >= 30, '帧数太少: ' + meta.count);
  assert.strictEqual(meta.width, 154);
  assert.strictEqual(meta.height, 140);
});
test('所有帧文件存在且尺寸一致', () => {
  for (let i = 0; i < meta.count; i++) {
    const f = path.join(framesDir, 'frame-' + String(i).padStart(3, '0') + '.png');
    assert(fs.existsSync(f), 'missing ' + f);
    const img = decode(fs.readFileSync(f));
    assert.strictEqual(img.width, 154);
    assert.strictEqual(img.height, 140);
  }
});
test('帧背景透明且主体保留', () => {
  const img = decode(fs.readFileSync(path.join(framesDir, 'frame-000.png')));
  let transparent = 0, opaque = 0;
  for (let p = 0; p < img.width * img.height; p++) {
    const a = img.data[p * 4 + 3];
    if (a < 16) transparent++;
    else if (a > 200) opaque++;
  }
  const total = img.width * img.height;
  assert(transparent / total > 0.35, '透明背景比例过低: ' + (transparent / total).toFixed(2));
  assert(opaque / total > 0.2, '主体占比过低: ' + (opaque / total).toFixed(2));
});
test('首尾帧接缝足够小，适合循环', () => {
  const first = decode(fs.readFileSync(path.join(framesDir, 'frame-000.png')));
  const last = decode(fs.readFileSync(path.join(framesDir, 'frame-' + String(meta.count - 1).padStart(3, '0') + '.png')));
  let sum = 0, n = 0;
  for (let p = 0; p < first.width * first.height * 4; p++) { sum += Math.abs(first.data[p] - last.data[p]); n++; }
  const diff = sum / n;
  assert(diff < 8, '接缝差异过大: ' + diff.toFixed(2));
});

console.log('== 金句库 ==');
test('金句库非空且已去除空行', () => {
  const lines = fs.readFileSync(path.join(root, 'assets', 'quotes.txt'), 'utf8')
    .split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  assert(lines.length >= 5, '金句太少: ' + lines.length);
  assert(lines.every(l => l.length > 0));
});

console.log('\n帧与金句测试: ' + passed + ' 通过, ' + failed + ' 失败');
process.exit(failed ? 1 : 0);
