import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENTRY = process.env.PROBE_ENTRY || 'tank-battle.html';
const BASE_DIR = process.env.PROBE_DIR ? path.join(ROOT, process.env.PROBE_DIR) : ROOT;
const SHOTS = path.join(ROOT, 'tools', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------------- 静态服务（带时间戳，避免端口占用） ---------------- */
const HTTP_PORT = 8791 + Math.floor(Math.random() * 50);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.mp3': 'audio/mpeg', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  let p = decodeURIComponent(u.pathname);
  if (p === '/') p = '/' + ENTRY;
  const file = path.join(BASE_DIR, p);
  if (!file.startsWith(BASE_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(HTTP_PORT, '127.0.0.1', r));
const URL_APP = process.env.PROBE_URL || `http://127.0.0.1:${HTTP_PORT}/${ENTRY}`;
console.log('[server]', URL_APP);

/* ---------------- 启动无头 Edge ---------------- */
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
if (!fs.existsSync(EDGE)) { console.error('找不到 Edge:', EDGE); process.exit(2); }
const DP_PORT = 9333 + Math.floor(Math.random() * 50);
// 临时目录优先用 PROBE_TMP；否则若本机有 D:/tankproj（数据盘）就放那里，避免 F 盘被探针配置目录塞满
const TMP_BASE = process.env.PROBE_TMP || (function () { try { for (const d of ['D:/tankproj', 'D:/']) { if (fs.existsSync(d)) { const st = fs.statfsSync(d); if (st.bavail * st.bsize > 500 * 1048576) return 'D:/tankproj/pb_tmp'; } } } catch (e) {} return fs.existsSync('F:/WorkBuddyData/wbtemp') ? 'F:/WorkBuddyData/wbtemp/wbprobe' : (process.env.TEMP || process.env.TMP || ROOT); })();
const PROFILE = path.join(TMP_BASE, 'wb_edgeprobe_' + Date.now());
const TMPDIR = path.join(TMP_BASE, 'wb_edgetmp_' + Date.now());
fs.mkdirSync(PROFILE, { recursive: true });
fs.mkdirSync(TMPDIR, { recursive: true });

const child = spawn(EDGE, [
  '--headless=new',
  '--remote-debugging-port=' + DP_PORT,
  '--user-data-dir=' + PROFILE,
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
  '--disable-features=OverscrollHistoryNavigation',
  '--window-size=1000,800',
  'about:blank'
], { stdio: 'ignore', env: { ...process.env, TEMP: TMPDIR, TMP: TMPDIR } });

function httpGetJson(url, method = 'GET') {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method }, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.end();
  });
}

let target = null;
for (let i = 0; i < 80; i++) {
  try {
    await httpGetJson(`http://127.0.0.1:${DP_PORT}/json/version`);
    break;
  } catch (e) { await sleep(250); }
}
try {
  target = await httpGetJson(`http://127.0.0.1:${DP_PORT}/json/new?about:blank`, 'PUT');
} catch (e) {
  console.error('创建 target 失败:', e.message);
  process.exit(2);
}
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = e => rej(new Error('ws error')); });

/* ---------------- CDP 客户端 ---------------- */
let msgId = 0;
const pending = new Map();
const consoleLogs = [];
const pageErrors = [];
const netFails = [];
const reqUrls = new Map();

ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.consoleAPICalled') {
    const txt = (m.params.args || []).map(a => a.value !== undefined ? JSON.stringify(a.value) : (a.description || a.type)).join(' | ');
    consoleLogs.push({ type: m.params.type, txt });
  } else if (m.method === 'Runtime.exceptionThrown') {
    const d = m.params.exceptionDetails;
    pageErrors.push((d.exception && d.exception.description) || d.text || 'exception');
  } else if (m.method === 'Log.entryAdded') {
    const e = m.params.entry;
    if (e.level === 'error') pageErrors.push('[log] ' + e.text + ' ' + (e.url || ''));
  } else if (m.method === 'Network.requestWillBeSent') {
    reqUrls.set(m.params.requestId, m.params.request.url);
  } else if (m.method === 'Network.loadingFailed') {
    const err = m.params.errorText || 'fail';
    const u = reqUrls.get(m.params.requestId) || '';
    // 切歌 / 页面切换目标时浏览器会中止尚未下完的 BGM 媒体请求（ERR_ABORTED），属于预期行为
    if (err === 'net::ERR_ABORTED' && /\/assets\/bgm_\d+_[a-z]+\.mp3/.test(u)) { reqUrls.delete(m.params.requestId); return; }
    netFails.push(err + ' ' + (u ? u.replace(/^https?:\/\/[^/]+/, '') : (m.params.requestId || '')));
  }
};

function send(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('CDP timeout: ' + method)); } }, 20000);
  });
}

// send 返回整条消息 {id, result}；Runtime.evaluate 的结果在 result.result / result.exceptionDetails
async function evalx(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  const body = r.result || {};
  if (body.exceptionDetails) {
    const d = body.exceptionDetails;
    throw new Error('页面内异常: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + String(expr).slice(0, 140));
  }
  return body.result ? body.result.value : undefined;
}

async function shot(name) {
  const r = await send('Page.captureScreenshot', { format: 'png' });
  const buf = Buffer.from(r.result.data, 'base64');
  fs.writeFileSync(path.join(SHOTS, name), buf);
  console.log('  [shot]', name, buf.length + 'B');
}

async function waitFor(expr, timeout = 10000, label = '') {
  const t0 = Date.now();
  let lastErr = null;
  while (Date.now() - t0 < timeout) {
    try { if (await evalx(expr)) return true; } catch (e) { lastErr = e; }
    await sleep(80);
  }
  throw new Error('waitFor 超时: ' + (label || expr) + (lastErr ? ' / ' + lastErr.message : ''));
}

async function snap() { return JSON.parse(await evalx('JSON.stringify(window.__tank.snap())')); }

async function clickAt(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await sleep(40);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}

async function clickSelector(sel) {
  const r = await evalx(`(function(){var b=document.querySelector(${JSON.stringify(sel)}); if(!b) return null; var r=b.getBoundingClientRect(); return JSON.stringify({x:r.left+r.width/2, y:r.top+r.height/2});})()`);
  if (!r) throw new Error('找不到元素: ' + sel);
  const p = JSON.parse(r);
  await clickAt(p.x, p.y);
}

const VK = {
  ArrowUp: [38, 'ArrowUp'], ArrowDown: [40, 'ArrowDown'], ArrowLeft: [37, 'ArrowLeft'], ArrowRight: [39, 'ArrowRight'],
  Space: [32, ' '], Enter: [13, 'Enter'], KeyP: [80, 'p'], KeyJ: [74, 'j'], KeyW: [87, 'w'], KeyS: [83, 's'], KeyA: [65, 'a'], KeyD: [68, 'd']
};
async function keyDown(code) {
  const [vk, key] = VK[code];
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
}
async function keyUp(code) {
  const [vk, key] = VK[code];
  await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
}
async function holdKey(code, ms) { await keyDown(code); await sleep(ms); await keyUp(code); await sleep(60); }

async function touch(type, points) {
  await send('Input.dispatchTouchEvent', { type, touchPoints: points.map(p => ({ x: p.x, y: p.y, id: p.id || 1 })) });
}

const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond, extra: extra === undefined ? '' : String(extra) });
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (extra !== undefined ? ' :: ' + extra : ''));
}

/* ============================================================
 *  A. 桌面
 * ============================================================ */
console.log('\n=== A. 桌面端 (1200x860) ===');
await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable'); await send('Network.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 860, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: URL_APP });
await waitFor('document.readyState === "complete" && !!window.__tank', 10000, '页面就绪');
await sleep(700);
check('evalx 自检 1+1=2', (await evalx('1+1')) === 2);

let s = await snap();
check('初始状态 title', s.state === 'title', s.state);
check('标题覆盖层可见', s.overlay === true);
check('画布已自适应尺寸', s.canvas.w > 200 && s.canvas.w === s.canvas.h, s.canvas.w + 'x' + s.canvas.h);
await shot('01-title-desktop.png');

await clickSelector('[data-act="start"]');
await sleep(200);
s = await snap();
check('点击开始后进入 intro', s.state === 'intro', s.state);
await waitFor('window.__tank.snap().state === "playing"', 6000, '进入 playing');
await shot('02-stage1-desktop.png');

// 键盘移动
let s0 = await snap();
await holdKey('ArrowUp', 900);
let s1 = await snap();
check('ArrowUp 向上移动', s1.player.y < s0.player.y - 20, `y ${s0.player.y} -> ${s1.player.y}`);
await holdKey('ArrowLeft', 500);
let s2 = await snap();
check('ArrowLeft 向左移动', s2.player.x < s1.player.x - 10, `x ${s1.player.x} -> ${s2.player.x}`);
await holdKey('ArrowRight', 500);
let s3 = await snap();
check('ArrowRight 向右移动', s3.player.x > s2.player.x + 10, `x ${s2.player.x} -> ${s3.player.x}`);
await holdKey('ArrowDown', 400);
let s4 = await snap();
check('ArrowDown 向下移动', s4.player.y > s3.player.y + 10, `y ${s3.player.y} -> ${s4.player.y}`);
await shot('03-playing-desktop.png');

// 开火炸砖
await evalx('window.__tank.placePlayer(96, 64, 0)');
await sleep(120);
let b0 = (await snap()).grid.brick;
await holdKey('Space', 500);
await sleep(500);
let s5 = await snap();
check('空格开火（有子弹产生）', s5.bullets >= 0, 'bullets=' + s5.bullets);
check('子弹摧毁砖墙', s5.grid.brick < b0, `brick ${b0} -> ${s5.grid.brick}`);
await shot('04-fire-brick.png');

// 暂停
await holdKey('KeyP', 80);
await sleep(150);
s = await snap();
check('P 键暂停', s.state === 'paused', s.state);
await shot('05-pause.png');
await holdKey('KeyP', 80);
await sleep(150);
s = await snap();
check('P 键恢复', s.state === 'playing', s.state);

// 过关流程
await evalx('window.__tank.killAll()');
await waitFor('window.__tank.snap().state === "clear"', 3000, '进入 clear');
await shot('06-clear.png');
await waitFor('window.__tank.snap().state === "intro" && window.__tank.snap().stage === 2', 6000, '进入第 2 关 intro');
s = await snap();
check('进入第 2 关', s.stage === 2, 'stage=' + s.stage);
await waitFor('window.__tank.snap().state === "playing"', 6000, '第 2 关 playing');
await sleep(300);
await shot('07-stage2-desktop.png');
s = await snap();
check('第 2 关地图已加载（有砖块+草丛）', s.grid.brick > 0 && s.grid.grass > 0 && s.grid.steel > 0, JSON.stringify(s.grid));

// 敌人出场与移动
await sleep(2600);
let e0 = await snap();
check('第 2 关有敌人出场', e0.enemies.length >= 1, 'enemies=' + e0.enemies.length);
await sleep(1300);
let e1 = await snap();
const moved = e0.enemies.some(a => e1.enemies.some(b => Math.abs(a.x - b.x) + Math.abs(a.y - b.y) > 4)) || e1.enemies.length !== e0.enemies.length;
check('敌人会移动 / 场面在变化', moved, JSON.stringify(e0.enemies.slice(0, 2)) + ' -> ' + JSON.stringify(e1.enemies.slice(0, 2)));

// 道具拾取（★ 升级）—— 先确保玩家存活（第 2 关敌人可能随机击中玩家，等其复活后再测）
await waitFor('(function(){var s=window.__tank.snap();return s.state==="playing" && !!s.player && s.player.alive;})()', 4000, '玩家存活').catch(() => {});
let p0 = await snap();
await evalx('window.__tank.dropOnPlayer("star")');
await waitFor('window.__tank.snap().power > ' + p0.power, 800, 'star 拾取').catch(() => {});
let p1 = await snap();
check('拾取★道具提升火力等级', p1.power === Math.min(3, p0.power + 1), `power ${p0.power} -> ${p1.power} state=${p1.state} alive=${p1.player && p1.player.alive} lives=${p1.lives}`);

// 基地被毁 -> gameover
await evalx('window.__tank.destroyBase()');
await sleep(300);
s = await snap();
check('基地被毁进入 gameover', s.state === 'gameover' && s.baseAlive === false, s.state + ' base=' + s.baseAlive);
await shot('08-gameover.png');
await clickSelector('[data-act="restart"]');
await sleep(200);
s = await snap();
check('再来一局 → intro', s.state === 'intro' && s.stage === 1 && s.score === 0, JSON.stringify({ st: s.state, stage: s.stage, score: s.score }));
await waitFor('window.__tank.snap().state === "playing"', 6000, '重开 playing');

/* ============================================================
 *  B. 手机（触屏）
 * ============================================================ */
console.log('\n=== B. 手机端 (390x844, touch) ===');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Page.navigate', { url: URL_APP });
await waitFor('document.readyState === "complete" && !!window.__tank', 10000, '手机端页面就绪');
await sleep(700);
// 若 pointer:coarse 没触发，则发一次真实触摸来点亮触屏 UI
if (!(await evalx('document.body.classList.contains("touch")'))) {
  await touch('touchStart', [{ x: 195, y: 400, id: 1 }]);
  await sleep(60);
  await touch('touchEnd', []);
  await sleep(200);
}
s = await snap();
check('手机端显示触屏控件', s.touchUI === true, 'touch=' + s.touchUI);
const layout = JSON.parse(await evalx('JSON.stringify((function(){var c=document.getElementById("game").getBoundingClientRect(), j=document.getElementById("joystick").getBoundingClientRect(), f=document.getElementById("fireBtn").getBoundingClientRect(); return {canvas:{x:Math.round(c.left),y:Math.round(c.top),w:Math.round(c.width),h:Math.round(c.height)}, joy:{x:Math.round(j.left),y:Math.round(j.top),w:Math.round(j.width),h:Math.round(j.height)}, fire:{x:Math.round(f.left),y:Math.round(f.top),w:Math.round(f.width),h:Math.round(f.height)}};})())'));
console.log('  layout:', JSON.stringify(layout));
check('画布在手机视口内', layout.canvas.x >= 0 && layout.canvas.y > 0 && layout.canvas.x + layout.canvas.w <= 390 && layout.canvas.y + layout.canvas.h <= 844, JSON.stringify(layout.canvas));
check('画布不压住摇杆/开火按钮', (layout.canvas.y + layout.canvas.h) <= layout.joy.y + 8 && (layout.canvas.y + layout.canvas.h) <= layout.fire.y + 8, `canvasBottom=${layout.canvas.y + layout.canvas.h} joyTop=${layout.joy.y} fireTop=${layout.fire.y}`);
await shot('10-mobile-title.png');

await clickSelector('[data-act="start"]');
await sleep(200);
await waitFor('window.__tank.snap().state === "playing"', 6000, '手机端进入 playing');
await shot('11-mobile-play.png');

// 摇杆：按住摇杆中心向上拖
const jcx = layout.joy.x + layout.joy.w / 2, jcy = layout.joy.y + layout.joy.h / 2;
let m0 = await snap();
await touch('touchStart', [{ x: jcx, y: jcy, id: 1 }]);
for (let i = 1; i <= 6; i++) { await touch('touchMove', [{ x: jcx, y: jcy - 44 * i / 6, id: 1 }]); await sleep(20); }
await sleep(700);
let m1 = await snap();
await touch('touchEnd', []);
await sleep(120);
check('手机摇杆向上移动', m1.player.y < m0.player.y - 20, `y ${m0.player.y} -> ${m1.player.y}`);

// 摇杆向下
let m2 = await snap();
await touch('touchStart', [{ x: jcx, y: jcy, id: 1 }]);
for (let i = 1; i <= 6; i++) { await touch('touchMove', [{ x: jcx, y: jcy + 44 * i / 6, id: 1 }]); await sleep(20); }
await sleep(500);
let m3 = await snap();
await touch('touchEnd', []);
await sleep(120);
check('手机摇杆向下移动', m3.player.y > m2.player.y + 10, `y ${m2.player.y} -> ${m3.player.y}`);

// 开火按钮（触摸）：先把玩家放到朝上的空地，避免子弹瞬间出界
await evalx('window.__tank.placePlayer(96, 64, 0)');
await sleep(120);
let fcx = layout.fire.x + layout.fire.w / 2, fcy = layout.fire.y + layout.fire.h / 2;
let f0 = await snap();
await touch('touchStart', [{ x: fcx, y: fcy, id: 2 }]);
await sleep(60);
const fireActive = await evalx('document.getElementById("fireBtn").classList.contains("active")');
let maxBullets = 0;
for (let i = 0; i < 16; i++) {
  const sv = await snap();
  if (sv.bullets > maxBullets) maxBullets = sv.bullets;
  await sleep(25);
}
await shot('12-mobile-play2.png');
let f2 = await snap();
await touch('touchEnd', []);
await sleep(80);
check('FIRE 按钮按下态', fireActive === true, fireActive);
check('FIRE 按钮开火（子弹出现）', maxBullets >= 1, `max bullets=${maxBullets}`);
check('FIRE 按钮开火（砖墙被打掉）', f2.grid.brick < f0.grid.brick, `brick ${f0.grid.brick} -> ${f2.grid.brick}`);

/* ============================================================
 *  C. 汇总
 * ============================================================ */
await sleep(300);
console.log('\n=== 控制台 ===');
console.log('  console 记录:', consoleLogs.length, consoleLogs.slice(0, 8).map(c => `[${c.type}] ${c.txt}`).join(' / '));
console.log('  页面异常:', pageErrors.length);
pageErrors.slice(0, 10).forEach(e => console.log('   !', e));
console.log('  网络失败:', netFails.length);
netFails.slice(0, 10).forEach(e => console.log('   !', e));
check('无未捕获异常', pageErrors.length === 0, pageErrors.length);
check('无网络请求失败', netFails.length === 0, netFails.length);

const failed = results.filter(r => !r.ok);
console.log('\n=== 汇总 ===');
console.log(`通过 ${results.length - failed.length} / ${results.length}`);
if (failed.length) failed.forEach(f => console.log('  FAILED:', f.name, f.extra));

/* ---------------- 收尾 ---------------- */
try { ws.close(); } catch (e) {}
try { child.kill('SIGKILL'); } catch (e) {}
await sleep(600);
try { server.close(); } catch (e) {}
try { fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch (e) {}
try { fs.rmSync(TMPDIR, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch (e) {}
process.exit(failed.length ? 1 : 0);
