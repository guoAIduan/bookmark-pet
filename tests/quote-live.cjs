// 实时验证：宠物金句气泡会按定时器从 assets/quotes.txt 随机弹出
const { spawn, execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const root = path.resolve(__dirname, '..');
const exe = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const PORT = 9335;
const testUserData = path.join(root, 'tests', '.tmp-quote-userdata');
fs.rmSync(testUserData, { recursive: true, force: true });
fs.mkdirSync(testUserData, { recursive: true });

const env = Object.assign({}, process.env);
for (const k of Object.keys(env)) if (k.indexOf('ELECTRON_') === 0) delete env[k];
env.PET_USER_DATA = testUserData;

const quotes = fs.readFileSync(path.join(root, 'assets', 'quotes.txt'), 'utf8')
  .split(/\r?\n/).map(s => s.trim()).filter(Boolean);
const child = spawn(exe, ['--no-sandbox', '--remote-debugging-port=' + PORT, root],
  { env, cwd: root, stdio: ['ignore', 'ignore', 'pipe'] });
let stderr = '';
child.stderr.on('data', d => { stderr += d.toString(); });
const delay = ms => new Promise(r => setTimeout(r, ms));

async function waitTarget() {
  for (let i = 0; i < 80; i++) {
    try {
      const list = await (await fetch('http://127.0.0.1:' + PORT + '/json/list')).json();
      const t = list.find(x => x.type === 'page' && /pet\.html/.test(x.url || ''));
      if (t && t.webSocketDebuggerUrl) return t;
    } catch (e) { /* */ }
    await delay(250);
  }
  throw new Error('CDP target not ready');
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    const pending = new Map();
    let seq = 0;
    ws.onopen = () => resolve(expr => new Promise((res, rej) => {
      const id = ++seq;
      pending.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: expr, awaitPromise: true, returnByValue: true } }));
    }));
    ws.onerror = () => reject(new Error('ws error'));
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (!m.id || !pending.has(m.id)) return;
      const p = pending.get(m.id); pending.delete(m.id);
      if (m.result && m.result.exceptionDetails) p.rej(new Error(m.result.exceptionDetails.text));
      else p.res(m.result && m.result.result ? m.result.result.value : undefined);
    };
  });
}

(async () => {
  let ok = false;
  let detail = '';
  try {
    const t = await waitTarget();
    const evalIn = await connect(t.webSocketDebuggerUrl);
    await delay(800);
    const started = Date.now();
    let seen = null;
    while (Date.now() - started < 22000) {
      const raw = await evalIn("(()=>{const b=document.getElementById('bubble');return JSON.stringify({text:b.textContent,quote:b.classList.contains('quote'),hidden:b.classList.contains('hidden')})})()");
      const s = JSON.parse(raw);
      if (s.quote && quotes.includes(s.text)) {
        seen = { text: s.text, at: ((Date.now() - started) / 1000).toFixed(1) };
        break;
      }
      await delay(1200);
    }
    if (seen) { ok = true; detail = '首次弹出于 ' + seen.at + 's：' + seen.text; }
    else detail = '22 秒内未观察到金句气泡';
  } catch (e) {
    detail = e.message + ' | ' + stderr.slice(-300);
  } finally {
    try { execSync('taskkill /PID ' + child.pid + ' /T /F', { stdio: 'ignore' }); }
    catch (e) { try { child.kill(); } catch (e2) { /* */ } }
    try { fs.rmSync(testUserData, { recursive: true, force: true }); } catch (e) { /* */ }
    console.log((ok ? 'PASS  ' : 'FAIL  ') + '金句气泡定时弹出 :: ' + detail);
    process.exit(ok ? 0 : 1);
  }
})();
