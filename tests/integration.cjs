// 端到端测试：通过 CDP 直接驱动真实渲染进程调用 petAPI，验证业务闭环
const { spawn, execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const root = path.resolve(__dirname, '..');
const exe = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const PORT = 9333;
const env = Object.assign({}, process.env);
for (const key of Object.keys(env)) if (key.indexOf('ELECTRON_') === 0) delete env[key];
// 独立数据目录：避免与用户正在运行的实例抢单实例锁，也不污染真实数据
const testUserData = path.join(root, 'tests', '.tmp-userdata');
fs.rmSync(testUserData, { recursive: true, force: true });
fs.mkdirSync(testUserData, { recursive: true });
env.PET_USER_DATA = testUserData;

const child = spawn(exe, ['--no-sandbox', '--remote-debugging-port=' + PORT, root],
  { env, cwd: root, stdio: ['ignore', 'ignore', 'pipe'] });
let stderr = '';
child.stderr.on('data', d => { stderr += d.toString(); });

let passed = 0, failed = 0;
function check(name, condition, detail) {
  if (condition) { passed++; console.log('  PASS  ' + name); }
  else { failed++; console.error('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}

function delay(ms) { return new Promise(r => setTimeout(r, ms)); }

async function waitForTarget() {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch('http://127.0.0.1:' + PORT + '/json/list');
      const list = await res.json();
      const target = list.find(t => t.type === 'page' && /pet\.html/.test(t.url || ''));
      if (target && target.webSocketDebuggerUrl) return target;
    } catch (e) { /* not ready */ }
    await delay(250);
  }
  throw new Error('CDP target not ready');
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    let seq = 0;
    ws.onopen = () => resolve({
      eval: expression => new Promise((res, rej) => {
        const id = ++seq;
        pending.set(id, { res, rej });
        ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
      }),
      close: () => ws.close()
    });
    ws.onerror = e => reject(new Error('WebSocket error'));
    ws.onmessage = event => {
      const msg = JSON.parse(event.data);
      if (!msg.id || !pending.has(msg.id)) return;
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.result && msg.result.exceptionDetails) {
        p.rej(new Error(msg.result.exceptionDetails.text));
      } else if (msg.result && msg.result.result) {
        p.res(msg.result.result.value);
      } else {
        p.res(undefined);
      }
    };
  });
}

async function evaluate(cdp, expression) {
  const raw = await cdp.eval('(async()=>{ ' + expression + ' })()');
  return JSON.parse(raw);
}

(async () => {
  try {
    const target = await waitForTarget();
    const cdp = await connect(target.webSocketDebuggerUrl);
    // 等 preload 完成暴露 API（CDP target 出现早于 preload 执行完毕）
    await delay(800);

    console.log('== 置顶设置 ==');
    const s0 = await evaluate(cdp, "const r=await window.petAPI.getSettings(); return JSON.stringify(r);");
    check('默认置顶开启', s0.ok && s0.data.alwaysOnTop !== false, JSON.stringify(s0).slice(0, 160));
    const s1 = await evaluate(cdp, "const r=await window.petAPI.setSettings({alwaysOnTop:false}); return JSON.stringify(r);");
    check('关闭置顶生效', s1.ok && s1.data.alwaysOnTop === false, JSON.stringify(s1).slice(0, 160));
    const s2 = await evaluate(cdp, "const r=await window.petAPI.setSettings({alwaysOnTop:true}); return JSON.stringify(r);");
    check('恢复置顶生效', s2.ok && s2.data.alwaysOnTop === true, JSON.stringify(s2).slice(0, 160));

    console.log('== 金句与帧序列 ==');
    const quotes = await evaluate(cdp, "const r=await window.petAPI.getQuotes(); return JSON.stringify(r);");
    check('金句库 IPC 返回句子', quotes.ok && Array.isArray(quotes.data) && quotes.data.length >= 5,
      'count=' + (quotes.data && quotes.data.length));
    const frameMeta = await evaluate(cdp, "const r=await window.petAPI.getFrameMeta(); return JSON.stringify(r);");
    check('帧序列元信息正确', frameMeta.ok && frameMeta.data && frameMeta.data.count >= 30 && frameMeta.data.fps === 12,
      JSON.stringify(frameMeta).slice(0, 160));
    const restMeta = await evaluate(cdp, "const r=await window.petAPI.getFrameMeta('rest'); return JSON.stringify(r);");
    check('休息态帧序列可用', restMeta.ok && restMeta.data && restMeta.data.count >= 20 && restMeta.data.fps === 10,
      JSON.stringify(restMeta).slice(0, 160));

    console.log('== 收藏 / 分类 / 导入 / 删除 ==');
    const stamp = Date.now();
    const testUrl = 'https://www.notion.so/integration-' + stamp;
    const added = await evaluate(cdp,
      "const r=await window.petAPI.add({url:" + JSON.stringify(testUrl) + ",title:'集成测试站点'}); return JSON.stringify(r);");
    check('新增标签成功且自动归入效率办公', added.ok && added.data.category.id === 'work' && !added.data.duplicate,
      JSON.stringify(added).slice(0, 200));
    const id1 = added.data.bookmark.id;

    const updated = await evaluate(cdp,
      "const r=await window.petAPI.update(" + JSON.stringify(id1) + ",{category:'ai'}); return JSON.stringify(r);");
    check('手动改分类成功且写入学习规则', updated.ok && updated.data.categoryName === 'AI 工具',
      JSON.stringify(updated).slice(0, 200));

    const loaded = await evaluate(cdp, "const r=await window.petAPI.load(); return JSON.stringify(r);");
    check('数据已落盘并可重新读取', loaded.ok && loaded.data.rules['notion.so'] === 'ai',
      JSON.stringify(loaded.data.rules));

    const fixture = path.join(root, 'tests', 'fixture-bookmarks.html').replace(/\\/g, '\\\\');
    const imported = await evaluate(cdp,
      "const r=await window.petAPI.importHtml(" + JSON.stringify(fixture) + "); return JSON.stringify(r);");
    check('HTML 书签批量导入成功', imported.ok && imported.data.added === 2 && imported.data.skipped === 0,
      JSON.stringify(imported).slice(0, 200));

    const afterImport = await evaluate(cdp, "const r=await window.petAPI.load(); return JSON.stringify(r);");
    const titles = afterImport.data.bookmarks.map(b => b.title);
    check('导入的文件夹与实体标题正确',
      titles.includes('Notion 导入 A') && titles.includes('Repo 导入 B'));

    console.log('== 网页关键词分析 ==');
    const analyzed = await evaluate(cdp,
      "const r=await window.petAPI.analyze(" + JSON.stringify(id1) + "); return JSON.stringify(r);");
    check('关键词分析 IPC 正常返回分类结果',
      analyzed.ok && analyzed.data && analyzed.data.category && analyzed.data.categoryName,
      JSON.stringify(analyzed).slice(0, 220));
    // 外网可能不可用：拿到关键词则校验结果，拿不到则必须优雅降级
    if (analyzed.ok && Array.isArray(analyzed.data.keywords) && analyzed.data.keywords.length > 0) {
      check('真实网页关键词抓取成功', true, 'keywords=' + analyzed.data.keywords.join(','));
    } else {
      check('抓取失败时优雅降级不崩溃',
        analyzed.ok && !!analyzed.data && !!analyzed.data.category,
        'result=' + String(JSON.stringify(analyzed)).slice(0, 300));
    }

    const ids = [id1].concat(afterImport.data.bookmarks
      .filter(b => ['Notion 导入 A', 'Repo 导入 B'].includes(b.title)).map(b => b.id));
    for (const id of ids) {
      await evaluate(cdp, "const r=await window.petAPI.remove(" + JSON.stringify(id) + "); return JSON.stringify(r);");
    }
    const final = await evaluate(cdp, "const r=await window.petAPI.load(); return JSON.stringify(r);");
    const stillThere = final.data.bookmarks.filter(b => ids.includes(b.id));
    check('测试数据已清理干净', stillThere.length === 0);

    cdp.close();
  } catch (e) {
    failed++;
    console.error('  FAIL  集成测试异常: ' + e.message + '\n' + stderr.slice(-400));
  } finally {
    try { execSync('taskkill /PID ' + child.pid + ' /T /F', { stdio: 'ignore' }); }
    catch (e) { try { child.kill(); } catch (e2) { /* ignore */ } }
    try { fs.rmSync(testUserData, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    console.log('\n集成测试: ' + passed + ' 通过, ' + failed + ' 失败');
    process.exit(failed ? 1 : 0);
  }
})();
