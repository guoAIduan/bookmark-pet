// 纯逻辑测试：无需 Electron，node tests/run-tests.js
const assert = require('assert');
const path = require('path');
const { classify, buildTags, publicCategories } = require('../shared/classifier');
const { parseHtml, serializeHtml } = require('../shared/bookmark-html');
const { normalizeUrl, baseDomain, dedupeKey, hostOf } = require('../shared/url-util');

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  PASS  ' + name); }
  catch (e) { console.error('  FAIL  ' + name + '\n        ' + (e && e.message)); process.exitCode = 1; }
}

console.log('== URL 工具 ==');
test('normalizeUrl 补全协议并拒绝 javascript:', () => {
  assert.strictEqual(normalizeUrl('github.com/foo'), 'https://github.com/foo');
  assert.strictEqual(normalizeUrl('  HTTPS://Example.COM/a?b=1 '), 'https://example.com/a?b=1');
  assert.strictEqual(normalizeUrl('javascript:alert(1)'), '');
  assert.strictEqual(normalizeUrl('随便一段文字'), '');
});
test('baseDomain 处理 com.cn 与多级域名', () => {
  assert.strictEqual(baseDomain('www.github.com'), 'github.com');
  assert.strictEqual(baseDomain('news.sina.com.cn'), 'sina.com.cn');
  assert.strictEqual(hostOf('https://www.Example.com/a'), 'example.com');
});
test('dedupeKey 忽略 www 与结尾斜杠', () => {
  assert.strictEqual(dedupeKey('https://www.github.com/foo/'), dedupeKey('https://github.com/foo'));
});

console.log('== 智能分类 ==');
const cases = [
  ['https://github.com/torvalds/linux', 'GitHub - linux', 'dev'],
  ['https://www.figma.com/file/abc', 'Figma 设计稿', 'design'],
  ['https://www.zhihu.com/question/123', '知乎', 'learn'],
  ['https://space.bilibili.com/123', '哔哩哔哩', 'video'],
  ['https://www.deepseek.com/', 'DeepSeek', 'ai'],
  ['https://item.jd.com/123.html', '京东商品', 'shop'],
  ['https://docs.qq.com/doc/abc', '腾讯文档', 'work'],
  ['https://xueqiu.com/S/SH600519', '雪球', 'finance'],
  ['https://www.12306.cn/index/', '中国铁路12306', 'travel'],
  ['https://www.example-unknown-site.xyz/', 'Something', 'other']
];
for (const [url, title, expected] of cases) {
  test(`分类 ${hostOf(url)} -> ${expected}`, () => {
    const got = classify({ url, title });
    assert.strictEqual(got.id, expected, `实际 ${got.id} (${got.name}, ${got.reason}, score=${got.score})`);
  });
}
test('文件夹路径参与分类', () => {
  const got = classify({ url: 'https://example.com/story', title: '一篇技术文章', folderPath: '收藏夹/前端开发' });
  assert.strictEqual(got.id, 'dev');
});
test('用户手动规则优先于域名规则', () => {
  const rules = { 'deepseek.com': 'work' };
  assert.strictEqual(classify({ url: 'https://www.deepseek.com/', title: 'DeepSeek' }, rules).id, 'work');
});
test('buildTags 包含分类名与域名', () => {
  const tags = buildTags({ url: 'https://github.com/x/y', folderPath: '工具/代码' }, { name: '开发技术' });
  assert(tags.includes('开发技术'));
  assert(tags.includes('github.com'));
  assert(tags.includes('代码'));
});
test('分类清单数量正确', () => assert.strictEqual(publicCategories().length, 13));

console.log('== HTML 书签 ==');
const sample = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<DL><p>
    <DT><H3>书签栏</H3>
    <DL><p>
        <DT><A HREF="https://github.com/torvalds/linux" ADD_DATE="1700000000">GitHub &amp; Linux</A>
        <DT><H3>设计素材</H3>
        <DL><p>
            <DT><A HREF="https://www.figma.com/file/abc" ADD_DATE="1700000001">Figma 设计稿</A>
        </DL><p>
    </DL><p>
</DL><p>`;
test('解析 Netscape 书签（含嵌套文件夹与实体）', () => {
  const items = parseHtml(sample);
  assert.strictEqual(items.length, 2);
  assert.strictEqual(items[0].title, 'GitHub & Linux');
  assert.strictEqual(items[0].folderPath, '书签栏');
  assert.strictEqual(items[1].folderPath, '书签栏 / 设计素材');
  assert.strictEqual(items[0].createdAt, 1700000000000);
});
test('普通 HTML 页面兜底解析', () => {
  const items = parseHtml('<html><body><a href="https://example.com/a?b=1">A</a><a href="javascript:void(0)">bad</a></body></html>');
  assert.strictEqual(items.length, 1);
  assert.strictEqual(items[0].url, 'https://example.com/a?b=1');
});
test('导出后可再次解析且不丢数据', () => {
  const html = serializeHtml([
    { url: 'https://github.com/a', title: 'A & B <test>', categoryName: '开发技术', createdAt: 1700000000000 },
    { url: 'https://figma.com/b', title: 'Figma', categoryName: '设计创意', createdAt: 1700000000000 }
  ]);
  const items = parseHtml(html);
  assert.strictEqual(items.length, 2);
  assert.strictEqual(items[0].title, 'A & B <test>');
});

console.log(`\n完成：${passed} 项通过${process.exitCode ? '（存在失败）' : '，全部通过'}`);
