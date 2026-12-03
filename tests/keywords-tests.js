// 关键词翻译 / 提取 / 分类链路测试（不依赖 Electron 运行时）
const assert = require('assert');
const { translateKeywords, extractKeywords, isPrivateHost } = require('../shared/keyword-fetcher');
const { classify } = require('../shared/classifier');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  PASS  ' + name); }
  catch (e) { failed++; console.error('  FAIL  ' + name + '\n        ' + e.message); }
}

console.log('== 英译中关键词 ==');
test('常见英文关键词翻译成中文', () => {
  const r = translateKeywords(['design', 'machine learning', 'shopping', 'stock']);
  assert(r.translated.includes('设计'));
  assert(r.translated.includes('机器学习'));
  assert(r.translated.includes('购物'));
  assert(r.translated.includes('股票'));
});
test('复合词逐词翻译，未命中保留英文原词', () => {
  const r = translateKeywords(['design_tools', 'quantumflux']);
  assert(r.translated.includes('设计'));
  assert(r.passthrough.includes('quantumflux'));
  assert(!r.translated.includes('quantumflux'));
});
test('中英文混合文本提取', () => {
  const e = extractKeywords('Design tools 与机器学习教程 about machine learning');
  assert(e.cn.some(k => k.indexOf('机器学习') !== -1 || k.indexOf('教程') !== -1));
  assert(e.en.includes('design'));
  assert(!e.en.includes('about'));
});

console.log('== SSRF 防护 ==');
test('拦内网与本地地址', () => {
  ['localhost', '127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.1.1', '::1', 'foo.local'].forEach(h => {
    assert.strictEqual(isPrivateHost(h), true, h);
  });
  assert.strictEqual(isPrivateHost('github.com'), false);
});

console.log('== 关键词参与分类 ==');
test('英译中后的关键词让未知域名归入正确分类', () => {
  const r = translateKeywords(['design', 'ui', 'figma']);
  const cat = classify({ url: 'https://unknown-site-example.com/page', title: 'Creative page', keywords: r.translated });
  assert.strictEqual(cat.id, 'design', '实际 ' + cat.id);
});
test('购物关键词归入购物生活', () => {
  const r = translateKeywords(['shopping', 'deals', 'price']);
  const cat = classify({ url: 'https://deals-unknown.com/', title: 'daily deals', keywords: r.translated });
  assert.strictEqual(cat.id, 'shop', '实际 ' + cat.id);
});
test('无法识别的关键词归入其他', () => {
  const cat = classify({ url: 'https://zzq-unknown-domain.xyz/', title: 'qtqw rtpl', keywords: ['量子纠缠谱'] });
  assert.strictEqual(cat.id, 'other', '实际 ' + cat.id);
});
test('领域名是强信号，不被弱关键词推翻', () => {
  const cat = classify({ url: 'https://github.com/foo/bar', title: 'Repository', keywords: ['购物'] });
  assert.strictEqual(cat.id, 'dev');
});

console.log('\n关键词测试: ' + passed + ' 通过, ' + failed + ' 失败');
process.exit(failed ? 1 : 0);
