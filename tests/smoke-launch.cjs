// 短时启动冒烟测试：启动 9 秒 -> 检查 boot.log -> 结束进程
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const exe = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const logFile = path.join(os.homedir(), 'AppData', 'Roaming', 'bookmark-pet', 'boot.log');
const errFile = path.join(os.homedir(), 'AppData', 'Roaming', 'bookmark-pet', 'boot_err.log');

const env = Object.assign({}, process.env);
for (const key of Object.keys(env)) if (key.indexOf('ELECTRON_') === 0) delete env[key];

const before = fs.existsSync(logFile) ? fs.statSync(logFile).size : 0;
const beforeErr = fs.existsSync(errFile) ? fs.statSync(errFile).size : 0;
const extraArgs = String(process.env.SMOKE_ARGS || '').split(/\s+/).filter(Boolean);
const child = spawn(exe, extraArgs.concat([root]), { env, cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let output = '';
child.stdout.on('data', d => { output += d.toString(); });
child.stderr.on('data', d => { output += d.toString(); });

function tail(file, offset) {
  try {
    const content = fs.readFileSync(file, 'utf8');
    return content.length > offset ? content.slice(offset) : '';
  } catch (e) { return ''; }
}

setTimeout(() => {
  const alive = child.exitCode === null && !child.killed;
  const report = {
    aliveAfter9s: alive,
    exitCode: child.exitCode,
    bootLog: tail(logFile, before).trim(),
    bootErr: tail(errFile, beforeErr).trim(),
    stdio: output.slice(-800)
  };
  console.log(JSON.stringify(report, null, 2));
  if (alive) {
    try { execSync('taskkill /PID ' + child.pid + ' /T /F', { stdio: 'ignore' }); }
    catch (e) { try { child.kill(); } catch (e2) { /* ignore */ } }
  }
  process.exit(0);
}, 9000);
