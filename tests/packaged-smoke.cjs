// 打包产物冒烟：启动 dist/书签小宠/书签小宠.exe，检查原始日志与进程存活
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const exe = path.join(root, 'dist', '书签小宠', '书签小宠.exe');
const userData = path.join(root, 'tests', '.tmp-packaged-userdata');
if (!fs.existsSync(exe)) { console.error('FAIL exe not found: ' + exe); process.exit(1); }
fs.rmSync(userData, { recursive: true, force: true });
fs.mkdirSync(userData, { recursive: true });

const env = Object.assign({}, process.env);
for (const k of Object.keys(env)) if (k.indexOf('ELECTRON_') === 0) delete env[k];
env.PET_USER_DATA = userData;

const child = spawn(exe, ['--no-sandbox'], { cwd: path.dirname(exe), env, stdio: ['ignore', 'pipe', 'pipe'] });
let out = '';
child.stdout.on('data', d => { out += d.toString(); });
child.stderr.on('data', d => { out += d.toString(); });

setTimeout(() => {
  const alive = child.exitCode === null && !child.killed;
  const read = f => { try { return fs.readFileSync(path.join(userData, f), 'utf8').trim(); } catch (e) { return ''; } };
  const boot = read('boot.log');
  const bootErr = read('boot_err.log');
  const ok = alive && boot.indexOf('ready:') >= 0 && boot.indexOf('pet renderer ready') >= 0 && !bootErr;
  console.log(JSON.stringify({
    alive, exitCode: child.exitCode,
    boot: boot.split(/\r?\n/).slice(-4),
    bootErr: bootErr.split(/\r?\n/).filter(Boolean).slice(-3),
    stdio: out.slice(-400)
  }, null, 2));
  try { execSync('taskkill /PID ' + child.pid + ' /T /F', { stdio: 'ignore' }); }
  catch (e) { try { child.kill(); } catch (e2) { /* */ } }
  try { fs.rmSync(userData, { recursive: true, force: true }); } catch (e) { /* */ }
  console.log(ok ? 'PASS 打包产物可启动且资源加载正常' : 'FAIL 打包产物启动异常');
  process.exit(ok ? 0 : 1);
}, 9000);
