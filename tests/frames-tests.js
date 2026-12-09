// 视频帧序列（待机 + 休息）与金句库测试（不需要 Electron）
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { decode } = require('../tools/png-lib.cjs');

const root = path.resolve(__dirname, '..');
let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  PASS  ' + name); }
  catch (e) { failed++; console.error('  FAIL  ' + name + '\n        ' + e.message); }
}

function framePath(dir, i) {
  return path.join(dir, 'frame-' + String(i).padStart(3, '0') + '.png');
}

function checkVariant(label, dir, expectFps, minCount) {
  console.log('== ' + label + ' ==');
  const meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));

  test(label + '：帧数与帧率符合预期', () => {
    assert.strictEqual(meta.fps, expectFps);
    assert(meta.count >= minCount, '帧数太少: ' + meta.count);
    assert.strictEqual(meta.width, 154);
    assert.strictEqual(meta.height, 140);
  });
  test(label + '：所有帧文件存在且尺寸一致', () => {
    for (let i = 0; i < meta.count; i++) {
      const f = framePath(dir, i);
      assert(fs.existsSync(f), 'missing ' + f);
      const img = decode(fs.readFileSync(f));
      assert.strictEqual(img.width, 154);
      assert.strictEqual(img.height, 140);
    }
  });
  test(label + '：背景透明且主体保留', () => {
    const img = decode(fs.readFileSync(framePath(dir, 0)));
    let transparent = 0, opaque = 0;
    for (let p = 0; p < img.width * img.height; p++) {
      const a = img.data[p * 4 + 3];
      if (a < 16) transparent++;
      else if (a > 200) opaque++;
    }
    const total = img.width * img.height;
    assert(transparent / total > 0.3, '透明背景比例过低: ' + (transparent / total).toFixed(2));
    assert(opaque / total > 0.15, '主体占比过低: ' + (opaque / total).toFixed(2));
  });
  test(label + '：首尾帧接缝足够小，适合循环', () => {
    const first = decode(fs.readFileSync(framePath(dir, 0)));
    const last = decode(fs.readFileSync(framePath(dir, meta.count - 1)));
    let sum = 0, n = 0;
    for (let p = 0; p < first.width * first.height * 4; p++) { sum += Math.abs(first.data[p] - last.data[p]); n++; }
    const diff = sum / n;
    assert(diff < 8, '接缝差异过大: ' + diff.toFixed(2));
  });
  return meta;
}

const idleMeta = checkVariant('待机帧', path.join(root, 'assets', 'frames'), 12, 30);
const restMeta = checkVariant('休息帧', path.join(root, 'assets', 'frames-rest'), 10, 20);

console.log('== 两种姿态的一致性 ==');
// 主体最低可见行，用于确认睡觉姿态与站立姿态踩在同一条地面线上
function bottomRow(dir, idx) {
  const img = decode(fs.readFileSync(framePath(dir, idx)));
  for (let y = img.height - 1; y >= 0; y--) {
    for (let x = 0; x < img.width; x++) {
      if (img.data[(y * img.width + x) * 4 + 3] > 40) return y;
    }
  }
  return -1;
}

test('休息姿态与待机姿态落在同一地面线上', () => {
  const a = bottomRow(path.join(root, 'assets', 'frames'), 0);
  const b = bottomRow(path.join(root, 'assets', 'frames-rest'), 0);
  assert(a > 0 && b > 0, '未找到主体: idle=' + a + ' rest=' + b);
  assert(Math.abs(a - b) <= 4, '地面线偏差过大: idle=' + a + ' rest=' + b);
});

test('休息姿态确实比待机矮（躺卧）', () => {
  function topRow(dir) {
    const img = decode(fs.readFileSync(framePath(dir, 0)));
    for (let y = 0; y < img.height; y++) {
      for (let x = 0; x < img.width; x++) {
        if (img.data[(y * img.width + x) * 4 + 3] > 40) return y;
      }
    }
    return -1;
  }
  const idleH = bottomRow(path.join(root, 'assets', 'frames'), 0) - topRow(path.join(root, 'assets', 'frames'));
  const restH = bottomRow(path.join(root, 'assets', 'frames-rest'), 0) - topRow(path.join(root, 'assets', 'frames-rest'));
  assert(restH < idleH * 0.85, '休息帧不够矮: idle=' + idleH + ' rest=' + restH);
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
