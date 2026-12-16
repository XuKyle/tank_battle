// 针对音频 / 新道具 / 新敌人 / Mureka BGM 的自动化验证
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

const HTTP_PORT = 8841 + Math.floor(Math.random() * 40);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.mp3': 'audio/mpeg', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  let p = decodeURIComponent(u.pathname);
  if (p === '/') p = '/' + ENTRY;
  const file = path.join(BASE_DIR, p);
  if (!file.startsWith(BASE_DIR) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
  const st = fs.statSync(file);
  const type = MIME[path.extname(file)] || 'application/octet-stream';
  const range = req.headers.range;
  const m = range && /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  if (m) {
    const start = m[1] ? +m[1] : 0;
    let end = m[2] ? +m[2] : st.size - 1;
    end = Math.min(end, st.size - 1);
    res.writeHead(206, { 'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
    fs.createReadStream(file, { start, end }).pipe(res);
    return;
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(r => server.listen(HTTP_PORT, '127.0.0.1', r));
const URL_APP = process.env.PROBE_URL || `http://127.0.0.1:${HTTP_PORT}/${ENTRY}`;
console.log('[server]', URL_APP);

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const DP_PORT = 9381 + Math.floor(Math.random() * 40);
// 临时目录优先用 PROBE_TMP；否则若本机有 D:/tankproj（数据盘）就放那里，避免 F 盘被探针配置目录塞满
const TMP_BASE = process.env.PROBE_TMP || (function () { try { for (const d of ['D:/tankproj', 'D:/']) { if (fs.existsSync(d)) { const st = fs.statfsSync(d); if (st.bavail * st.bsize > 500 * 1048576) return 'D:/tankproj/pb_tmp'; } } } catch (e) {} return fs.existsSync('F:/WorkBuddyData/wbtemp') ? 'F:/WorkBuddyData/wbtemp/wbprobe' : (process.env.TEMP || process.env.TMP || ROOT); })();
const PROFILE = path.join(TMP_BASE, 'wb_edgeprobe_' + Date.now());
const TMPDIR = path.join(TMP_BASE, 'wb_edgetmp_' + Date.now());
fs.mkdirSync(PROFILE, { recursive: true });
fs.mkdirSync(TMPDIR, { recursive: true });
const child = spawn(EDGE, ['--headless=new', '--remote-debugging-port=' + DP_PORT, '--user-data-dir=' + PROFILE, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--window-size=1200,860', 'about:blank'], { stdio: 'ignore', env: { ...process.env, TEMP: TMPDIR, TMP: TMPDIR } });

function httpGetJson(url, method = 'GET') {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method }, res => {
      let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject); req.end();
  });
}
for (let i = 0; i < 80; i++) { try { await httpGetJson(`http://127.0.0.1:${DP_PORT}/json/version`); break; } catch (e) { await sleep(250); } }
const target = await httpGetJson(`http://127.0.0.1:${DP_PORT}/json/new?about:blank`, 'PUT');
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws error')); });

let msgId = 0; const pending = new Map(); const pageErrors = []; const netFails = []; const reqUrls = new Map();
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; pageErrors.push((d.exception && d.exception.description) || d.text || 'exception'); }
  else if (m.method === 'Log.entryAdded') { const e = m.params.entry; if (e.level === 'error') pageErrors.push('[log] ' + e.text + ' ' + (e.url || '')); }
  else if (m.method === 'Network.requestWillBeSent') { reqUrls.set(m.params.requestId, m.params.request.url); }
  else if (m.method === 'Network.loadingFailed') {
    const err = m.params.errorText || 'fail';
    const u = reqUrls.get(m.params.requestId) || '';
    // 切歌时浏览器会中止上一首还没下完的媒体请求（ERR_ABORTED），属于预期行为
    if (err === 'net::ERR_ABORTED' && /\/assets\/bgm_\d+_[a-z]+\.mp3/.test(u)) { reqUrls.delete(m.params.requestId); return; }
    netFails.push(err + (u ? ' ' + u.replace(/^https?:\/\/[^/]+/, '') : ''));
  }
};
function send(method, params) {
  return new Promise((resolve, reject) => {
    const id = ++msgId; pending.set(id, resolve);
    ws.send(JSON.stringify({ id, method, params: params || {} }));
    setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('CDP timeout: ' + method)); } }, 20000);
  });
}
async function evalx(expr) {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  const body = r.result || {};
  if (body.exceptionDetails) throw new Error('页面内异常: ' + ((body.exceptionDetails.exception && body.exceptionDetails.exception.description) || body.exceptionDetails.text) + ' :: ' + String(expr).slice(0, 160));
  return body.result ? body.result.value : undefined;
}
async function snap() { return JSON.parse(await evalx('JSON.stringify(window.__tank.snap())')); }
async function audio() { return JSON.parse(await evalx('JSON.stringify(window.__audio())')); }
async function waitFor(expr, timeout = 10000, label = '') {
  const t0 = Date.now(); let lastErr = null;
  while (Date.now() - t0 < timeout) {
    try { if (await evalx(expr)) return true; } catch (e) { lastErr = e; }
    await sleep(80);
  }
  throw new Error('waitFor 超时: ' + (label || expr) + (lastErr ? ' / ' + lastErr.message : ''));
}
async function clickAt(x, y) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, buttons: 0 });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
  await sleep(40);
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
}
async function clickSelector(sel) {
  const r = await evalx(`(function(){var b=document.querySelector(${JSON.stringify(sel)}); if(!b) return null; var r=b.getBoundingClientRect(); return JSON.stringify({x:r.left+r.width/2, y:r.top+r.height/2});})()`);
  if (!r) throw new Error('找不到元素: ' + sel);
  const p = JSON.parse(r); await clickAt(p.x, p.y);
}
const VK = { ArrowUp: [38, 'ArrowUp'], ArrowDown: [40, 'ArrowDown'], ArrowLeft: [37, 'ArrowLeft'], ArrowRight: [39, 'ArrowRight'], Space: [32, ' '], Enter: [13, 'Enter'], KeyP: [80, 'p'], KeyM: [77, 'm'], KeyH: [72, 'h'], Escape: [27, 'Escape'] };
async function keyDown(code) { const [vk, key] = VK[code]; await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }); }
async function keyUp(code) { const [vk, key] = VK[code]; await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }); }
async function holdKey(code, ms) { await keyDown(code); await sleep(ms); await keyUp(code); await sleep(60); }
async function shotPage(name) {
  const res = await send('Page.captureScreenshot', { format: 'png' });
  const buf = Buffer.from(res.result.data, 'base64');
  fs.writeFileSync(path.join(SHOTS, name), buf);
  console.log('  [shot]', name, buf.length + 'B');
}
async function shotClip(name, sel) {
  const r = JSON.parse(await evalx(`(function(){var b=document.querySelector(${JSON.stringify(sel)}); var r=b.getBoundingClientRect(); return JSON.stringify({x:r.left,y:r.top,width:r.width,height:r.height});})()`));
  const res = await send('Page.captureScreenshot', { format: 'png', clip: { x: r.x, y: r.y, width: r.width, height: r.height, scale: 1 } });
  const buf = Buffer.from(res.result.data, 'base64');
  fs.writeFileSync(path.join(SHOTS, name), buf);
  console.log('  [shot]', name, buf.length + 'B');
}
const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (extra !== undefined ? ' :: ' + extra : ''));
}
async function gotoStage(n) {
  await evalx(`window.__tank.goto(${n})`);
  await waitFor(`window.__tank.snap().state === 'playing' && window.__tank.snap().stage === ${n}`, 8000, '进入第 ' + n + ' 关');
}

await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable'); await send('Network.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 860, deviceScaleFactor: 1, mobile: false });
await send('Page.navigate', { url: URL_APP });
await waitFor('document.readyState === "complete" && !!window.__tank', 10000, '页面就绪');
await sleep(500);

/* ================= D1. 音频 ================= */
console.log('\n=== D1. 音频引擎 ===');
let a = await audio();
check('交互前尚未创建 AudioContext', a.ctx === 'none', a.ctx);

await clickSelector('[data-act="start"]');
await waitFor('window.__tank.snap().state === "playing"', 6000, '进入 playing');
await sleep(300);
a = await audio();
check('点击开始后 AudioContext 运行', a.ctx === 'running', a.ctx);
const t0 = a.time, step0 = a.bgmStep;
await sleep(1200);
a = await audio();
check('音频时钟在走', a.time > t0 + 0.6, `${t0} -> ${a.time}`);
check('BGM 调度在推进（bgmStep 变化）', a.bgmStep !== step0, `${step0} -> ${a.bgmStep}`);
// 等 Mureka mp3 加载
let fileOk = false;
try { await waitFor('window.__audio().filePlaying === true', 8000, 'Mureka BGM 起播'); fileOk = true; } catch (e) {}
a = await audio();
check('Mureka mp3 BGM 已加载并播放（filePlaying）', fileOk, JSON.stringify({ filePlaying: a.filePlaying, fileBroken: a.fileBroken }));
await sleep(1400);
a = await audio();
check('playing 状态 BGM 淡入到目标附近', a.musicVol > 0.36 && a.musicVol <= 0.51, `musicVol=${a.musicVol} want=${a.want}`);

// 暂停 duck
await holdKey('KeyP', 70);
await sleep(900);
a = await audio();
check('暂停时 BGM 压低（duck ≈ 0.16）', Math.abs(a.want - 0.16) < 1e-6 && a.musicVol < 0.26, `musicVol=${a.musicVol} want=${a.want}`);
await holdKey('KeyP', 70);
await sleep(1100);
a = await audio();
check('恢复后 BGM 回到目标', a.musicVol > 0.38, `musicVol=${a.musicVol}`);

/* ---- 5 首 BGM 随机循环 + 压低混音 ---- */
a = await audio();
const startTrack = a.track;
check('BGM 走 5 首歌单（trackCount=5 且当前曲目在清单内）', a.trackCount === 5 && /^assets\/bgm_[1-5]_/.test(a.track || ''), `${a.trackName} (${a.track})`);
check('BGM 混音系数 0.58（playing 时元素音量≈0.29，介于 0.24~0.34，低于音效总线）', Math.abs(a.fileGain - 0.58) < 1e-6 && a.fileVol > 0.24 && a.fileVol < 0.34, `fileVol=${a.fileVol} fileGain=${a.fileGain} musicVol=${a.musicVol}`);
{
  const seq = [startTrack];
  let skipped = 0;
  for (let i = 0; i < 14; i++) {
    const r = await evalx('window.__tank.skipBgm()');
    if (r) skipped++;
    try { await waitFor('window.__audio().filePlaying === true', 12000, '换曲起播'); } catch (e) {}
    await sleep(60);
    seq.push((await audio()).track);
  }
  const short = seq.map(x => x ? x.replace('assets/bgm_', '').replace('.mp3', '') : String(x));
  let adjDup = 0;
  for (let i = 1; i < seq.length; i++) if (seq[i] === seq[i - 1]) adjDup++;
  const chunkOk = [0, 5, 10].every(b => new Set(seq.slice(b, b + 5)).size === 5 && seq.slice(b, b + 5).every(Boolean));
  check('连续换曲 14 次：全部正常起播、相邻两首不重复', skipped === 14 && adjDup === 0 && seq.every(Boolean), JSON.stringify(short));
  check('洗牌袋 3 轮：每连续 5 首恰好 5 首都轮到（随机但不漏播）', chunkOk, JSON.stringify(short));
  a = await audio();
  check('换曲后仍在播放且音量保持压低档', a.filePlaying === true && a.fileVol > 0.24 && a.fileVol < 0.34, `playing=${a.filePlaying} fileVol=${a.fileVol} track=${a.trackName}`);
}
{
  // 自然播完（ended）→ 自动切下一首：回归「一直循环同一首」的 bug（ended 后只换索引没换 src）
  // 不依赖长音频缓冲：页面调试钩子把元素临时换成 0.25s 静音 WAV，等它自然播完触发真实的 ended，
  // 然后必须换回歌单里的下一首并起播（fileSrc === track 证明 src 真的换了，而不仅是索引变了）
  const first = (await audio()).track;
  const hookOk = !!(await evalx('window.__tank.endBgmByShortClip()'));
  let switched = false;
  try {
    await waitFor(`(function(){var a=window.__audio(); return a.filePlaying === true && a.track !== ${JSON.stringify(first)} && a.fileSrc === a.track;})()`, 12000, '自然播完自动切歌');
    switched = true;
  } catch (e) {}
  await sleep(250);
  a = await audio();
  check('自然播完（ended）自动切到下一首并起播（不重播同一首）', hookOk && switched && !!a.track && a.track !== first && a.fileSrc === a.track && a.filePlaying === true, `hook=${hookOk} ${first} -> ${a.track} | fileSrc=${a.fileSrc} | log=${JSON.stringify(a.trackLog.slice(-3))}`);
}

// 引擎声
const c0a = (await audio()).counts;
await keyDown('ArrowUp');
await sleep(350);
const engOn = (await audio()).engine;
await sleep(200);
const midMoving = (await snap()).player.moving;
await keyUp('ArrowUp');
await sleep(450);
const engOff = (await audio()).engine;
check('坦克移动时引擎声开启', engOn === true && midMoving === true, `engine=${engOn} moving=${midMoving}`);
check('停下后引擎声关闭', engOff === false, `engine=${engOff}`);

// 射击 / 砖块 / 钢墙 音效触发
await evalx('window.__tank.placePlayer(96, 64, 0)');
await sleep(100);
await holdKey('Space', 400);
await sleep(450);
let c = (await audio()).counts;
check('开火触发 shoot 音效', (c.shoot || 0) > (c0a.shoot || 0), `shoot ${c0a.shoot || 0} -> ${c.shoot || 0}`);
check('打碎砖墙触发 brick 音效', (c.brick || 0) > 0, `brick=${c.brick || 0}`);

await gotoStage(3);
await evalx('window.__tank.setFreeze(900)');
await evalx('window.__tank.placePlayer(32, 56, 0)');
await sleep(120);
const steelBefore = (await audio()).counts.steel || 0;
await holdKey('Space', 900);
await sleep(300);
c = (await audio()).counts;
check('子弹打钢墙触发金属 steel 音效', (c.steel || 0) > steelBefore, `steel ${steelBefore} -> ${c.steel || 0}`);

/* ================= D2. 新道具 ================= */
console.log('\n=== D2. 新道具 ===');
await gotoStage(1);
await evalx('window.__tank.setPower(0)');
let w = JSON.parse(await evalx('JSON.stringify(window.__tank.weapon())'));
check('基础武器：单发 / 间隔 8', w.maxBullets === 1 && w.fireCd === 8 && w.pierce === 0, JSON.stringify(w));
await evalx('window.__tank.setPower(2)');
await evalx('window.__tank.applyPowerUp("rapid")');
w = JSON.parse(await evalx('JSON.stringify(window.__tank.weapon())'));
let s = await snap();
check('弹链：射速翻倍 + 同屏多一发', w.maxBullets === 3 && w.fireCd === 4 && s.buffs.rapid > 700, JSON.stringify(w) + ' rapid=' + s.buffs.rapid);
check('增益条显示「速射」', s.buffHTML.indexOf('速射') >= 0, s.buffHTML);
await evalx('window.__tank.applyPowerUp("pierce")');
w = JSON.parse(await evalx('JSON.stringify(window.__tank.weapon())'));
s = await snap();
check('穿甲弹：武器贯穿标记 + 计时', w.pierce === 2 && s.buffs.pierce > 700, `pierce=${w.pierce} timer=${s.buffs.pierce}`);
await evalx('window.__tank.applyPowerUp("frost")');
s = await snap();
check('寒霜：减速计时生效并显示', s.buffs.slow > 400 && s.buffHTML.indexOf('冰缓') >= 0, `slow=${s.buffs.slow} buff=${s.buffHTML}`);

// 护盾：挡一次伤害
await gotoStage(1);
await evalx('window.__tank.applyPowerUp("shield")');
s = await snap();
const lives0 = s.lives;
check('护盾：获得 1 层并显示', s.buffs.shield === 1 && s.buffHTML.indexOf('护盾') >= 0, `shield=${s.buffs.shield}`);
await evalx('window.__tank.hurt(false)');
await sleep(120);
s = await snap();
check('护盾抵挡一次伤害：坦克存活、护盾清零、生命不减', s.player.alive === true && s.buffs.shield === 0 && s.lives === lives0, JSON.stringify({ alive: s.player.alive, shield: s.buffs.shield, lives: s.lives }));
await evalx('window.__tank.hurt(true)');
await sleep(120);
s = await snap();
check('护盾耗尽后再受击才会损命', s.player.alive === false && s.lives === lives0 - 1, JSON.stringify({ alive: s.player.alive, lives: s.lives }));

// 幸运箱
await gotoStage(1);
await evalx('window.__tank.setPower(0)');
await evalx('window.__tank.spawnEnemyAt("basic", 32, 150, false)');
await sleep(150);
const sb = await snap();
await evalx('window.__tank.applyPowerUp("crate")');
await sleep(150);
const sa = await snap();
const changed = sa.power !== sb.power || sa.lives !== sb.lives || sa.enemiesKilled !== sb.enemiesKilled || sa.buffs.rapid > 0 || sa.buffs.pierce > 0 || sa.buffs.slow > 0 || sa.buffs.shield > 0 || sa.freeze > 0 || sa.wall > 0 || (sa.player && sa.player.invuln > sb.player.invuln + 100);
check('幸运箱：一次生效 2 种其他道具', changed, JSON.stringify({ before: { power: sb.power, lives: sb.lives, kill: sb.enemiesKilled }, after: { power: sa.power, lives: sa.lives, kill: sa.enemiesKilled, buffs: sa.buffs, freeze: sa.freeze, wall: sa.wall, invuln: sa.player && sa.player.invuln } }));

// 穿甲弹实战：一枪贯穿两辆
await gotoStage(2);
await evalx('window.__tank.setFreeze(1200)');
await evalx('window.__tank.clearTanks()');
await evalx('window.__tank.placePlayer(80, 88, 0)');
await evalx('window.__tank.spawnEnemyAt("basic", 80, 24, false); window.__tank.spawnEnemyAt("basic", 80, 56, false)');
await evalx('window.__tank.applyPowerUp("pierce")');
await sleep(120);
let e0 = await snap();
check('穿甲测试：场上有 2 辆敌坦克', e0.enemies.length === 2, 'n=' + e0.enemies.length);
await keyDown('Space'); await sleep(40); await keyUp('Space'); // 只点一发
await sleep(800);
let e0b = await snap();
console.log('    [debug] pierce 单发后敌人:', JSON.stringify(e0b.enemies.map(e => ({x:e.x,y:e.y,hp:e.hp}))), 'buffs', JSON.stringify(e0b.buffs));
let e1 = await snap();
check('穿甲弹一枪贯穿并击毁 2 辆', e1.enemies.length === 0, 'remaining=' + e1.enemies.length);
// 对照：不带穿甲只死 1 辆（重进本关清掉增益）
await gotoStage(2);
await evalx('window.__tank.setFreeze(1200)');
await evalx('window.__tank.clearTanks()');
await evalx('window.__tank.placePlayer(80, 88, 0)');
await evalx('window.__tank.spawnEnemyAt("basic", 80, 24, false); window.__tank.spawnEnemyAt("basic", 80, 56, false)');
await sleep(120);
await keyDown('Space'); await sleep(40); await keyUp('Space'); // 只点一发
await sleep(800);
let e2 = await snap();
check('对照：普通子弹只击毁 1 辆', e2.enemies.length === 1, 'remaining=' + e2.enemies.length);

/* ================= D2b. 月亮 / 太阳 ================= */
console.log('\n=== D2b. 月亮 & 太阳 ===');
// ---- 月亮：场上高级兵全部降为普通坦克 ----
await gotoStage(2);
await evalx('window.__tank.setFreeze(2000)');
await evalx('window.__tank.clearTanks()');
await evalx('window.__tank.spawnEnemyAt("elite", 24, 24, false)');
await evalx('window.__tank.spawnEnemyAt("armor", 56, 24, false)');
await evalx('window.__tank.spawnEnemyAt("bomber", 88, 24, false)');
await evalx('window.__tank.spawnEnemyAt("sniper", 120, 24, false)');
await evalx('window.__tank.spawnEnemyAt("rapid", 152, 24, false)');
await sleep(100);
const m0 = await snap();
check('月亮前场上 5 辆均为高级兵（含 6 血精英 / 4 血重甲）', m0.enemies.length === 5 && m0.enemies.some(e => e.type === 'elite' && e.maxHp === 6) && m0.enemies.some(e => e.type === 'armor' && e.maxHp === 4), JSON.stringify(m0.enemies.map(e => e.type + ':' + e.maxHp)));
await evalx('window.__tank.applyPowerUp("moon")');
await sleep(120);
const m1 = await snap();
check('月亮：计时生效并显示在增益条', m1.buffs.moon > 500 && m1.buffHTML.indexOf('月亮') >= 0, `moon=${m1.buffs.moon} buff=${m1.buffHTML}`);
check('月亮：场上 5 辆高级兵全部变成最低级普通坦克（1 血 / 单发 / 无破钢 / 非狙击）',
  m1.enemies.length === 5 && m1.enemies.every(e => e.type === 'basic' && e.hp === 1 && e.maxHp === 1 && e.burst === 1 && e.bulletPower === 1 && e.onlyAligned === false),
  JSON.stringify(m1.enemies.map(e => ({ t: e.type, hp: e.hp, b: e.burst, bp: e.bulletPower }))));
// 月亮期间新刷出的敌坦克也都是普通坦克（第 8 关波次不含 basic）
await gotoStage(8);
await evalx('window.__tank.setFreeze(3000)');
await evalx('window.__tank.placePlayer(96, 192, 0)');
await evalx('window.__tank.applyPowerUp("moon")');
let mSpawn = null;
for (let i = 0; i < 50; i++) { await sleep(100); const sv = await snap(); if (sv.enemies.some(e => e.type === 'basic')) { mSpawn = sv; break; } }
check('月亮：第 8 关期间新刷出的坦克全部是最低级普通坦克', !!mSpawn && mSpawn.enemies.length > 0 && mSpawn.enemies.every(e => e.type === 'basic' && e.maxHp === 1), mSpawn ? JSON.stringify(mSpawn.enemies.map(e => e.type)) : '未观察到刷兵');

// ---- 月亮：敌坦克移速减半（实测位移比） ----
async function enemyTravel(moonOn) {
  await gotoStage(3);
  await evalx('window.__tank.clearTanks()');
  await evalx('window.__tank.setInvuln(0)');
  await evalx(moonOn ? 'window.__tank.setMoon(100000)' : 'window.__tank.setMoon(0)');
  await evalx('window.__tank.spawnEnemyAt("basic", 0, 0, false)');
  const y0 = (await snap()).enemies[0].y;
  await sleep(230);
  const en = (await snap()).enemies[0];
  return en ? en.y - y0 : 0;
}
const mv0 = await enemyTravel(false);
const mv1 = await enemyTravel(true);
const mvRatio = mv1 / Math.max(1, mv0);
check('月亮：敌方坦克移动速度减半（实测位移比 ≈0.5）', mv0 >= 8 && mvRatio > 0.35 && mvRatio < 0.68, `常速 ${mv0}px → 月亮 ${mv1}px（${mvRatio.toFixed(2)}）`);

// ---- 月亮：敌方子弹速度减半（实测位移比） ----
async function enemyBulletTravel(moonOn) {
  await gotoStage(1);
  await evalx('window.__tank.setFreeze(100000); window.__tank.clearTanks(); window.__tank.clearBullets(); window.__tank.setInvuln(0)');
  await evalx(moonOn ? 'window.__tank.setMoon(100000)' : 'window.__tank.setMoon(0)');
  await evalx('window.__tank.enemyFireTest("basic", 4, -4, 1)');   // 沿第 1 行顶部空旷通道向右飞
  const b0 = JSON.parse(await evalx('JSON.stringify(window.__tank.bulletsInfo())')).find(b => b.side === 'enemy');
  await sleep(240);
  const list = JSON.parse(await evalx('JSON.stringify(window.__tank.bulletsInfo())')).filter(b => b.side === 'enemy');
  return (b0 && list.length) ? list[list.length - 1].x - b0.x : 0;
}
const bv0 = await enemyBulletTravel(false);
const bv1 = await enemyBulletTravel(true);
const bvRatio = bv1 / Math.max(1, bv0);
check('月亮：敌方子弹速度减半（实测位移比 ≈0.5）', bv0 >= 8 && bvRatio > 0.35 && bvRatio < 0.68, `常速 ${bv0}px → 月亮 ${bv1}px（${bvRatio.toFixed(2)}）`);

// ---- 太阳：临时满火力 + 一击必杀 ----
await gotoStage(2);
await evalx('window.__tank.setFreeze(2000); window.__tank.clearTanks(); window.__tank.placePlayer(80, 88, 0); window.__tank.setPower(1); window.__tank.setInvuln(0)');
const sunA = await snap();
check('太阳前：火力等级 1（单发）', sunA.power === 1 && (await snap()).buffs.sun === 0, 'power=' + sunA.power);
await evalx('window.__tank.applyPowerUp("sun")');
await sleep(100);
const sunB = await snap();
const wSun = JSON.parse(await evalx('JSON.stringify(window.__tank.weapon())'));
check('太阳：临时升为最高火力（等级 3 / 双发 / 破钢弹）并显示增益条', sunB.power === 3 && wSun.maxBullets === 2 && wSun.power === 2 && wSun.speed === 4 && sunB.buffs.sun > 350 && sunB.buffHTML.indexOf('太阳') >= 0, JSON.stringify({ power: sunB.power, weapon: wSun, sun: sunB.buffs.sun, buff: sunB.buffHTML }));
await evalx('window.__tank.spawnEnemyAt("elite", 80, 56, false)');
await sleep(120);
await keyDown('Space'); await sleep(40); await keyUp('Space');
await sleep(700);
const sunC = await snap();
check('太阳：一枪秒杀 6 血精英坦克（一击必杀）', sunC.enemies.length === 0 && sunC.enemiesKilled > sunA.enemiesKilled, JSON.stringify({ enemies: sunC.enemies, killed: sunA.enemiesKilled + '->' + sunC.enemiesKilled }));
// 对照：不带太阳，同样一枪只打掉 1 点装甲
await gotoStage(2);
await evalx('window.__tank.setFreeze(2000); window.__tank.clearTanks(); window.__tank.placePlayer(80, 88, 0); window.__tank.setPower(0); window.__tank.setInvuln(0)');
await evalx('window.__tank.spawnEnemyAt("elite", 80, 56, false)');
await sleep(120);
await keyDown('Space'); await sleep(40); await keyUp('Space');
await sleep(700);
const sunCtl = await snap();
check('对照：不带太阳时一枪只打掉精英 1 点装甲（剩 5 血）', sunCtl.enemies.length === 1 && sunCtl.enemies[0].hp === 5, JSON.stringify(sunCtl.enemies.map(e => ({ t: e.type, hp: e.hp }))));

// ---- 太阳：无敌 + 结束后恢复火力等级 ----
await gotoStage(1);
await evalx('window.__tank.setFreeze(2000); window.__tank.clearTanks(); window.__tank.setInvuln(0); window.__tank.applyPowerUp("sun")');
const invA = await snap();
await evalx('window.__tank.hurt(true)');
await sleep(120);
const invB = await snap();
check('太阳：无敌期间受击不掉命、不破盾', invB.player.alive === true && invB.lives === invA.lives && invB.buffs.shield === 0 && invB.buffs.sun > 0, JSON.stringify({ alive: invB.player.alive, lives: invA.lives + '->' + invB.lives, sun: invB.buffs.sun }));
await gotoStage(1);
await evalx('window.__tank.setFreeze(2000); window.__tank.clearTanks(); window.__tank.setPower(1); window.__tank.setSun(45)');
const restA = await snap();
check('太阳（短时）：火力临时拉到 3 级', restA.power === 3 && restA.buffs.sun > 0, `power=${restA.power} sun=${restA.buffs.sun}`);
await sleep(1400);
const restB = await snap();
check('太阳结束：火力恢复为发动前的 1 级且增益条消失', restB.power === 1 && restB.buffs.sun === 0 && restB.buffHTML.indexOf('太阳') < 0, `power=${restB.power} sun=${restB.buffs.sun} buff=${restB.buffHTML}`);

// ---- 月亮 / 太阳 场地特效（像素均值 + 截图） ----
async function canvasMean() {
  return JSON.parse(await evalx(`(function(){var cv=document.getElementById('game'), g=cv.getContext('2d'); var d=g.getImageData(0,0,cv.width,cv.height).data; var r=0,gg=0,b=0,n=0; for(var i=0;i<d.length;i+=4*17){ r+=d[i]; gg+=d[i+1]; b+=d[i+2]; n++; } return JSON.stringify({r:+(r/n).toFixed(2),g:+(gg/n).toFixed(2),b:+(b/n).toFixed(2)});})()`));
}
await gotoStage(1);
await evalx('window.__tank.setFreeze(100000); window.__tank.clearTanks(); window.__tank.placePlayer(96, 120, 0); window.__tank.setInvuln(0); window.__tank.setPower(0)');
await evalx('window.__tank.spawnEnemyAt("elite", 24, 48, false); window.__tank.spawnEnemyAt("armor", 96, 48, false); window.__tank.spawnEnemyAt("sniper", 168, 48, false); window.__tank.spawnEnemyAt("rapid", 48, 80, false); window.__tank.spawnEnemyAt("basic", 152, 80, false)');
await sleep(300);
const pxBase = await canvasMean();
await evalx('window.__tank.applyPowerUp("moon")');
await sleep(1150);
const pxMoon = await canvasMean();
await shotClip('34-moon-effect.png', '#game');
const dB = pxMoon.b - pxBase.b, dR = pxMoon.r - pxBase.r;
check('月亮场地特效：银蓝色月光罩（蓝通道增幅明显大于红通道，画面整体提亮）', dB > 3 && dB > dR + 2, `base=${JSON.stringify(pxBase)} moon=${JSON.stringify(pxMoon)} ΔR=${dR.toFixed(1)} ΔB=${dB.toFixed(1)}`);
await gotoStage(1);
await evalx('window.__tank.setFreeze(100000); window.__tank.clearTanks(); window.__tank.placePlayer(96, 120, 0); window.__tank.setInvuln(0); window.__tank.setPower(0)');
await evalx('window.__tank.spawnEnemyAt("elite", 24, 48, false); window.__tank.spawnEnemyAt("armor", 96, 48, false); window.__tank.spawnEnemyAt("sniper", 168, 48, false)');
await sleep(300);
const pxBase2 = await canvasMean();
await evalx('window.__tank.applyPowerUp("sun")');
await sleep(1150);
const pxSun = await canvasMean();
await shotClip('35-sun-effect.png', '#game');
const sR = pxSun.r - pxBase2.r, sB = pxSun.b - pxBase2.b;
check('太阳场地特效：金色光罩（红通道增幅明显大于蓝通道）', sR > 3 && sR > sB + 2, `base=${JSON.stringify(pxBase2)} sun=${JSON.stringify(pxSun)} ΔR=${sR.toFixed(1)} ΔB=${sB.toFixed(1)}`);

/* ================= D3. 新敌人 ================= */
console.log('\n=== D3. 新敌人 / 强度 ===');
const info = JSON.parse(await evalx('JSON.stringify({elite:window.__tank.typeInfo("elite"),bomber:window.__tank.typeInfo("bomber"),rapid:window.__tank.typeInfo("rapid"),sniper:window.__tank.typeInfo("sniper"),armor:window.__tank.typeInfo("armor")})'));
check('精英：6 血 + 双发 + 破钢弹', info.elite.hp === 6 && info.elite.burst === 2 && info.elite.bulletPower === 2 && info.elite.isElite, JSON.stringify({ hp: info.elite.hp, burst: info.elite.burst, bp: info.elite.bulletPower }));
check('突击：三连发', info.rapid.burst === 3 && info.rapid.burstGap === 9, 'burst=' + info.rapid.burst);
check('狙击：仅对准时开火 + 高弹速', info.sniper.onlyAligned === true && info.sniper.bulletSpeed > 4, 'speed=' + info.sniper.bulletSpeed);
check('爆破：破钢弹 + 2 血', info.bomber.bulletPower === 2 && info.bomber.hp === 2, JSON.stringify({ bp: info.bomber.bulletPower, hp: info.bomber.hp }));
check('重甲：4 血 + 分段装甲', info.armor.hp === 4 && info.armor.isArmor, 'hp=' + info.armor.hp);

await evalx('window.__tank.goto(8)');
const q = JSON.parse(await evalx('JSON.stringify(window.__tank.queue())'));
const qKeys = Object.keys(q);
const qSum = qKeys.reduce((n, k) => n + q[k], 0);
check('第 8 关波次共 20 辆且含全部新增兵种', qSum === 20 && q.bomber > 0 && q.sniper > 0 && q.elite > 0 && q.rapid > 0 && q.armor > 0, JSON.stringify(q));

// 爆破兵能炸穿钢墙，普通兵不能
await gotoStage(3);
await evalx('window.__tank.setFreeze(1500)');
await evalx('window.__tank.clearTanks()');
await sleep(100);
let g0 = await snap();
await evalx('window.__tank.enemyFireTest("basic", 32, 56, 0)');
await sleep(800);
let g1 = await snap();
check('普通敌弹打钢墙不破', g1.grid.steel === g0.grid.steel, `steel ${g0.grid.steel} -> ${g1.grid.steel}`);
await evalx('window.__tank.enemyFireTest("bomber", 32, 56, 0)');
await sleep(1000);
let g2 = await snap();
check('爆破兵敌弹可击穿钢墙', g2.grid.steel < g1.grid.steel, `steel ${g1.grid.steel} -> ${g2.grid.steel}`);

// 闪光坦克掉道具
await gotoStage(1);
await evalx('window.__tank.setFreeze(1500)');
await evalx('window.__tank.clearTanks()');
await evalx('window.__tank.placePlayer(64, 176, 0)');
await evalx('window.__tank.spawnEnemyAt("basic", 64, 144, true)');
await sleep(120);
await holdKey('Space', 500);
await sleep(450);
let d1 = await snap();
check('闪光坦克被击毁后掉落道具', d1.powerUp !== null && d1.enemies.every(e => !e.bonus), JSON.stringify({ powerUp: d1.powerUp, enemies: d1.enemies.map(e => ({ type: e.type, bonus: e.bonus, spawning: e.spawning })) }));

// 突击兵连发观察
await gotoStage(1);
await evalx('window.__tank.clearTanks()');
await evalx('window.__tank.placePlayer(64, 176, 0)');
await evalx('window.__tank.spawnEnemyAt("rapid", 64, 144, false)');
let sawBurst = false;
for (let i = 0; i < 320; i++) {
  const sv = await snap();
  if (sv.enemies.some(e => e.type === 'rapid' && e.burstLeft > 0)) { sawBurst = true; break; }
  await sleep(30);
}
check('突击兵实战中打出三连发（观察到 burstLeft>0）', sawBurst);

/* ================= D3b. 草丛半遮挡 ================= */
console.log('\n=== D3b. 草丛半遮挡 ===');
await gotoStage(2);
await evalx('window.__tank.setFreeze(100000)');
await evalx('window.__tank.clearTanks()');
await evalx('window.__tank.setInvuln(0)');   // 关掉出生无敌闪烁，保证逐帧像素稳定
let gs = await snap();
check('第 2 关存在草丛', gs.grid.grass > 0, 'grass=' + gs.grid.grass);
async function grabGrass(tag) {
  await sleep(140);
  await evalx(`(function(){
    var cv = document.getElementById('game'), g = cv.getContext('2d'), k = cv.width / 208;
    window.__px = window.__px || {};
    window.__px['${tag}'] = Array.from(g.getImageData(Math.round(16 * k), Math.round(80 * k), Math.round(32 * k), Math.round(32 * k)).data);
  })()`);
}
// 四帧同区域（第 2 关左上草丛 x16..48,y80..112）：
//   E0 空地+无草  E 空草  F 坦克+无草（坦克全可见）  T 坦克在草丛里
await evalx('window.__tank.placePlayer(120, 176, 0); window.__tank.showGrass(false)');
await grabGrass('E0');
await evalx('window.__tank.showGrass(true)');
await grabGrass('E');
await evalx('window.__tank.placePlayer(24, 88, 0); window.__tank.showGrass(false)');
await grabGrass('F');
await evalx('window.__tank.showGrass(true)');
await grabGrass('T');
await shotClip('32-grass-inside.png', '#game');
const gsStat = JSON.parse(await evalx(`(function(){
  var E0 = window.__px.E0, E = window.__px.E, T = window.__px.T, F = window.__px.F;
  var n = 0, num = 0, den = 0, seen = 0, emptyD = 0, m = 0;
  for (var i = 0; i < E.length; i += 4) {
    emptyD += Math.abs(E[i]-E0[i]) + Math.abs(E[i+1]-E0[i+1]) + Math.abs(E[i+2]-E0[i+2]); m++;
    var mask = Math.abs(F[i]-E0[i]) + Math.abs(F[i+1]-E0[i+1]) + Math.abs(F[i+2]-E0[i+2]);
    if (mask < 36) continue;                       // 坦克轮廓像素（有坦克 vs 纯地面）
    n++;
    num += Math.abs(T[i]-F[i]) + Math.abs(T[i+1]-F[i+1]) + Math.abs(T[i+2]-F[i+2]);
    den += Math.abs(E[i]-F[i]) + Math.abs(E[i+1]-F[i+1]) + Math.abs(E[i+2]-F[i+2]);
    if (Math.abs(T[i]-E[i]) + Math.abs(T[i+1]-E[i+1]) + Math.abs(T[i+2]-E[i+2]) > 20) seen++;
  }
  return JSON.stringify({ sil: n, cover: +(num / Math.max(1, den)).toFixed(3), seenPct: +(100 * seen / Math.max(1, n)).toFixed(1), emptyMean: +(emptyD / m).toFixed(1), info: window.__tank.grassInfo() });
})()`));
check('无坦克时草丛仍是完整不透明的一整块', gsStat.emptyMean > 40, `meanDiff=${gsStat.emptyMean}`);
check('坦克在草丛里仍能透出轮廓（≥55% 轮廓像素与空草丛明显不同）', gsStat.seenPct >= 55, `seenPct=${gsStat.seenPct}% 轮廓像素=${gsStat.sil}`);
check('只是半遮挡不是全透明（实测草丛残留不透明度≈0.45，介于 0.37~0.55）', gsStat.cover >= 0.37 && gsStat.cover <= 0.55 && gsStat.info.cover === 0.55, `cover=${gsStat.cover} 配置 GRASS_COVER=${gsStat.info.cover}`);
await evalx('window.__tank.placePlayer(120, 176, 0)');
await sleep(150);
await shotClip('33-grass-stage2.png', '#game');

/* ================= D3c. 30 关 / Boss 战 ================= */
console.log('\n=== D3c. 30 关 / Boss 战 ===');
async function grabRegion(lx, ly, lw, lh) {
  return JSON.parse(await evalx(`(function(){var cv=document.getElementById('game'), g=cv.getContext('2d'), k=cv.width/208; var w=Math.round(${lw}*k), h=Math.round(${lh}*k); var d=g.getImageData(Math.round(${lx}*k),Math.round(${ly}*k),w,h).data; return JSON.stringify({w:w,h:h,d:Array.from(d)});})()`));
}
function regionDiffCount(a, b, x0, y0, x1, y1, thr) {
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * a.w + x) * 4;
    const dv = Math.abs(a.d[i] - b.d[i]) + Math.abs(a.d[i + 1] - b.d[i + 1]) + Math.abs(a.d[i + 2] - b.d[i + 2]);
    if (dv > thr) n++;
  }
  return n;
}
async function bossArena(type, bx, by, px, py, dir) {
  await gotoStage(5);
  await evalx(`window.__tank.setFreeze(100000); window.__tank.clearTanks(); window.__tank.clearGrid(); window.__tank.clearBullets(); window.__tank.setInvuln(0); window.__tank.placePlayer(${px}, ${py}, ${dir || 0})`);
  await evalx(`window.__tank.spawnEnemyAt("${type}", ${bx}, ${by}, false)`);
  await evalx('window.__tank.dismissBossBanner(); window.__tank.bossSkill("lock")');
}

// ---- 结构：30 关 / 16 张地图 / 6 位 Boss ----
const st0 = await snap();
const bt = JSON.parse(await evalx('JSON.stringify(window.__tank.bossTypes())'));
const btKeys = Object.keys(bt);
const abilAll = {};
btKeys.forEach(k => { for (const a in bt[k].abil) if (bt[k].abil[a]) abilAll[a] = true; });
check('共 30 关 / 16 张地图 / 30 条波次', st0.totalStages === 30 && st0.mapCount === 16 && st0.waveCount === 30, JSON.stringify({ stages: st0.totalStages, maps: st0.mapCount, waves: st0.waveCount }));
check('6 位 Boss 能力覆盖：连射 / 四向 / 反弹罩 / 隐身 / 追踪弹 / 激光', btKeys.length === 6 && ['rapid', 'cross', 'shield', 'stealth', 'homing', 'laser'].every(a => abilAll[a]) && !!bt.boss_final.abil.laser && !!bt.boss_phantom.abil.stealth, 'keys=' + btKeys.join(','));
check('普通形态 Boss 概率默认 0.07（后续关卡随机当小兵）', Math.abs(st0.normalBossChance - 0.07) < 1e-6, 'chance=' + st0.normalBossChance);

// ---- 逐关检查 30 关队列：每关 20 辆；Boss 关恰为第 5/10/15/20/25/30 关且 Boss 排第 10 个出场，非 Boss 关不含 Boss ----
const bossExpect = { 5: 'boss_thunder', 10: 'boss_phantom', 15: 'boss_prism', 20: 'boss_storm', 25: 'boss_void', 30: 'boss_final' };
let all20 = true, bossRuleOk = true, nonBossOk = true;
const bossMap = {};
for (let n = 1; n <= 30; n++) {
  await evalx(`window.__tank.goto(${n})`);
  const sv = await snap();
  if (sv.queue.length !== 20) all20 = false;
  const bk = sv.queue.filter(x => bt[x]);
  if (n % 5 === 0) {
    if (bk.length !== 1 || sv.queue[9] !== bossExpect[n]) bossRuleOk = false;
    bossMap[n] = sv.queue[9];
  } else if (bk.length !== 0) nonBossOk = false;
}
check('30 关波次每关都是 20 辆（Boss 关 = 1 Boss + 19 普通兵）', all20);
check('Boss 关恰为第 5/10/15/20/25/30 关，且 Boss 固定在第 10 个出场', bossRuleOk, JSON.stringify(bossMap));
check('其余 24 关均不含 Boss', nonBossOk);

// ---- Boss 首次以关卡 Boss 登场：横幅提示 ----
await gotoStage(5);
await evalx('window.__tank.setFreeze(100000); window.__tank.despawnEnemies()');
let bInfo = null;
for (let i = 0; i < 12; i++) {
  const sv = await snap();
  const be = sv.enemies.find(e => e.bossType);
  if (be) { bInfo = { e: be, spawned: sv.enemiesSpawned, banner: sv.bossBanner }; break; }
  await evalx('window.__tank.despawnEnemies(); window.__tank.spawnNext()');
  await sleep(12);
}
check('第 5 关第 10 个出场的是 Boss 雷暴（isBoss / 16 血）', !!bInfo && bInfo.spawned === 10 && bInfo.e.bossType === 'boss_thunder' && bInfo.e.isBoss === true && bInfo.e.normalBoss === false && bInfo.e.maxHp === 16, bInfo ? JSON.stringify({ spawned: bInfo.spawned, t: bInfo.e.bossType, isBoss: bInfo.e.isBoss, hp: bInfo.e.maxHp }) : '未刷出 Boss');
check('Boss 首次以关卡 Boss 登场时弹出中央横幅提示（名称 + 能力说明）', !!bInfo && !!bInfo.banner && bInfo.banner.name === '雷暴' && !!bInfo.banner.desc && bInfo.banner.t < 10, JSON.stringify(bInfo && bInfo.banner));
await sleep(220);
await shotClip('36-boss-banner.png', '#game');
await sleep(2800);
check('Boss 登场横幅约 2.7 秒后自动消失', (await snap()).bossBanner === null, JSON.stringify((await snap()).bossBanner));

// 普通兵登场不弹横幅
await gotoStage(1);
await evalx('window.__tank.setFreeze(100000); window.__tank.despawnEnemies(); window.__tank.spawnNext()');
const n1 = await snap();
check('普通兵登场不弹 Boss 横幅', n1.bossBanner === null && n1.enemies.length >= 1 && n1.enemies.every(e => !e.bossType), JSON.stringify({ banner: n1.bossBanner, enemies: n1.enemies.map(e => e.type) }));

// ---- 已出场 Boss 在后续关卡以普通坦克随机出现（调试强制触发） ----
await gotoStage(6);
await evalx('window.__tank.setFreeze(100000); window.__tank.despawnEnemies(); window.__tank.forceNormalBoss()');
let nbInfo = null;
for (let i = 0; i < 14; i++) {
  const sv = await snap();
  const ne = sv.enemies.find(e => e.normalBoss);
  if (ne) { nbInfo = { e: ne, spawned: sv.enemiesSpawned, banner: sv.bossBanner, state: sv }; break; }
  await evalx('window.__tank.despawnEnemies(); window.__tank.spawnNext()');
  await sleep(12);
}
check('普通形态 Boss：后续关卡以普通兵身份出现（雷暴 · 5 血 / 1500 分 · 不弹横幅）',
  !!nbInfo && nbInfo.e.bossType === 'boss_thunder' && nbInfo.e.normalBoss === true && nbInfo.e.isBoss === false && nbInfo.e.maxHp === 5 && nbInfo.e.score === 1500 && nbInfo.banner === null && nbInfo.state.normalBossSpawned === true,
  nbInfo ? JSON.stringify({ t: nbInfo.e.bossType, nb: nbInfo.e.normalBoss, isBoss: nbInfo.e.isBoss, hp: nbInfo.e.maxHp, score: nbInfo.e.score, banner: nbInfo.banner, spawned: nbInfo.spawned }) : '未刷出');

// ---- Boss 血条：移到画布外独立条，不再遮挡战场最上面一行 ----
await bossArena('boss_thunder', 16, 8, 120, 184, 0);   // Boss 直接站在最顶行（y=8）
await evalx('window.__tank.damage("boss_thunder", 2)');
await sleep(300);
const bb = JSON.parse(await evalx(`JSON.stringify((function(){
  var c=document.getElementById('game').getBoundingClientRect();
  var hud=document.getElementById('hud').getBoundingClientRect();
  var row=document.getElementById('bossRow').getBoundingClientRect();
  var bar=document.getElementById('bossBar');
  var br=bar.getBoundingClientRect();
  return { canvasTop: Math.round(c.top), hudBottom: Math.round(hud.bottom), rowTop: Math.round(row.top), rowBottom: Math.round(row.bottom),
    barBottom: Math.round(br.bottom), barShown: bar.classList.contains('show'), name: document.getElementById('bossName').textContent,
    fill: document.getElementById('bossFill').style.width, snapBar: window.__tank.snap().bossBar, state: window.__tank.snap().state };
})())`));
check('Boss 血条移到画布外的独立条（HUD 与画布之间，不与战场重叠）', bb.barShown && bb.name === '雷暴' && bb.rowTop >= bb.hudBottom - 1 && bb.rowBottom <= bb.canvasTop + 1 && bb.barBottom <= bb.canvasTop + 1, JSON.stringify(bb));
check('Boss 血条随掉血更新（2/16 伤害后约 88%）且不占画布像素', bb.snapBar.shown === true && bb.snapBar.name === '雷暴' && bb.snapBar.pct === 88 && bb.fill === '88%', JSON.stringify(bb.snapBar) + ' fill=' + bb.fill);
await shotPage('41-bossbar-above-canvas.png');
await evalx('window.__tank.damage("boss_thunder", 999)');
await sleep(300);
check('Boss 被击败后血条隐藏', (await snap()).bossBar.shown === false, JSON.stringify((await snap()).bossBar));

// ---- Boss 技能：四向散射 ----
await bossArena('boss_thunder', 96, 72, 96, 184, 0);
await evalx('window.__tank.bossSkill("cross")');
await sleep(25);
const crossB = JSON.parse(await evalx('JSON.stringify(window.__tank.bulletsInfo())')).filter(b => b.side === 'enemy' && b.owner === 'boss_thunder');
const crossDirs = crossB.map(b => b.dir).sort().join(',');
check('Boss 四向散射：一次向上下左右各射出 1 发', crossB.length === 4 && crossDirs === '0,1,2,3', `n=${crossB.length} dirs=${crossDirs}`);

// ---- Boss 技能：高速连射 ----
await bossArena('boss_thunder', 96, 72, 96, 184, 0);
await evalx('window.__tank.setFreeze(0); window.__tank.bossSkill("rapid")');
await sleep(420);
const rapSv = await snap();
const rapB = JSON.parse(await evalx('JSON.stringify(window.__tank.bulletsInfo())')).filter(b => b.side === 'enemy' && b.owner === 'boss_thunder');
check('Boss 高速连射：一轮 5 发近间隔连射（burstLeft 打空）', rapB.length >= 4 && rapSv.enemies[0].boss.burstLeft === 0, `bullets=${rapB.length} burstLeft=${rapSv.enemies[0].boss.burstLeft}`);

// ---- Boss 技能：反弹护罩 ----
await bossArena('boss_prism', 96, 56, 96, 168, 0);
await evalx('window.__tank.bossSkill("shield")');
const sh0 = await snap();
check('反弹护罩：张开时护罩状态开启', sh0.enemies[0].boss.shieldOn === true, 'shieldOn=' + sh0.enemies[0].boss.shieldOn);
const shLives = sh0.lives;
await keyDown('Space'); await sleep(40); await keyUp('Space');
let sawRef = false, hpAfter = -1;
for (let i = 0; i < 46; i++) {
  await sleep(25);
  const bl = JSON.parse(await evalx('JSON.stringify(window.__tank.bulletsInfo())'));
  if (bl.some(b => b.side === 'enemy' && b.dir === 2)) {
    const svv = await snap();
    sawRef = true; hpAfter = svv.enemies[0].hp; break;
  }
}
const shSnap = await snap();
check('反弹护罩：玩家子弹被弹回（反转成向下飞回的敌方子弹），Boss 不掉血、玩家不受伤', sawRef && hpAfter === 28 && shSnap.lives === shLives, `reflected=${sawRef} hp=${hpAfter} lives=${shLives}->${shSnap.lives}`);

// ---- Boss 技能：隐身（像素级验证车体消失、结束后恢复） ----
await bossArena('boss_phantom', 96, 88, 40, 176, 0);
await sleep(120);
const ckA = await grabRegion(84, 76, 40, 40);
await evalx('window.__tank.bossSkill("cloak")');
await sleep(90);
const ckB = await grabRegion(84, 76, 40, 40);
const ckSnap = await snap();
const ckDiff = regionDiffCount(ckA, ckB, 0, 0, 80, 80, 40);
check('隐身：开启后车体完全隐形（坦克区域像素变化显著）', ckSnap.enemies[0].boss.cloakOn === true && ckDiff > 300, `cloakOn=${ckSnap.enemies[0].boss.cloakOn} 变化像素=${ckDiff}`);
await shotClip('37-boss-phantom-cloak.png', '#game');
await evalx('window.__tank.bossSkill("uncloak")');
await sleep(70);
const ckC = await grabRegion(84, 76, 40, 40);
const ckSnap2 = await snap();
const ckBack = regionDiffCount(ckB, ckC, 0, 0, 80, 80, 40);
check('隐身结束后车体与光环重新显现', ckSnap2.enemies[0].boss.cloakOn === false && ckBack > 300, '解除隐身后变化像素=' + ckBack);

// ---- Boss 技能：追踪弹（绕砖墙改道 / 可被玩家子弹抵消） ----
await bossArena('boss_phantom', 96, 48, 96, 176, 0);
for (let c = 10; c <= 15; c++) await evalx(`window.__tank.setTile(${c}, 14, "brick")`);
await evalx('window.__tank.bossSkill("homing")');
const hm0 = JSON.parse(await evalx('JSON.stringify(window.__tank.bulletsInfo())')).filter(b => b.homing);
await sleep(700);
const hm1 = JSON.parse(await evalx('JSON.stringify(window.__tank.bulletsInfo())')).filter(b => b.homing);
check('追踪弹：自动绕过砖墙改道追向玩家（不撞墙消失，横向绕行）',
  hm0.length === 1 && hm0[0].homing === true && hm0[0].side === 'enemy' && hm1.length === 1 && (Math.abs(hm1[0].x - hm0[0].x) >= 6 || hm1[0].dir !== 2),
  JSON.stringify({ before: hm0[0] && { x: hm0[0].x, y: hm0[0].y, dir: hm0[0].dir }, after: hm1[0] && { x: hm1[0].x, y: hm1[0].y, dir: hm1[0].dir } }));
await shotClip('38-boss-homing.png', '#game');

await bossArena('boss_phantom', 96, 64, 96, 176, 0);
const livesH = (await snap()).lives;
await evalx('window.__tank.bossSkill("homing")');
await keyDown('Space'); await sleep(1500); await keyUp('Space');
await sleep(200);
const hAfter = await snap();
const hBullets = JSON.parse(await evalx('JSON.stringify(window.__tank.bulletsInfo())')).filter(b => b.homing);
check('追踪弹可被玩家子弹抵消（持续对射后追踪弹消失且不掉命）', hBullets.length === 0 && hAfter.player.alive === true && hAfter.lives === livesH, JSON.stringify({ homing: hBullets.length, lives: livesH + '->' + hAfter.lives, alive: hAfter.player.alive }));

// ---- Boss 技能：蓄力激光（命中 / 躲开两路验证） ----
await bossArena('boss_prism', 16, 80, 168, 80, 0);
for (let c = 4; c <= 9; c++) await evalx(`window.__tank.setTile(${c}, 11, "brick")`);
await evalx('window.__tank.setFreeze(0)');
const l0 = await snap();
await evalx('window.__tank.bossSkill("laser")');
const lPhase = (await snap()).enemies[0].boss.laserPhase;
let lSaw2 = false, lLives = null;
const lt0 = Date.now();
while (Date.now() - lt0 < 1600) {
  const sv = await snap();
  const bd = sv.enemies[0] && sv.enemies[0].boss;
  if (bd && bd.laserPhase === 2) lSaw2 = true;
  if (sv.lives < l0.lives) { lLives = sv.lives; break; }
  await sleep(35);
}
await sleep(150);
const l1 = await snap();
check('激光：先蓄力预警（phase 1）再发射（phase 2）', lPhase === 1 && lSaw2, `phase=${lPhase} saw2=${lSaw2}`);
check('激光：命中同排玩家（-1 命）并烧掉整排砖墙', lLives === l0.lives - 1 && l1.grid.brick < l0.grid.brick, `lives ${l0.lives}->${lLives} brick ${l0.grid.brick}->${l1.grid.brick}`);

await bossArena('boss_prism', 16, 80, 168, 80, 0);
await evalx('window.__tank.setFreeze(0)');
const lg0 = await snap();
await evalx('window.__tank.bossSkill("laser"); window.__tank.placePlayer(168, 24, 0)');
let dSaw2 = false;
const dt0 = Date.now();
while (Date.now() - dt0 < 1600) {
  const sv = await snap();
  const bd = sv.enemies[0] && sv.enemies[0].boss;
  if (bd && bd.laserPhase === 2) { dSaw2 = true; break; }
  await sleep(35);
}
await sleep(550);
const lg1 = await snap();
check('激光：蓄力期间及时走位可躲开（不掉命）', dSaw2 && lg1.lives === lg0.lives && lg1.player.alive === true, `saw2=${dSaw2} lives ${lg0.lives}->${lg1.lives}`);

// ---- 月亮：Boss 不被降级（普通兵照常变普通） ----
await bossArena('boss_final', 96, 88, 40, 176, 0);
await evalx('window.__tank.spawnEnemyAt("sniper", 24, 88, false); window.__tank.setMoon(100000)');
const mo = await snap();
const moBoss = mo.enemies.find(e => e.bossType);
const moOther = mo.enemies.find(e => !e.bossType);
check('月亮：Boss 不会被降级为普通坦克（保留终焉身份与 58 血），普通兵照常被降级', !!moBoss && moBoss.bossType === 'boss_final' && moBoss.isBoss === true && moBoss.maxHp === 58 && !!moOther && moOther.type === 'basic', JSON.stringify(mo.enemies.map(e => ({ t: e.type, bt: e.bossType, hp: e.maxHp }))));

// ---- 太阳：一击必杀对 Boss 无效（仍按正常 1 点装甲结算） ----
await bossArena('boss_final', 96, 88, 40, 176, 0);
await evalx('window.__tank.applyPowerUp("sun"); window.__tank.damage("boss_final", 1)');
await sleep(60);
const sunBoss = await snap();
check('太阳：一击必杀对 Boss 无效（一枪只扣 1 点装甲，58 血终焉剩 57）', sunBoss.buffs.sun > 0 && sunBoss.enemies.length === 1 && sunBoss.enemies[0].isBoss === true && sunBoss.enemies[0].hp === 57, JSON.stringify(sunBoss.enemies.map(e => ({ t: e.type, hp: e.hp, max: e.maxHp }))));

// ---- Boss 外观辨识度：轮廓外有旋转红金警示光环（普通敌坦克没有） ----
await bossArena('boss_thunder', 96, 88, 40, 176, 0);
await sleep(140);
const auA = await grabRegion(76, 68, 56, 56);
await evalx('window.__tank.despawnEnemies()');
await sleep(35);
const auB = await grabRegion(76, 68, 56, 56);
const auraOut = regionDiffCount(auA, auB, 24, 40, 39, 72, 40) + regionDiffCount(auA, auB, 73, 40, 88, 72, 40) + regionDiffCount(auA, auB, 40, 24, 72, 39, 40);
check('Boss 外观辨识度：坦克轮廓外带红金警示光环 + 四角尖刺（普通敌坦克没有）', auraOut > 45, '轮廓外光环变化像素=' + auraOut);

// ---- 月亮：敌方坦克不再带光环（像素验证：车体仍绘制，但车体轮廓外一圈无额外亮环） ----
await gotoStage(2);
await evalx('window.__tank.setFreeze(100000); window.__tank.clearTanks(); window.__tank.clearGrid(); window.__tank.clearBullets(); window.__tank.setInvuln(0); window.__tank.placePlayer(40, 176, 0)');
await evalx('window.__tank.applyPowerUp("moon")');
await sleep(420);
const moonSnap0 = await snap();
await evalx('window.__tank.spawnEnemyAt("basic", 96, 96, false)');
await sleep(100);
let haloIn = 0, haloOut = 1e9;
// 连拍 6 组「有坦克 / 无坦克」像素对：月光尘粒会缓慢飘动，取环带差异最小的一组排除干扰
for (let k = 0; k < 6; k++) {
  const hA = await grabRegion(84, 84, 40, 40);
  await evalx('window.__tank.despawnEnemies()');
  await sleep(30);
  const hB = await grabRegion(84, 84, 40, 40);
  const inn = regionDiffCount(hA, hB, 24, 24, 56, 56, 30);
  const out = regionDiffCount(hA, hB, 8, 24, 23, 56, 30) + regionDiffCount(hA, hB, 57, 24, 72, 56, 30) + regionDiffCount(hA, hB, 24, 8, 56, 23, 30);
  if (inn > haloIn) haloIn = inn;
  if (out < haloOut) haloOut = out;
  await evalx('window.__tank.spawnEnemyAt("basic", 96, 96, false)');
  await sleep(70);
}
check('月亮：敌方坦克本体照常绘制', moonSnap0.buffs.moon > 0 && haloIn > 200, `moon=${moonSnap0.buffs.moon} 车体变化像素=${haloIn}`);
check('月亮：敌方坦克不再带银白光环（车体轮廓外一圈无明显亮环；仅允许零星月光尘 ≤90 像素）', haloOut <= 90, '环带变化像素=' + haloOut);

// ---- 寒霜：不再给敌方变蓝灰色（像素完全一致），但减速仍生效 ----
await gotoStage(2);
await evalx('window.__tank.setFreeze(100000); window.__tank.clearTanks(); window.__tank.clearGrid(); window.__tank.clearBullets(); window.__tank.setInvuln(0); window.__tank.placePlayer(40, 176, 0)');
await evalx('window.__tank.spawnEnemyAt("basic", 96, 96, false)');
await sleep(100);
const frA = await grabRegion(84, 84, 40, 40);
await evalx('window.__tank.setSlow(100000)');
await sleep(160);
const frB = await grabRegion(84, 84, 40, 40);
const frSnap = await snap();
const frostPix = regionDiffCount(frA, frB, 0, 0, 80, 80, 8);
check('寒霜：敌方坦克不再变色（减速期间坦克像素与平时完全一致）', frSnap.buffs.slow > 0 && frostPix === 0, `slow=${frSnap.buffs.slow} 变色像素=${frostPix}`);

async function slowTravel(on) {
  await gotoStage(3);
  await evalx('window.__tank.setFreeze(0); window.__tank.clearTanks(); window.__tank.clearGrid(); window.__tank.clearBullets(); window.__tank.setMoon(0); window.__tank.setInvuln(100000); window.__tank.placePlayer(40, 176, 0)');
  await evalx(on ? 'window.__tank.setSlow(100000)' : 'window.__tank.setSlow(0)');
  await evalx('window.__tank.spawnEnemyAt("fast", 0, 0, false)');
  await sleep(50);
  const a = (await snap()).enemies[0];
  await sleep(260);
  const b = (await snap()).enemies[0];
  return b.y - a.y;
}
const sl0 = await slowTravel(false);
const sl1 = await slowTravel(true);
const slRatio = sl1 / Math.max(1, sl0);
check('寒霜：只保留减速效果（实测位移比 ≈0.45）', sl0 >= 12 && slRatio > 0.28 && slRatio < 0.62, `常速 ${sl0}px → 寒霜 ${sl1}px（${slRatio.toFixed(2)}）`);

// ---- 六位 Boss 外观合照（供人工核对辨识度；用 enemyHold 定住而不是时钟，以便展示各自原配色） ----
await gotoStage(5);
await evalx('window.__tank.setFreeze(0); window.__tank.setEnemyHold(true); window.__tank.clearTanks(); window.__tank.clearGrid(); window.__tank.clearBullets(); window.__tank.setInvuln(100000); window.__tank.placePlayer(96, 184, 0)');
const galleryBoss = ['boss_thunder', 'boss_phantom', 'boss_prism', 'boss_storm', 'boss_void', 'boss_final'];
for (let i = 0; i < galleryBoss.length; i++) {
  await evalx(`window.__tank.spawnEnemyAt("${galleryBoss[i]}", ${24 + i * 32}, 64, false); window.__tank.dismissBossBanner()`);
}
await sleep(140);
await shotClip('39-boss-gallery.png', '#game');
await evalx('window.__tank.setEnemyHold(false)');

// ---- 通关：通过第 30 关触发胜利 ----
await gotoStage(30);
await evalx('window.__tank.killAll()');
let vic = null;
try {
  await waitFor('window.__tank.snap().state === "victory"', 9000, '第 30 关清场后进入胜利');
  vic = await snap();
} catch (e) {}
const vicTxt = vic ? await evalx('document.body.textContent') : '';
check('第 30 关通关后触发胜利结算（不会进入第 31 关）', !!vic && vic.state === 'victory' && vic.stage === 31 && vicTxt.includes('通过了全部 30 关'), vic ? JSON.stringify({ state: vic.state, stage: vic.stage, has30: vicTxt.includes('通过了全部 30 关') }) : '未进入 victory');

// ---- 水面：FC 原版风格亮蓝底 + 白色浪花 + 循环水纹动画 ----
await gotoStage(7);
await evalx('window.__tank.setFreeze(100000); window.__tank.clearTanks(); window.__tank.clearBullets()');
await sleep(160);
const wSnap = await snap();
const wA = await grabRegion(0, 80, 32, 8);
await sleep(250);
const wB = await grabRegion(0, 80, 32, 8);
let wr = 0, wg = 0, wb = 0, wn = 0;
for (let i = 0; i < wA.d.length; i += 4) { wr += wA.d[i]; wg += wA.d[i + 1]; wb += wA.d[i + 2]; wn++; }
wr /= wn; wg /= wn; wb /= wn;
const wAnim = regionDiffCount(wA, wB, 0, 0, 64, 16, 12);
check('水面：第 7 关存在水域，呈 FC 风格亮蓝底（蓝通道远高于红通道）', wSnap.grid.water > 0 && wb > 120 && wb > wr + 70, `water=${wSnap.grid.water} meanRGB=${wr.toFixed(0)},${wg.toFixed(0)},${wb.toFixed(0)}`);
check('水面：像素浪花水纹随时间流动（相邻帧像素变化）', wAnim > 30, '变化像素=' + wAnim);
await shotClip('40-water-fc.png', '#game');

/* ================= D4. 画廊截图 ================= */
console.log('\n=== D4. 画廊截图 ===');
await gotoStage(1);
await evalx('window.__tank.setFreeze(0)');
await evalx('window.__tank.clearTanks()');
await evalx('window.__tank.setPower(3)');
const row1 = [['basic', 8, 24], ['fast', 40, 24], ['power', 72, 24], ['armor', 104, 24], ['rapid', 136, 24], ['sniper', 168, 24]];
const row2 = [['bomber', 40, 56], ['elite', 72, 56], ['basic', 152, 56, true]];
for (const [t, x, y, b] of row1) await evalx(`window.__tank.spawnEnemyAt("${t}", ${x}, ${y}, ${!!b})`);
for (const [t, x, y, b] of row2) await evalx(`window.__tank.spawnEnemyAt("${t}", ${x}, ${y}, ${!!b})`);
await evalx('window.__tank.placePlayer(104, 88, 1)');
await sleep(50);
await shotClip('20-gallery-desktop.png', '#game');
await evalx('window.__tank.clearTanks(); window.__tank.powerGallery(true)');
await sleep(60);
await shotClip('22-powerup-gallery.png', '#game');
await evalx('window.__tank.powerGallery(false)');
await evalx('window.__tank.spawnEnemyAt("elite", 72, 56, false); window.__tank.spawnEnemyAt("sniper", 152, 56, false); window.__tank.spawnEnemyAt("bomber", 40, 56, false)');
await evalx('window.__tank.applyPowerUp("shield"); window.__tank.applyPowerUp("rapid"); window.__tank.applyPowerUp("pierce")');
await evalx('window.__tank.dropOnPlayer("frost")');
await sleep(80);
await shotClip('21-gallery-desktop2.png', '#game');

/* ================= D5. 图鉴 / 说明（桌面） ================= */
console.log('\n=== D5. 图鉴 / 说明 ===');
await gotoStage(1);
await evalx('window.__tank.clearTanks()');
await clickSelector('#btnHelp');
await sleep(300);
let h = await snap();
check('HUD ? 按钮打开图鉴并暂停游戏', h.help === true && h.state === 'paused', `help=${h.help} state=${h.state}`);
const hp = JSON.parse(await evalx(`JSON.stringify({powers:document.querySelectorAll('#helpPowers .help-item').length, enemies:document.querySelectorAll('#helpEnemies .help-item').length, bosses:document.querySelectorAll('#helpBosses .help-item').length, canv:document.querySelectorAll('#help .help-item canvas').length, text:document.getElementById('help').textContent})`));
check('图鉴列出 14 种道具（含渡水）', hp.powers === 14 && hp.text.includes('渡水'), 'powers=' + hp.powers);
check('图鉴列出 8 种敌方坦克', hp.enemies === 8, 'enemies=' + hp.enemies);
check('图鉴列出 6 位 Boss（雷暴 / 幽影 / 棱镜 / 风暴 / 虚空 / 终焉）', hp.bosses === 6 && ['雷暴', '幽影', '棱镜', '风暴', '虚空', '终焉'].every(n => hp.text.includes(n)), 'bosses=' + hp.bosses);
check('图鉴含 28 个图标画布与关键说明（含月亮 / 太阳 / 渡水 / 本地存档 / Boss 机制 / 30 关 / Boss 免疫规则）', hp.canv === 28 && hp.text.includes('护盾') && hp.text.includes('穿甲弹') && hp.text.includes('幸运箱') && hp.text.includes('渡水') && hp.text.includes('本地存档') && hp.text.includes('月亮') && hp.text.includes('太阳') && hp.text.includes('精英') && hp.text.includes('爆破') && hp.text.includes('装甲 ×6') && hp.text.includes('Boss 机制') && hp.text.includes('反弹护罩') && hp.text.includes('追踪弹') && hp.text.includes('30 关') && hp.text.includes('警报') && hp.text.includes('不受月亮') && hp.text.includes('不会被太阳一击必杀') && hp.text.includes('警示光环'), 'canv=' + hp.canv);
await shotPage('23-help-desktop.png');
await clickSelector('#help [data-help="close"]');
await sleep(300);
h = await snap();
check('关闭图鉴后恢复 playing', h.help === false && h.state === 'playing', `help=${h.help} state=${h.state}`);
await holdKey('KeyH', 70);
await sleep(250);
h = await snap();
check('H 键打开图鉴', h.help === true, 'help=' + h.help);
await holdKey('Escape', 70);
await sleep(250);
h = await snap();
check('Esc 关闭图鉴并回到 playing', h.help === false && h.state === 'playing', `help=${h.help} state=${h.state}`);

// 标题页入口
await send('Page.navigate', { url: URL_APP });
await waitFor('document.readyState === "complete" && !!window.__tank', 10000);
await sleep(500);
await clickSelector('[data-act="help"]');
await sleep(300);
h = await snap();
check('标题页「图鉴·说明」按钮可打开', h.help === true && h.state === 'title', `help=${h.help} state=${h.state}`);
await clickSelector('#help [data-help="close"]');
await sleep(250);
h = await snap();
check('标题页关闭图鉴后仍停在标题页', h.help === false && h.state === 'title' && h.overlay === true, `help=${h.help} state=${h.state} overlay=${h.overlay}`);

/* ================= D6. 手机端 HUD / 图鉴 ================= */
console.log('\n=== D6. 手机端 HUD / 图鉴 ===');
await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
await send('Page.navigate', { url: URL_APP });
await waitFor('document.readyState === "complete" && !!window.__tank', 10000);
await sleep(700);
const hud = JSON.parse(await evalx(`JSON.stringify((function(){var h=document.getElementById('hud'); var gs=h.querySelectorAll('.hud-group'); return {sw:h.scrollWidth, cw:h.clientWidth, left:Math.round(gs[0].getBoundingClientRect().left), right:Math.round(gs[1].getBoundingClientRect().right), inner:innerWidth, touch:document.body.classList.contains('touch')};})())`));
check('手机端 HUD 含 3 个按钮且不溢出', hud.sw <= hud.cw + 1 && hud.right <= hud.inner + 1 && hud.left >= 0, JSON.stringify(hud));
await shotPage('24-mobile-title.png');
await clickSelector('[data-act="start"]');
await waitFor('window.__tank.snap().state === "playing"', 7000, '手机端进入 playing');
await clickSelector('#btnHelp');
await sleep(350);
const mh = JSON.parse(await evalx(`JSON.stringify((function(){var c=document.querySelector('.help-card'); var r=c.getBoundingClientRect(); return {show:document.getElementById('help').classList.contains('show'), cw:c.clientWidth, sw:c.scrollWidth, top:Math.round(r.top), bottom:Math.round(r.bottom), innerH:innerHeight, innerW:innerWidth, state:window.__tank.snap().state, powers:document.querySelectorAll('#helpPowers .help-item').length};})())`));
check('手机端图鉴打开、卡片不横向溢出且在视口内', mh.show && mh.sw <= mh.cw + 1 && mh.top >= 0 && mh.bottom <= mh.innerH && mh.powers === 14, JSON.stringify(mh));
check('手机端打开图鉴时游戏暂停', mh.state === 'paused', mh.state);
await shotPage('25-mobile-help.png');
await evalx('(function(){var c=document.querySelector(".help-card"); c.scrollTop = c.scrollHeight;})()');
await sleep(250);
await shotPage('26-mobile-help-bottom.png');
await clickSelector('#help [data-help="close"]');
await sleep(300);
h = await snap();
check('手机端关闭图鉴后恢复 playing', h.help === false && h.state === 'playing', `help=${h.help} state=${h.state}`);

/* ================= D7. 画风皮肤（默认原版像素 / 可选新插画风） ================= */
console.log('\n=== D7. 画风皮肤（默认像素·可选插画） ===');
await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 860, deviceScaleFactor: 1, mobile: false });
await send('Emulation.setTouchEmulationEnabled', { enabled: false });
await send('Page.navigate', { url: URL_APP });
await waitFor('document.readyState === "complete" && !!window.__tank', 10000);
await sleep(400);
let sk = await snap();
check('默认画风为原版经典像素风（skin=pixel、无图集失败、tb_skin 未被强制写入）', sk.skin === 'pixel' && sk.skinAtlasFailed === false, `skin=${sk.skin} ready=${sk.skinReady} failed=${sk.skinAtlasFailed}`);
// 进一局，记录原版像素风画面
await clickSelector('[data-act="start"]');
await waitFor('window.__tank.snap().state === "playing"', 7000, '进入 playing');
await sleep(250);
await shotClip('42-skin-classic-pixel.png', '#game');
// 图鉴里的画风切换按钮（可选皮肤入口）
await clickSelector('#btnHelp');
await sleep(300);
const skBtn = JSON.parse(await evalx(`JSON.stringify((function(){var b=document.querySelector('[data-skin-toggle]'); return {has:!!b, text:b?b.textContent.trim():'', state:window.__tank.snap().help};})())`));
check('图鉴内有画风切换按钮（默认像素风时文案提示可切到新插画风）', skBtn.has && skBtn.text.includes('插画') && skBtn.state === true, JSON.stringify(skBtn));
await evalx(`document.querySelector('[data-skin-toggle]').click()`);
await sleep(450);
let sp = await snap();
const ls1 = await evalx(`localStorage.getItem('tb_skin')`);
check('图鉴点一下切到新插画风（skin=ill、图集就绪、写入 localStorage）', sp.skin === 'ill' && sp.skinReady === true && ls1 === 'ill', `skin=${sp.skin} ready=${sp.skinReady} ls=${ls1}`);
const btnTxt2 = await evalx(`document.querySelector('[data-skin-toggle]') ? document.querySelector('[data-skin-toggle]').textContent : ''`);
check('切换后按钮文案变为「切换到经典像素风（原版）」', String(btnTxt2).includes('像素'), 'btn=' + btnTxt2);
await clickSelector('#help [data-help="close"]');
await sleep(250);
await shotClip('43-skin-illustration.png', '#game');
// 再切回原版
await clickSelector('#btnHelp');
await sleep(300);
await evalx(`document.querySelector('[data-skin-toggle]').click()`);
await sleep(350);
let sp2 = await snap();
const ls2 = await evalx(`localStorage.getItem('tb_skin')`);
check('再点一下切回原版像素风并持久化（skin=pixel、tb_skin=pixel）', sp2.skin === 'pixel' && sp2.skinReady === false && ls2 === 'pixel', `skin=${sp2.skin} ready=${sp2.skinReady} ls=${ls2}`);
await clickSelector('#help [data-help="close"]');
await sleep(250);
// URL 单次预览入口：?skin=ill 只对本次生效，不覆盖已保存偏好（tb_skin=pixel）
const uSep = URL_APP.includes('?') ? '&' : '?';
await send('Page.navigate', { url: URL_APP + uSep + 'skin=ill' });
await waitFor('document.readyState === "complete" && !!window.__tank', 10000);
await waitFor('window.__tank.snap().skinReady === true', 6000, '?skin=ill 图集加载');
await sleep(250);
const urlSkin = await snap();
const ls3 = await evalx(`localStorage.getItem('tb_skin')`);
check('?skin=ill 单次预览插画风生效且不覆盖已保存偏好（tb_skin 仍为 pixel）', urlSkin.skin === 'ill' && urlSkin.skinReady === true && ls3 === 'pixel', `skin=${urlSkin.skin} ls=${ls3}`);
await send('Page.navigate', { url: URL_APP });
await waitFor('document.readyState === "complete" && !!window.__tank', 10000);
await sleep(400);
const backSkin = await snap();
check('去掉 ?skin=ill 重新打开后回到已保存的原版像素风', backSkin.skin === 'pixel' && backSkin.skinReady === false, `skin=${backSkin.skin} ready=${backSkin.skinReady}`);
// 调试接口双向切换
await evalx(`window.__tank.setSkin('ill')`);
await sleep(300);
const dbgI = await snap();
await evalx(`window.__tank.setSkin('pixel')`);
await sleep(150);
const dbgP = await snap();
check('调试接口 setSkin 可双向切换（ill ↔ pixel）', dbgI.skin === 'ill' && dbgI.skinReady === true && dbgP.skin === 'pixel' && dbgP.skinReady === false, `${dbgI.skin} -> ${dbgP.skin}`);

/* ================= D8. 本地进度 / 选关 + 渡水道具 ================= */
console.log('\n=== D8. 本地进度·选关 + 渡水 ===');
// 1) 干净存档 + 重新打开
await evalx("localStorage.removeItem('tank_progress')");
await send('Page.navigate', { url: URL_APP });
await waitFor('document.readyState === "complete" && !!window.__tank', 10000);
await sleep(450);
let d8_st0 = await snap();
check('初始本地进度为空（标题页、无通关记录、最远只到第 1 关）', d8_st0.state === 'title' && d8_st0.progress && d8_st0.progress.cleared.length === 0 && d8_st0.progress.highest === 0 && d8_st0.progress.reached === 1, JSON.stringify(d8_st0.progress));
const d8_wm = JSON.parse(await evalx(`JSON.stringify([1,2,5,7,8,13,16,21,23,29,30].map(function(n){ return [n, window.__tank.hasWater(n)]; }))`));
check('有水关卡 = 第 5/7/13/16/21/23/29 关（其余不含水）', JSON.stringify(d8_wm.filter(function (x) { return x[1]; }).map(function (x) { return x[0]; })) === JSON.stringify([5,7,13,16,21,23,29]), JSON.stringify(d8_wm));

// 2) 标题页「选 关」：未通关时只有第 1 关可点
const d8_hasStageBtn = await evalx("!!document.querySelector('#overlay [data-act=\"stages\"]')");
await clickSelector('#overlay [data-act="stages"]');
await sleep(220);
const d8_pick0 = JSON.parse(await evalx(`JSON.stringify((function(){ var p=document.getElementById('stagePick'); var bs=p?p.querySelectorAll('.sp-btn'):[]; var on=0, lock=0; for(var i=0;i<bs.length;i++){ if(bs[i].classList.contains('on')) on++; else lock++; } var s1=document.querySelector('.sp-btn[data-stage="1"]'), s2=document.querySelector('.sp-btn[data-stage="2"]'); return {hasBtn:!!document.querySelector('#overlay [data-act="stages"]'), hidden:p?p.hidden:null, total:bs.length, on:on, lock:lock, s1:s1?s1.disabled:null, s2:s2?s2.disabled:null}; })())`));
check('标题页有「选 关」按钮与 30 关网格；未通关时仅第 1 关可点（其余锁定）', d8_hasStageBtn && d8_pick0.hidden === false && d8_pick0.total === 30 && d8_pick0.on === 1 && d8_pick0.lock === 29 && d8_pick0.s1 === false && d8_pick0.s2 === true, JSON.stringify(d8_pick0));

// 3) 从选关面板点第 1 关开始，清场通关 → 自动存档
await clickSelector('.sp-btn[data-stage="1"]');
await waitFor('window.__tank.snap().state === "playing" && window.__tank.snap().stage === 1', 9000, '选关面板点第 1 关进入第 1 关');
await evalx('window.__tank.killAll()');
await waitFor('window.__tank.snap().state === "clear"', 5000, '第 1 关清场进入 clear');
const d8_saved1 = JSON.parse(String(await evalx("localStorage.getItem('tank_progress')") || 'null'));
check('通关第 1 关自动写入 localStorage（tank_progress.cleared=[1]）', !!d8_saved1 && Array.isArray(d8_saved1.cleared) && d8_saved1.cleared.indexOf(1) >= 0, JSON.stringify(d8_saved1));
await waitFor('window.__tank.snap().stage === 2 && window.__tank.snap().state === "playing"', 12000, '自动进入第 2 关');
const d8_pr2 = (await snap()).progress;
check('进入第 2 关即记为「到过」（progress.reached=2，无需先通关）', d8_pr2.reached === 2, JSON.stringify(d8_pr2));
await evalx('window.__tank.killAll()');
await waitFor('window.__tank.snap().stage === 3 && window.__tank.snap().state === "playing"', 12000, '自动进入第 3 关');
const d8_pr3 = (await snap()).progress;
check('连续通关第 2 关后记录累计：已通关 [1,2]、到过第 3 关（reached=3）', JSON.stringify(d8_pr3.cleared) === '[1,2]' && d8_pr3.reached === 3, JSON.stringify(d8_pr3));

// 4) 重新打开：进度还在，选关解锁第 2 关，点它直接从第 2 关开始
await send('Page.navigate', { url: URL_APP });
await waitFor('document.readyState === "complete" && !!window.__tank', 10000);
await sleep(450);
const d8_pr1 = await snap();
check('重新打开页面后本地进度恢复（已通关 [1,2] · 到过第 3 关）', JSON.stringify(d8_pr1.progress.cleared) === '[1,2]' && d8_pr1.progress.reached === 3, JSON.stringify(d8_pr1.progress));
const d8_progLine = String(await evalx("document.getElementById('progLine') ? document.getElementById('progLine').textContent : ''"));
check('标题页显示本地进度（已通关 2 关 · 最远到过第 3 关）', d8_progLine.includes('已通关') && d8_progLine.includes('2') && d8_progLine.includes('最远到过第 3 关'), d8_progLine);
await clickSelector('#overlay [data-act="stages"]');
await sleep(200);
const d8_pick1 = JSON.parse(await evalx(`JSON.stringify((function(){ var p=document.getElementById('stagePick'); var bs=p.querySelectorAll('.sp-btn'); var on=[]; for(var i=0;i<bs.length;i++) if(bs[i].classList.contains('on')) on.push(bs[i].getAttribute('data-stage')); var s3=document.querySelector('.sp-btn[data-stage="3"]'), s4=document.querySelector('.sp-btn[data-stage="4"]'), s2=document.querySelector('.sp-btn[data-stage="2"]'); return {on:on, hidden:p.hidden, s2clr:s2.classList.contains('clr'), s3:s3.disabled, s3clr:s3.classList.contains('clr'), s4:s4.disabled, head:p.querySelector('.sp-head')?p.querySelector('.sp-head').textContent:''}; })())`));
check('到过即可续：第 1、2、3 关亮起（第 3 关到过但未通关、无绿线），第 4 关仍锁定', d8_pick1.hidden === false && JSON.stringify(d8_pick1.on) === '["1","2","3"]' && d8_pick1.s3 === false && d8_pick1.s3clr === false && d8_pick1.s2clr === true && d8_pick1.s4 === true && d8_pick1.head.includes('已到过第 3 关'), JSON.stringify(d8_pick1));
await shotPage('45-title-select.png');
await clickSelector('.sp-btn[data-stage="3"]');
await waitFor('window.__tank.snap().state === "playing" && window.__tank.snap().stage === 3', 9000, '点第 3 关直接从这里续玩');
let d8_st3 = await snap();
check('点「到过但未通关」的第 3 关：直接从第 3 关续玩（生命重置为 3，通关记录仍只有 [1,2]）', d8_st3.stage === 3 && d8_st3.lives === 3 && d8_st3.waterWalk === false && JSON.stringify(d8_st3.progress.cleared) === '[1,2]' && d8_st3.progress.reached === 3, JSON.stringify({ stage: d8_st3.stage, lives: d8_st3.lives, cleared: d8_st3.progress.cleared, reached: d8_st3.progress.reached }));
await evalx('window.__tank.startAt(9)');
await sleep(200);
check('尚未到过的关卡不能直接选（startAt(9) 被挡回第 1 关）', (await snap()).stage === 1, 'stage=' + (await snap()).stage);

// 4b) 例如：到过第 10 关（未通关）→ 第 10 关阵亡 → 失败界面直接「从第 10 关续关」→ 重开后仍能选第 10 关
await evalx('window.__tank.goto(10)');
await waitFor('window.__tank.snap().state === "playing" && window.__tank.snap().stage === 10', 9000, '进入第 10 关');
const d8_r10 = await snap();
const d8_saved10 = JSON.parse(String(await evalx("localStorage.getItem('tank_progress')") || 'null'));
check('进入第 10 关即记为到过（progress.reached=10 并写入 localStorage）', d8_r10.progress.reached === 10 && !!d8_saved10 && d8_saved10.reached === 10, JSON.stringify({ reached: d8_r10.progress.reached, saved: d8_saved10 && d8_saved10.reached }));
await evalx('window.__tank.destroyBase()');
await sleep(280);
const d8_go = JSON.parse(await evalx(`JSON.stringify((function(){ var s=window.__tank.snap(); var ov=document.getElementById('overlay'); var b=ov?ov.querySelector('[data-act="pick"][data-stage="10"]'):null; var r=ov?ov.querySelector('[data-act="restart"]'):null; return {state:s.state, hasPick:!!b, pickText:b?b.textContent:'', isPrimary:!!(b&&b.classList.contains('primary')), hasRestart:!!r}; })())`));
check('第 10 关阵亡后失败界面显示「从第 10 关续关」（主按钮）和「从第 1 关重新开始」', d8_go.state === 'gameover' && d8_go.hasPick && d8_go.isPrimary && d8_go.pickText.indexOf('从第 10 关续关') >= 0 && d8_go.hasRestart, JSON.stringify(d8_go));
await clickSelector('#overlay [data-act="pick"][data-stage="10"]');
await waitFor('window.__tank.snap().state === "playing" && window.__tank.snap().stage === 10', 9000, '失败后点续关直接回到第 10 关');
const d8_cont = await snap();
check('点「从第 10 关续关」：直接重开第 10 关（生命 3、得分 0、已通关记录不变）', d8_cont.stage === 10 && d8_cont.lives === 3 && d8_cont.score === 0 && JSON.stringify(d8_cont.progress.cleared) === '[1,2]' && d8_cont.progress.reached === 10, JSON.stringify({ stage: d8_cont.stage, lives: d8_cont.lives, score: d8_cont.score, cleared: d8_cont.progress.cleared, reached: d8_cont.progress.reached }));
await send('Page.navigate', { url: URL_APP });
await waitFor('document.readyState === "complete" && !!window.__tank', 10000);
await sleep(450);
await clickSelector('#overlay [data-act="stages"]');
await sleep(200);
const d8_pick10 = JSON.parse(await evalx(`JSON.stringify((function(){ var p=document.getElementById('stagePick'); var bs=p.querySelectorAll('.sp-btn'); var on=[]; for(var i=0;i<bs.length;i++) if(bs[i].classList.contains('on')) on.push(bs[i].getAttribute('data-stage')); var s10=document.querySelector('.sp-btn[data-stage="10"]'), s11=document.querySelector('.sp-btn[data-stage="11"]'); return {on:on, s10:s10.disabled, s11:s11.disabled, s10clr:s10.classList.contains('clr'), head:p.querySelector('.sp-head')?p.querySelector('.sp-head').textContent:''}; })())`));
check('重新打开后选关解锁到第 10 关：1~10 全亮（第 10 关未通关无绿线），第 11 关锁定', JSON.stringify(d8_pick10.on) === JSON.stringify(['1','2','3','4','5','6','7','8','9','10']) && d8_pick10.s10 === false && d8_pick10.s11 === true && d8_pick10.s10clr === false && d8_pick10.head.includes('已到过第 10 关'), JSON.stringify(d8_pick10));

// 5) 渡水道具：只在有水关掉落 / 已有不再掉
await gotoStage(1);
const d8_r1 = JSON.parse(await evalx(`JSON.stringify((function(){ var a=window.__tank.rollPower(400); var c=0; for(var i=0;i<a.length;i++) if(a[i]==='water') c++; return {water:c, kinds:Array.from(new Set(a)).length}; })())`));
check('无水关卡（第 1 关）抽 400 次道具不会出现「渡水」', d8_r1.water === 0 && d8_r1.kinds >= 6, JSON.stringify(d8_r1));
await gotoStage(7);
const d8_r7 = JSON.parse(await evalx(`JSON.stringify((function(){ var a=window.__tank.rollPower(600); var c=0; for(var i=0;i<a.length;i++) if(a[i]==='water') c++; return {water:c}; })())`));
check('有水关卡（第 7 关）掉落池包含「渡水」（600 次抽到 10~160 次）', d8_r7.water >= 10 && d8_r7.water <= 160, JSON.stringify(d8_r7));
const d8_r7b = JSON.parse(await evalx(`JSON.stringify((function(){ window.__tank.setWaterWalk(true); var a=window.__tank.rollPower(400); var c=0; for(var i=0;i<a.length;i++) if(a[i]==='water') c++; window.__tank.setWaterWalk(false); return {water:c}; })())`));
check('已拥有渡水时不再占掉落位（抽 400 次为 0）', d8_r7b.water === 0, JSON.stringify(d8_r7b));

// 6) 没有渡水 → 河流挡路；拾取后 → 可驶过水面并在水面上开火 + 车外青色方框
await gotoStage(7);
await evalx('window.__tank.clearTanks(); window.__tank.clearGrid(); window.__tank.clearBullets(); window.__tank.setInvuln(0); window.__tank.placePlayer(32, 96, 1)');
for (let c = 6; c <= 8; c++) for (let r = 11; r <= 13; r++) await evalx(`window.__tank.setTile(${c}, ${r}, 'water')`);
await sleep(100);
await holdKey('ArrowRight', 520);
const d8_wx0 = (await snap()).player.x;
check('没有渡水：河流挡住去路（向右顶水后仍停在岸边 x<48）', d8_wx0 < 48, 'x=' + d8_wx0);
await evalx("window.__tank.dropOnPlayer('water')");
await sleep(260);
let d8_ws = await snap();
check('拾取「渡水」道具后生效（waterWalk=true，HUD 增益条显示「渡水」）', d8_ws.waterWalk === true && d8_ws.buffs.water === 1 && String(d8_ws.buffHTML).includes('渡水'), JSON.stringify({ waterWalk: d8_ws.waterWalk, buff: d8_ws.buffHTML }));
const d8_framePx = JSON.parse(await evalx(`JSON.stringify((function(){
  var cv=document.getElementById('game'), g=cv.getContext('2d'); var s=window.__tank.snap(); var p=s.player; var sc=cv.width/208;
  function count(){ var x0=Math.round((p.x-7)*sc), y0=Math.round((p.y-7)*sc), Wd=Math.round(30*sc); var d=g.getImageData(Math.max(0,x0),Math.max(0,y0),Wd,Wd).data; var n=0; for(var i=0;i<d.length;i+=4){ var r=d[i], gg=d[i+1], b=d[i+2]; if(b>200 && gg>150 && r<150 && b-r>80) n++; } return n; }
  window.__tank.setWaterWalk(true); window.__tank.renderNow(); var withF=count();
  window.__tank.setWaterWalk(false); window.__tank.renderNow(); var noF=count();
  window.__tank.setWaterWalk(true); window.__tank.renderNow();
  return {withF:withF, noF:noF};
})())`));
check('渡水生效时坦克外围出现青色方框（青色像素显著增多）', d8_framePx.withF - d8_framePx.noF >= 30, JSON.stringify(d8_framePx));
await evalx('window.__tank.placePlayer(32, 96, 1); window.__tank.setInvuln(0)');
await sleep(80);
await holdKey('ArrowRight', 900);
const d8_wx1 = (await snap()).player.x;
check('有渡水：可以开进并驶过河流（向右后 x 明显越过水岸 48）', d8_wx1 > 56, 'x=' + d8_wx1);
await evalx('window.__tank.placePlayer(56, 96, 1); window.__tank.clearBullets();');
await sleep(180);
await shotClip('44-water-frame.png', '#game');
await keyDown('Space');
await sleep(170);
const d8_bw = JSON.parse(await evalx(`JSON.stringify((function(){ var p=window.__tank.snap().player; var a=window.__tank.bulletsInfo(); var mx=-1; for(var i=0;i<a.length;i++) if(a[i].side==='player' && a[i].x>mx) mx=a[i].x; return {onWater:p.x>=48&&p.x<72, n:a.length, maxX:mx}; })())`));
await keyUp('Space');
check('站在水面上开火：子弹正常射出并飞过水面（不会被水吞掉）', d8_bw.onWater && d8_bw.n >= 1 && d8_bw.maxX > 70, JSON.stringify(d8_bw));

// 7) 跨关保留 / 护盾挡下不丢 / 被击毁才消失 / 复活后仍无
await gotoStage(8);
let d8_st8 = await snap();
check('渡水跨关保留：过关进入第 8 关仍带着（waterWalk=true + HUD 标签）', d8_st8.waterWalk === true && d8_st8.buffs.water === 1 && String(d8_st8.buffHTML).includes('渡水'), JSON.stringify({ waterWalk: d8_st8.waterWalk, buff: d8_st8.buffHTML }));
const d8_livesW = d8_st8.lives;
await evalx('window.__tank.applyPowerUp("shield"); window.__tank.setInvuln(0); window.__tank.hurt(true)');
await sleep(160);
let d8_shd = await snap();
check('护盾挡下攻击（没掉命）时渡水保留', d8_shd.player.alive === true && d8_shd.waterWalk === true && d8_shd.buffs.shield === 0 && d8_shd.lives === d8_livesW, JSON.stringify({ alive: d8_shd.player.alive, waterWalk: d8_shd.waterWalk, shield: d8_shd.buffs.shield, lives: d8_shd.lives }));
await evalx('window.__tank.setInvuln(0); window.__tank.hurt(true)');
await sleep(160);
let d8_dth = await snap();
check('被击毁（掉命）后渡水效果消失：waterWalk=false、HUD 标签移除、生命 -1', d8_dth.waterWalk === false && d8_dth.buffs.water === 0 && !String(d8_dth.buffHTML).includes('渡水') && d8_dth.lives === d8_livesW - 1 && d8_dth.player.alive === false, JSON.stringify({ waterWalk: d8_dth.waterWalk, lives: d8_dth.lives, alive: d8_dth.player.alive, buff: d8_dth.buffHTML }));
await waitFor('window.__tank.snap().player.alive === true', 7000, '玩家复活');
let d8_rsp = await snap();
check('复活后依然没有渡水（需要重新拾取）', d8_rsp.waterWalk === false && d8_rsp.buffs.water === 0, JSON.stringify({ waterWalk: d8_rsp.waterWalk }));
await gotoStage(10);
check('被击毁后后续关卡不再恢复渡水（第 10 关 waterWalk=false）', (await snap()).waterWalk === false, '');
await evalx('window.__tank.setWaterWalk(false); window.__tank.clearTanks()');

/* ================= D9. Rogue 升级 / 手雷 / 时停配色 ================= */
console.log('\n=== D9. Rogue 升级 / 手雷 / 时停配色 / 基地与护甲 ===');

// ---- 9.1 标题页升级界面：默认收起 → 展开 → 购买 / 扣费 / 不足 / 持久化 ----
await evalx('window.__tank.resetRogue(); try { localStorage.removeItem("tank_rogue"); } catch (e) {}');
await send('Page.navigate', { url: URL_APP });
await waitFor('document.readyState === "complete" && !!window.__tank', 10000);
await sleep(450);
let d9_0 = await snap();
const d9_titleBtn = await evalx(`(function(){ var b=document.querySelector('#overlay [data-act="upgrades"]'); return b ? b.textContent : ''; })()`);
check('标题页有「升级界面」入口并显示工具箱数量（初次为 0）', d9_0.state === 'title' && d9_0.rogue.tools === 0 && d9_titleBtn.includes('升级界面') && d9_titleBtn.includes('×0'), d9_titleBtn);
check('升级面板默认收起', (await evalx('document.getElementById("upgradePanel").hidden')) === true);
await clickSelector('#overlay [data-act="upgrades"]');
await sleep(200);
const d9_panel = JSON.parse(await evalx(`(function(){ var p=document.getElementById('upgradePanel'); var rows=p.querySelectorAll('.up-row'); var bs=p.querySelectorAll('.up-buy'); var dis=0; for (var i=0;i<bs.length;i++) if (bs[i].disabled) dis++; return JSON.stringify({ hidden:p.hidden, rows:rows.length, buys:bs.length, disabled:dis, text:p.textContent, open:window.__tank.snap().upgradePanelOpen, state:window.__tank.snap().state }); })()`));
check('点「升级界面」展开：6 项升级齐全、0 箱时购买按钮全部禁用', d9_panel.hidden === false && d9_panel.rows === 6 && d9_panel.buys === 6 && d9_panel.disabled === 6 && d9_panel.open === true && d9_panel.state === 'title', JSON.stringify({ rows: d9_panel.rows, disabled: d9_panel.disabled, open: d9_panel.open }));
check('升级面板文案含 6 项名称与基地加固 3 档价格（1/2/5 箱）', ['火力保底', '基地加固', '车体护甲', '持久强化', '永久渡水', '动力强化'].every(n => d9_panel.text.includes(n)) && d9_panel.text.includes('Lv 1（1 箱）') && d9_panel.text.includes('Lv 2（2 箱）') && d9_panel.text.includes('Lv 3（5 箱）'), d9_panel.text.slice(0, 100));
await clickSelector('#upgradePanel .up-head h3');
await sleep(160);
check('点升级面板的空白 / 标题不会误触开始游戏', (await snap()).state === 'title');

await evalx('window.__tank.setRogueTools(6); document.getElementById("upgradePanel").scrollIntoView({ block: "center" })');
await sleep(220);
const d9_en = JSON.parse(await evalx(`(function(){ var bs=document.querySelectorAll('#upgradePanel .up-buy'); var en=0; for(var i=0;i<bs.length;i++) if(!bs[i].disabled) en++; return JSON.stringify({en:en, open:window.__tank.snap().upgradePanelOpen, tools:window.__tank.snap().rogue.tools}); })()`));
check('得到 6 个工具箱后 6 项升级按钮全部可点', d9_en.en === 6 && d9_en.open === true && d9_en.tools === 6, JSON.stringify(d9_en));
await shotPage('46-rogue-upgrades.png');

await clickSelector('#upgradePanel .up-buy[data-up="fire"]');
await sleep(280);
let d9_buy = await snap();
const d9_fireTxt = await evalx('document.getElementById("upgradePanel").textContent');
const d9_saved1 = JSON.parse(await evalx('localStorage.getItem("tank_rogue")'));
check('点买「火力保底」：扣 1 箱（6→5）、升级生效、该行变「已满级」', d9_buy.rogue.tools === 5 && d9_buy.rogue.up.fire === 1 && d9_fireTxt.includes('已满级') && d9_buy.upgradePanelOpen === true, JSON.stringify({ tools: d9_buy.rogue.tools, up: d9_buy.rogue.up }));
check('升级存档写入 localStorage（tank_rogue：tools=5 / fire=1）', !!d9_saved1 && d9_saved1.tools === 5 && d9_saved1.up.fire === 1, JSON.stringify(d9_saved1));

await evalx('window.__tank.setRogueTools(0)');
const d9_poor = JSON.parse(await evalx('JSON.stringify(window.__tank.buyUpgrade("home"))'));
check('工具箱不足时无法购买（返回 tools 不足、不扣箱不升等级）', d9_poor.ok === false && d9_poor.reason === 'tools' && (await snap()).rogue.up.home === 0, JSON.stringify(d9_poor));

const d9_chain = JSON.parse(await evalx(`(function(){ var t=window.__tank; t.setRogueTools(100); var out=[]; var order=['home','home','home','home','armor','dur','water','speed']; for (var i=0;i<order.length;i++) out.push(t.buyUpgrade(order[i])); var g=t.getRogue(); return JSON.stringify({res:out, tools:g.tools, up:g.up}); })()`));
check('基地加固按 1→2→5 箱顺序解锁，满级后不能继续买', d9_chain.res[0].ok && d9_chain.res[0].cost === 1 && d9_chain.res[1].ok && d9_chain.res[1].cost === 2 && d9_chain.res[2].ok && d9_chain.res[2].cost === 5 && d9_chain.res[3].ok === false && d9_chain.res[3].reason === 'max', JSON.stringify(d9_chain.res.slice(0, 4)));
check('全部升级扣费正确（100 −1−2−5−2−2−1−2 = 85 箱）且全满级', d9_chain.tools === 85 && d9_chain.up.fire === 1 && d9_chain.up.home === 3 && d9_chain.up.armor === 1 && d9_chain.up.dur === 1 && d9_chain.up.water === 1 && d9_chain.up.speed === 1, JSON.stringify({ tools: d9_chain.tools, up: d9_chain.up }));

await send('Page.navigate', { url: URL_APP });
await waitFor('document.readyState === "complete" && !!window.__tank', 10000);
await sleep(450);
let d9_re = await snap();
const d9_titleTxt2 = await evalx('document.querySelector("#overlay [data-act=\\"upgrades\\"]").textContent');
check('重载后 Rogue 存档仍在：85 箱 + 全部满级', d9_re.rogue.tools === 85 && d9_re.rogue.up.fire === 1 && d9_re.rogue.up.home === 3 && d9_re.rogue.up.armor === 1 && d9_re.rogue.up.dur === 1 && d9_re.rogue.up.water === 1 && d9_re.rogue.up.speed === 1, JSON.stringify(d9_re.rogue));
check('标题页入口实时显示当前工具箱数量（×85）', d9_titleTxt2.includes('×85'), d9_titleTxt2);

// ---- 9.2 全满级开局：火力保底 2 星 / 护甲 / 基地 5 血 + 全钢围墙 / 永久渡水 ----
await clickSelector('#overlay [data-act="start"]');
await waitFor('window.__tank.snap().state === "playing"', 7000, '全升级档开局进入 playing');
await sleep(120);
let d9_all = await snap();
const d9_hpow0 = await evalx('document.getElementById("hPower").textContent');
check('满级开局：初始火力直接 2 星（power=1、HUD ★★☆☆）', d9_all.power === 1 && d9_hpow0 === '★★☆☆', `power=${d9_all.power} hud=${d9_hpow0}`);
check('满级开局：车体护甲 1/1、HUD 显示护甲与基地 5/5、渡水常驻', d9_all.player.armor === 1 && d9_all.buffs.armor === 1 && d9_all.waterPermanent === true && d9_all.buffs.water === 1 && String(d9_all.buffHTML).includes('护甲 1/1') && String(d9_all.buffHTML).includes('基地 5/5') && String(d9_all.buffHTML).includes('渡水'), String(d9_all.buffHTML));
const d9_wall3 = JSON.parse(await evalx('JSON.stringify([window.__tank.gridAt(12,22), window.__tank.gridAt(13,22), window.__tank.gridAt(10,24), window.__tank.gridAt(14,24), window.__tank.gridAt(10,22), window.__tank.gridAt(14,22)])'));
check('满级开局：基地四周砖墙全为钢墙、基地 5 血', d9_wall3.every(x => x === 'steel') && d9_all.baseMaxHp === 5 && d9_all.baseHp === 5, JSON.stringify({ walls: d9_wall3, baseHp: d9_all.baseHp }));
await evalx('window.__tank.clearTanks(); window.__tank.clearBullets(); window.__tank.placePlayer(64, 176, 0)');
await sleep(120);
await shotPage('47-rogue-playing.png');

// 护甲：第一条命先破甲不死，第二击才阵亡；阵亡火力不低于 2 星
await evalx('window.__tank.setInvuln(0); window.__tank.setPower(1); window.__tank.hurt(true)');
await sleep(90);
let d9_hit1 = await snap();
check('护甲：带甲时首次命中只破甲（存活、掉命为 0、护甲 0/1、给无敌缓冲）', d9_hit1.player.alive === true && d9_hit1.player.armor === 0 && d9_hit1.lives === 3 && d9_hit1.buffs.armor === 0 && d9_hit1.player.invuln >= 50, JSON.stringify({ alive: d9_hit1.player.alive, armor: d9_hit1.player.armor, lives: d9_hit1.lives, invuln: d9_hit1.player.invuln }));
check('首次破甲不降火力（仍为 2 星 power=1）', d9_hit1.power === 1);
await evalx('window.__tank.setInvuln(0); window.__tank.hurt(true)');
await sleep(110);
let d9_die1 = await snap();
check('第二击才真正阵亡（生命 3→2），火力保底仍为 2 星（power 不低于 1）', d9_die1.player.alive === false && d9_die1.lives === 2 && d9_die1.power === 1, JSON.stringify({ alive: d9_die1.player.alive, lives: d9_die1.lives, power: d9_die1.power }));
await waitFor('window.__tank.snap().player.alive === true', 7000, '等待护甲档复活');
let d9_rsp = await snap();
const d9_hpowR = await evalx('document.getElementById("hPower").textContent');
check('复活后：护甲回满 1/1、火力仍不低于 2 星', d9_rsp.player.armor === 1 && d9_rsp.buffs.armor === 1 && d9_rsp.power >= 1 && d9_hpowR.startsWith('★★'), JSON.stringify({ armor: d9_rsp.player.armor, power: d9_rsp.power, hud: d9_hpowR }));
await evalx('window.__tank.setPower(3); window.__tank.setInvuln(0); window.__tank.hurt(true); window.__tank.setInvuln(0); window.__tank.hurt(true)');
await sleep(110);
let d9_die2 = await snap();
check('高火力阵亡只衰减 1 级（3→2，仍 ≥2 星保底）', d9_die2.player.alive === false && d9_die2.lives === 1 && d9_die2.power === 2, JSON.stringify({ alive: d9_die2.player.alive, lives: d9_die2.lives, power: d9_die2.power }));
await evalx('window.__tank.newGame()');
await waitFor('window.__tank.snap().state === "playing"', 7000, '新开一局（火力保底）');
let d9_ng = await snap();
check('新开一局：初始火力 2 星（power=1），护甲 1/1', d9_ng.power === 1 && d9_ng.player.armor === 1, JSON.stringify({ power: d9_ng.power, armor: d9_ng.player.armor }));

// 护甲跨关刷新：过关时处于破甲状态，下一关开始回满
await evalx('window.__tank.clearTanks(); window.__tank.clearBullets(); window.__tank.setInvuln(0); window.__tank.hurt(true)');
await sleep(90);
let d9_ar0 = await snap();
check('过关前护甲被打残（0/1，仍存活）', d9_ar0.player.alive === true && d9_ar0.player.armor === 0, JSON.stringify({ alive: d9_ar0.player.alive, armor: d9_ar0.player.armor }));
await gotoStage(2);
let d9_ar1 = await snap();
check('进入下一关：护甲刷新回满（1/1）', d9_ar1.stage === 2 && d9_ar1.player.armor === 1 && d9_ar1.buffs.armor === 1, JSON.stringify({ stage: d9_ar1.stage, armor: d9_ar1.player.armor }));

// 基地 5 血：真实敌弹命中 1 次只扣 1 血；第 5 下才毁
await gotoStage(1);
await evalx('window.__tank.clearTanks(); window.__tank.clearGrid(); window.__tank.clearBullets(); window.__tank.setInvuln(100000); window.__tank.placePlayer(32, 32, 1)');
await sleep(80);
let d9_b0 = await snap();
check('基地 5 血关卡开始为 5/5', d9_b0.baseMaxHp === 5 && d9_b0.baseHp === 5, JSON.stringify({ baseHp: d9_b0.baseHp, baseMaxHp: d9_b0.baseMaxHp }));
await evalx('window.__tank.enemyFireTest("basic", 96, 160, 2)');
let d9_bhit = false;
try { await waitFor('window.__tank.snap().baseHp === 4', 3000, '敌弹命中基地扣 1 血'); d9_bhit = true; } catch (e) {}
let d9_b1 = await snap();
check('基地被真实敌弹命中 1 次：5→4 血、不立刻失败、HUD 同步', d9_bhit && d9_b1.baseAlive === true && d9_b1.baseHp === 4 && d9_b1.state === 'playing' && String(d9_b1.buffHTML).includes('基地 4/5'), JSON.stringify({ hit: d9_bhit, baseHp: d9_b1.baseHp, alive: d9_b1.baseAlive, state: d9_b1.state }));
await evalx('window.__tank.clearTanks(); window.__tank.clearBullets();');
const d9_b2 = JSON.parse(await evalx('JSON.stringify(window.__tank.damageBase(3))'));
await sleep(80);
let d9_bs = await snap();
check('基地再挨 3 下：剩 1/5、仍未毁', d9_b2.baseAlive === true && d9_b2.baseHp === 1 && d9_bs.baseAlive === true && d9_bs.state === 'playing', JSON.stringify(d9_b2));
await evalx('window.__tank.damageBase(1)');
await sleep(150);
let d9_b3 = await snap();
check('第 5 下命中基地才爆炸并进入 gameover', d9_b3.baseAlive === false && d9_b3.baseHp === 0 && d9_b3.state === 'gameover', JSON.stringify({ alive: d9_b3.baseAlive, hp: d9_b3.baseHp, state: d9_b3.state }));

// ---- 9.3 手雷与 Boss / 随机 Boss 不显示血条 / 工具箱奖励 ----
await evalx('window.__tank.resetRogue()');
await gotoStage(5);
await evalx('window.__tank.setFreeze(0); window.__tank.setEnemyHold(true); window.__tank.clearTanks(); window.__tank.clearGrid(); window.__tank.clearBullets(); window.__tank.setInvuln(100000); window.__tank.placePlayer(160, 176, 0)');
await evalx('window.__tank.spawnEnemyAt("boss_thunder", 32, 48, false, false); window.__tank.spawnEnemyAt("basic", 120, 48, false, false)');
await sleep(160);
let d9_g0 = await snap();
check('准备：场上正式 Boss（雷暴 16 血）+ 普通兵各 1 辆', d9_g0.enemies.length === 2 && d9_g0.enemies.some(e => e.bossType === 'boss_thunder' && e.isBoss === true && e.normalBoss === false && e.hp === 16 && e.maxHp === 16) && d9_g0.enemies.some(e => e.type === 'basic'), JSON.stringify(d9_g0.enemies.map(e => ({ t: e.type, hp: e.hp, isBoss: e.isBoss }))));
await evalx('window.__tank.applyPowerUp("grenade")');
await sleep(200);
let d9_g1 = await snap();
const d9_g1b = d9_g1.enemies.find(e => e.bossType === 'boss_thunder');
check('手雷：正式 Boss 完全不受影响（仍存活满血 16/16、普通兵被清掉、击杀只 +1）', !!d9_g1b && d9_g1b.hp === 16 && d9_g1.enemiesKilled === d9_g0.enemiesKilled + 1 && !d9_g1.enemies.some(e => e.type === 'basic'), JSON.stringify({ boss: d9_g1b ? d9_g1b.hp : null, killed: d9_g1.enemiesKilled, enemies: d9_g1.enemies.map(e => e.type) }));
check('手雷未杀死正式 Boss：不奖励工具箱', d9_g1.rogue.tools === d9_g0.rogue.tools, `tools=${d9_g1.rogue.tools}`);

await evalx('window.__tank.clearTanks(); window.__tank.clearBullets(); window.__tank.spawnEnemyAt("boss_thunder", 32, 48, false, true)');
await sleep(180);
let d9_n0 = await snap();
const d9_n0b = d9_n0.enemies.find(e => e.normalBoss);
const d9_n0bar = await evalx('document.getElementById("bossBar").classList.contains("show")');
check('随机小兵形态 Boss：5 血，且不显示 Boss 血条（画布外 DOM 条未出现）', !!d9_n0b && d9_n0b.isBoss === false && d9_n0b.normalBoss === true && d9_n0b.maxHp === 5 && d9_n0.bossBar.shown === false && d9_n0bar === false, JSON.stringify({ bar: d9_n0.bossBar, domShow: d9_n0bar, hp: d9_n0b && d9_n0b.maxHp }));
await evalx('window.__tank.applyPowerUp("grenade")');
await sleep(200);
let d9_n1 = await snap();
const d9_n1b = d9_n1.enemies.find(e => e.normalBoss);
check('手雷命中随机 Boss：只炸掉最大血量一半（5→2）、仍存活、不奖励箱', !!d9_n1b && d9_n1b.hp === 2 && d9_n1.rogue.tools === d9_n0.rogue.tools && d9_n1.enemiesKilled === d9_n0.enemiesKilled, JSON.stringify({ hp: d9_n1b && d9_n1b.hp, tools: d9_n1.rogue.tools, killed: d9_n1.enemiesKilled }));
check('随机 Boss 受伤后仍不显示 Boss 血条', d9_n1.bossBar.shown === false && (await evalx('!document.getElementById("bossBar").classList.contains("show")')));
await evalx('window.__tank.applyPowerUp("grenade")');
await sleep(220);
let d9_n2 = await snap();
check('残血随机 Boss 再吃手雷被炸死：自动 +1 工具箱、击杀 +1、血条保持隐藏', d9_n2.enemies.length === 0 && d9_n2.enemiesKilled === d9_n0.enemiesKilled + 1 && d9_n2.rogue.tools === d9_n0.rogue.tools + 1 && d9_n2.bossBar.shown === false, JSON.stringify({ enemies: d9_n2.enemies.length, killed: d9_n2.enemiesKilled, tools: d9_n2.rogue.tools, bar: d9_n2.bossBar }));
const d9_savedTools = JSON.parse(await evalx('localStorage.getItem("tank_rogue")'));
check('击败 Boss 获得的工具箱立刻写入本地存档', !!d9_savedTools && d9_savedTools.tools === d9_n2.rogue.tools, JSON.stringify(d9_savedTools));

await evalx('window.__tank.clearTanks(); window.__tank.clearBullets(); window.__tank.spawnEnemyAt("boss_phantom", 32, 48, false, false)');
await sleep(140);
let d9_f0 = await snap();
await evalx('window.__tank.damage("boss_phantom", 999)');
await sleep(180);
let d9_f1 = await snap();
check('正式 Boss 被正常击毁也 +1 工具箱（累计 2）且 Boss 血条收起', d9_f1.rogue.tools === d9_f0.rogue.tools + 1 && d9_f1.rogue.tools === 2 && d9_f1.bossBar.shown === false, JSON.stringify({ before: d9_f0.rogue.tools, after: d9_f1.rogue.tools, bossBar: d9_f1.bossBar }));
await evalx('window.__tank.clearTanks(); window.__tank.clearBullets(); window.__tank.spawnEnemyAt("boss_phantom", 32, 48, false, true)');
await sleep(140);
await evalx('window.__tank.damage("boss_phantom", 999)');
await sleep(180);
let d9_f2 = await snap();
check('随机小兵形态 Boss 被正常击毁同样 +1 工具箱（累计 3）', d9_f2.rogue.tools === 3 && d9_f2.bossBar.shown === false, JSON.stringify({ tools: d9_f2.rogue.tools, bossBar: d9_f2.bossBar }));
await evalx('window.__tank.setEnemyHold(false)');

// ---- 9.4 时钟（时停）不再让坦克变色 ----
await gotoStage(3);
await evalx('window.__tank.setEnemyHold(true); window.__tank.setFreeze(0); window.__tank.clearTanks(); window.__tank.clearGrid(); window.__tank.clearBullets(); window.__tank.setInvuln(100000); window.__tank.placePlayer(32, 176, 0)');
await evalx('window.__tank.spawnEnemyAt("basic", 96, 96, false, false)');
await waitFor('window.__tank.snap().enemies.length > 0 && window.__tank.snap().enemies.every(function(e){return e.spawning <= 0;})', 4000, '敌兵扫描完成');
await sleep(100);
const d9_frA = await grabRegion(88, 88, 40, 40);
await evalx('window.__tank.setFreeze(300)');
await sleep(160);
const d9_frSnap = await snap();
const d9_frB = await grabRegion(88, 88, 40, 40);
const d9_frDiff = regionDiffCount(d9_frA, d9_frB, 0, 0, d9_frA.w, d9_frA.h, 8);
check('时停（时钟）冻结敌人行动，但坦克不再变色（冻结前后像素完全一致）', d9_frSnap.freeze > 0 && String(d9_frSnap.buffHTML).includes('时停') && d9_frDiff === 0, `freeze=${d9_frSnap.freeze} 变化像素=${d9_frDiff}`);
await evalx('window.__tank.setFreeze(0); window.__tank.setEnemyHold(false); window.__tank.clearTanks()');

// ---- 9.5 基地加固分级围墙 + 铲子结束恢复正确 ----
await evalx('window.__tank.resetRogue()');
await gotoStage(1);
let d9_w0 = await snap();
const d9_w0g = JSON.parse(await evalx('JSON.stringify([window.__tank.gridAt(12,22), window.__tank.gridAt(13,22), window.__tank.gridAt(10,22), window.__tank.gridAt(10,24), window.__tank.gridAt(14,24)])'));
check('基地加固 Lv0：围墙全是砖、基地 1 血', JSON.stringify(d9_w0g) === '["brick","brick","brick","brick","brick"]' && d9_w0.baseMaxHp === 1 && d9_w0.baseHp === 1, JSON.stringify({ walls: d9_w0g, hp: d9_w0.baseHp }));
await evalx('window.__tank.setRogueUp("home", 1)');
await gotoStage(1);
let d9_w1 = await snap();
const d9_w1g = JSON.parse(await evalx('JSON.stringify({top:[window.__tank.gridAt(12,22), window.__tank.gridAt(13,22), window.__tank.gridAt(12,23), window.__tank.gridAt(13,23)], left:window.__tank.gridAt(10,22), right:window.__tank.gridAt(14,22), leftLow:window.__tank.gridAt(10,24), rightLow:window.__tank.gridAt(14,24)})'));
check('基地加固 Lv1（1 箱）：正上方 4 格变钢墙，其余围墙仍是砖', d9_w1g.top.every(x => x === 'steel') && d9_w1g.left === 'brick' && d9_w1g.right === 'brick' && d9_w1g.leftLow === 'brick' && d9_w1g.rightLow === 'brick' && d9_w1.baseMaxHp === 1, JSON.stringify(d9_w1g));
await evalx('window.__tank.setRogueUp("home", 2)');
await gotoStage(1);
const d9_w2g = JSON.parse(await evalx('JSON.stringify({a:window.__tank.gridAt(10,22), b:window.__tank.gridAt(14,22), c:window.__tank.gridAt(10,24), d:window.__tank.gridAt(14,24), e:window.__tank.gridAt(11,22), f:window.__tank.gridAt(15,25), g:window.__tank.gridAt(12,22)})'));
check('基地加固 Lv2（+2 箱）：四周 5 块砖墙全部变钢墙', Object.keys(d9_w2g).every(k => d9_w2g[k] === 'steel'), JSON.stringify(d9_w2g));
await evalx('window.__tank.setRogueUp("home", 3)');
await gotoStage(1);
let d9_w3 = await snap();
check('基地加固 Lv3（+5 箱）：基地生命提升为 5', d9_w3.baseMaxHp === 5 && d9_w3.baseHp === 5, JSON.stringify({ baseHp: d9_w3.baseHp, baseMaxHp: d9_w3.baseMaxHp }));
await evalx('window.__tank.setRogueUp("home", 1)');
await gotoStage(1);
await evalx('window.__tank.applyPowerUp("shovel")');
await sleep(100);
const d9_svA = JSON.parse(await evalx('JSON.stringify([window.__tank.gridAt(10,24), window.__tank.gridAt(14,24), window.__tank.snap().wall])'));
await evalx('window.__tank.setWallTimer(0)');
await sleep(100);
const d9_svB = JSON.parse(await evalx('JSON.stringify([window.__tank.gridAt(12,22), window.__tank.gridAt(10,24), window.__tank.gridAt(14,24)])'));
check('铲子期间围墙全钢，时效结束后恢复「基地加固」形态（Lv1 顶钢仍在、两侧回砖）', d9_svA[0] === 'steel' && d9_svA[1] === 'steel' && d9_svA[2] > 0 && d9_svB[0] === 'steel' && d9_svB[1] === 'brick' && d9_svB[2] === 'brick', JSON.stringify({ during: d9_svA, after: d9_svB }));

// ---- 9.6 持久强化：8 种限时道具 +2 秒；非限时道具不受影响 ----
const d9_dur = JSON.parse(await evalx(`(function(){
  var t=window.__tank;
  function run(dur){
    t.resetRogue(); t.setRogueUp('dur', dur); t.goto(1);
    var timed=['helmet','rapid','pierce','frost','clock','moon','sun','shovel'];
    for (var i=0;i<timed.length;i++) t.applyPowerUp(timed[i]);
    var s=t.snap();
    return { inv:s.player.invuln, rapid:s.buffs.rapid, pierce:s.buffs.pierce, slow:s.buffs.slow, freeze:s.freeze, moon:s.buffs.moon, sun:s.buffs.sun, wall:s.wall };
  }
  function runNon(dur){
    t.resetRogue(); t.setRogueUp('dur', dur); t.newGame();
    t.applyPowerUp('star'); t.applyPowerUp('shield'); t.applyPowerUp('tank'); t.applyPowerUp('water');
    var s=t.snap();
    return { power:s.power, shield:s.buffs.shield, lives:s.lives, water:s.buffs.water };
  }
  return JSON.stringify({a:run(0), b:run(1), na:runNon(0), nb:runNon(1)});
})()`));
const d9_durDelta = {};
['inv', 'rapid', 'pierce', 'slow', 'freeze', 'moon', 'sun', 'wall'].forEach(k => { d9_durDelta[k] = d9_dur.b[k] - d9_dur.a[k]; });
check('持久强化：8 种限时道具持续时间全部 +2 秒（+120 帧）', Object.keys(d9_durDelta).every(k => d9_durDelta[k] === 120) && d9_dur.a.freeze === 420 && d9_dur.b.freeze === 540 && d9_dur.a.wall === 900 && d9_dur.b.wall === 1020, JSON.stringify({ base: d9_dur.a, up: d9_dur.b, delta: d9_durDelta }));
check('持久强化不影响非限时类（火力等级 / 护盾 / 生命 / 渡水）', JSON.stringify(d9_dur.na) === JSON.stringify(d9_dur.nb), JSON.stringify({ na: d9_dur.na, nb: d9_dur.nb }));

// ---- 9.7 动力强化：移动速度 +30% ----
async function d9Move(speedLv) {
  await evalx(`window.__tank.resetRogue(); window.__tank.setRogueUp('speed', ${speedLv})`);
  await gotoStage(1);
  await evalx('window.__tank.clearTanks(); window.__tank.clearGrid(); window.__tank.clearBullets(); window.__tank.setInvuln(100000); window.__tank.placePlayer(32, 96, 1)');
  await sleep(100);
  await keyDown('ArrowRight');
  await sleep(600);
  await keyUp('ArrowRight');
  await sleep(90);
  return (await snap()).player.x;
}
const d9_sx0 = await d9Move(0), d9_sx1 = await d9Move(1);
const d9_sratio = (d9_sx1 - 32) / Math.max(1, d9_sx0 - 32);
check('动力强化：600ms 实测位移比约 1.30（+30% 移速）', d9_sx0 >= 20 && d9_sx1 > d9_sx0 + 4 && d9_sratio > 1.15 && d9_sratio < 1.48, `x0=${d9_sx0} x1=${d9_sx1} ratio=${d9_sratio.toFixed(2)}`);

// ---- 9.8 永久渡水：不再掉渡水道具、可过河、阵亡后仍保留 ----
await evalx('window.__tank.resetRogue(); window.__tank.setRogueUp("water", 1); window.__tank.setWaterWalk(false)');
await gotoStage(7);
const d9_wr1 = JSON.parse(await evalx(`JSON.stringify((function(){ var a=window.__tank.rollPower(600); var c=0; for(var i=0;i<a.length;i++) if(a[i]==='water') c++; return {water:c}; })())`));
check('永久渡水升级后：有水关（第 7 关）抽 600 次道具也不会再出现渡水', d9_wr1.water === 0, JSON.stringify(d9_wr1));
await evalx('window.__tank.clearTanks(); window.__tank.clearGrid(); window.__tank.clearBullets(); window.__tank.setInvuln(100000); window.__tank.placePlayer(32, 96, 1)');
for (let c = 6; c <= 8; c++) for (let r = 11; r <= 13; r++) await evalx(`window.__tank.setTile(${c}, ${r}, 'water')`);
await sleep(100);
let d9_wp0 = await snap();
check('永久渡水：无需拾取即生效（waterPermanent=true、HUD 显示渡水，临时 waterWalk 标志仍为 false）', d9_wp0.waterPermanent === true && d9_wp0.waterWalk === false && d9_wp0.buffs.water === 1 && String(d9_wp0.buffHTML).includes('渡水'), JSON.stringify({ perm: d9_wp0.waterPermanent, temp: d9_wp0.waterWalk, buff: d9_wp0.buffHTML }));
await holdKey('ArrowRight', 900);
const d9_wx = (await snap()).player.x;
check('永久渡水：可以直接驶过河流（x 越过水岸 48）', d9_wx > 56, 'x=' + d9_wx);
await evalx('window.__tank.setInvuln(0); window.__tank.hurt(true)');
await sleep(130);
let d9_wd = await snap();
check('永久渡水：被击毁阵亡后能力不消失', d9_wd.player.alive === false && d9_wd.waterPermanent === true && d9_wd.buffs.water === 1, JSON.stringify({ alive: d9_wd.player.alive, perm: d9_wd.waterPermanent, buff: d9_wd.buffHTML }));
await waitFor('window.__tank.snap().player.alive === true', 7000, '永久渡水玩家复活');
let d9_wrsp = await snap();
check('永久渡水：复活后仍可渡水（无需重新拾取）', d9_wrsp.waterPermanent === true && d9_wrsp.buffs.water === 1, JSON.stringify({ perm: d9_wrsp.waterPermanent, buff: d9_wrsp.buffHTML }));

/* ================= 汇总 ================= */
await sleep(300);
console.log('\n=== 控制台 ===');
console.log('  页面异常:', pageErrors.length, pageErrors.slice(0, 3).join(' | '));
console.log('  网络失败:', netFails.length, netFails.slice(0, 3).join(' | '));
check('无未捕获异常', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
check('无网络请求失败', netFails.length === 0, netFails.slice(0, 2).join(' | '));

const ok = results.filter(r => r.ok).length;
console.log(`\n=== 汇总 ===\n通过 ${ok} / ${results.length}`);
try { ws.close(); } catch (e) {}
try { child.kill(); } catch (e) {}
server.close();
setTimeout(() => process.exit(ok === results.length ? 0 : 1), 400);
