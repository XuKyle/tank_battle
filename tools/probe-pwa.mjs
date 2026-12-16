// PWA 专项验证：manifest / 安装性 / 图标 / Service Worker / 真断网 / 安装引导多环境
// 默认验证 dist 构建产物；PROBE_URL 可指向线上（需带 sharecode）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = process.env.PROBE_DIR ? path.join(ROOT, process.env.PROBE_DIR) : path.join(ROOT, 'dist');
const SHOTS = path.join(ROOT, 'tools', 'shots');
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------------- 静态服务（可启停，用于真断网测试） ---------------- */
const HTTP_PORT = 8841 + Math.floor(Math.random() * 40);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css',
  '.png': 'image/png', '.mp3': 'audio/mpeg', '.webmanifest': 'application/manifest+json',
};
let server = null;
function startServer() {
  return new Promise(resolve => {
    server = http.createServer((req, res) => {
      const u = new URL(req.url, 'http://x');
      let p = decodeURIComponent(u.pathname);
      if (p === '/') p = '/index.html';
      const file = path.join(DIST, p);
      if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end('not found'); return; }
      const st = fs.statSync(file);
      const type = MIME[path.extname(file)] || 'application/octet-stream';
      const m = req.headers.range && /^bytes=(\d*)-(\d*)$/.exec(req.headers.range.trim());
      if (m) {
        const start = m[1] ? +m[1] : 0;
        const end = Math.min(m[2] ? +m[2] : st.size - 1, st.size - 1);
        res.writeHead(206, { 'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
        fs.createReadStream(file, { start, end }).pipe(res);
        return;
      }
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(HTTP_PORT, '127.0.0.1', resolve);
  });
}
function stopServer() {
  return new Promise(resolve => {
    if (!server) return resolve();
    server.close(() => { server = null; resolve(); });
    // 关闭 keep-alive 连接，保证真的断掉
    try { server.closeAllConnections && server.closeAllConnections(); } catch (e) {}
  });
}
const ONLINE = !!process.env.PROBE_URL;
let URL_APP;
if (ONLINE) {
  URL_APP = process.env.PROBE_URL;
} else {
  await startServer();
  URL_APP = `http://127.0.0.1:${HTTP_PORT}/index.html`;
}
console.log('[target]', URL_APP, ONLINE ? '(online)' : '(local dist)');

/* ---------------- 源码 / 构建静态检查 ---------------- */
console.log('\n=== P0. 双产物静态检查 ===');
const results = [];
function check(name, cond, extra) {
  results.push({ name, ok: !!cond });
  console.log((cond ? '  PASS ' : '  FAIL ') + name + (extra !== undefined ? ' :: ' + extra : ''));
}
{
  const srcHtml = fs.readFileSync(path.join(ROOT, 'tank-battle.html'), 'utf8');
  const distHtml = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  check('纯单文件源不注入 PWA 标签（无 manifest / installBar / SW 注册）',
    !/rel="manifest"/.test(srcHtml) && !/id="installBar"/.test(srcHtml) && !/serviceWorker\.register/.test(srcHtml));
  check('发布版注入 manifest / apple-touch-icon / 安装条 / SW 注册',
    /rel="manifest" href="manifest\.webmanifest\?sharecode=/.test(distHtml) && /rel="apple-touch-icon" href="icon-180\.png\?sharecode=/.test(distHtml) &&
    /id="installBar"/.test(distHtml) && /serviceWorker\.register\('sw\.js'\)/.test(distHtml));
  check('发布版保留原游戏内容（图鉴 / 14 道具 / 8 敌军）',
    distHtml.includes('作 战 图 鉴') && distHtml.includes('POWERUP_DEFS') && distHtml.includes('ENEMY_TYPES'));
}

/* ---------------- 无头 Edge ---------------- */
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const DP_PORT = 9441 + Math.floor(Math.random() * 40);
// 临时目录优先用 PROBE_TMP；否则若本机有 D:/tankproj（数据盘）就放那里，避免 F 盘被探针配置目录塞满
const TMP_BASE = process.env.PROBE_TMP || (function () { try { for (const d of ['D:/tankproj', 'D:/']) { if (fs.existsSync(d)) { const st = fs.statfsSync(d); if (st.bavail * st.bsize > 500 * 1048576) return 'D:/tankproj/pb_tmp'; } } } catch (e) {} return fs.existsSync('F:/WorkBuddyData/wbtemp') ? 'F:/WorkBuddyData/wbtemp/wbprobe' : (process.env.TEMP || process.env.TMP || ROOT); })();
const PROFILE = path.join(TMP_BASE, 'wb_edgeprobe_' + Date.now());
const TMPDIR = path.join(TMP_BASE, 'wb_edgetmp_' + Date.now());
fs.mkdirSync(PROFILE, { recursive: true });
fs.mkdirSync(TMPDIR, { recursive: true });
const child = spawn(EDGE, ['--headless=new', '--remote-debugging-port=' + DP_PORT, '--user-data-dir=' + PROFILE, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--window-size=1200,860', 'about:blank'], { stdio: 'ignore', env: { ...process.env, TEMP: TMPDIR, TMP: TMPDIR } });

const httpGetJson = (url, method = 'GET') => new Promise((resolve, reject) => {
  const u = new URL(url);
  const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method }, res => {
    let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
  });
  req.on('error', reject); req.end();
});
for (let i = 0; i < 80; i++) { try { await httpGetJson(`http://127.0.0.1:${DP_PORT}/json/version`); break; } catch (e) { await sleep(250); } }
const target = await httpGetJson(`http://127.0.0.1:${DP_PORT}/json/new?about:blank`, 'PUT');
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws error')); });

let msgId = 0; const pending = new Map(); const pageErrors = []; const netFails = [];
ws.onmessage = ev => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; pageErrors.push((d.exception && d.exception.description) || d.text || 'exception'); }
  else if (m.method === 'Log.entryAdded') { const e = m.params.entry; if (e.level === 'error') pageErrors.push('[log] ' + e.text + ' ' + (e.url || '')); }
  else if (m.method === 'Network.loadingFailed') { netFails.push(m.params.errorText || 'fail'); }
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
async function waitFor(expr, timeout = 10000, label = '') {
  const t0 = Date.now(); let lastErr = null;
  while (Date.now() - t0 < timeout) {
    try { if (await evalx(expr)) return true; } catch (e) { lastErr = e; }
    await sleep(100);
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
  const r = await evalx(`(function(){var b=document.querySelector(${JSON.stringify(sel)}); if(!b) return null; var r=b.getBoundingClientRect(); return JSON.stringify({x:r.left+r.width/2, y:r.top+r.height/2, w:r.width, h:r.height});})()`);
  if (!r) throw new Error('找不到元素: ' + sel);
  const p = JSON.parse(r); await clickAt(p.x, p.y);
}
const VK = { KeyP: [80, 'p'] };
async function holdKey(code) { const [vk, key] = VK[code]; await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }); await sleep(70); await send('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk }); }
async function audio() { return JSON.parse(await evalx('JSON.stringify(window.__audio())')); }
async function pwa() { return JSON.parse(await evalx('JSON.stringify(window.__pwa())')); }
async function shotPage(name) {
  const res = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(SHOTS, name), Buffer.from(res.result.data, 'base64'));
  console.log('  [shot]', name);
}

/* ---------------- UA / 注入 ---------------- */
const UAS = {
  ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  wechat: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 MicroMessenger/8.0.50.2701 WeChat/arm64',
  desktop: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
};
const INJ_SWALLOW = `(function(){
  var orig = window.addEventListener;
  window.__pwaHandlers = [];
  window.__pd = 0; window.__pc = 0; window.__promptOutcome = 'accepted';
  window.addEventListener = function(type, fn, opt){
    if (type === 'beforeinstallprompt') { window.__pwaHandlers.push(fn); return; }
    return orig.call(window, type, fn, opt);
  };
  window.__firePrompt = function(){
    var ev = {
      preventDefault: function(){ window.__pd++; },
      prompt: function(){ window.__pc++; },
      userChoice: Promise.resolve({ outcome: window.__promptOutcome })
    };
    var hs = window.__pwaHandlers.slice();
    for (var i = 0; i < hs.length; i++) { try { hs[i].call(window, ev); } catch (e) { window.__fireErr = String(e); } }
    return hs.length;
  };
})();`;
const INJ_STANDALONE = `(function(){
  var _m = window.matchMedia.bind(window);
  window.matchMedia = function(q){
    if (String(q).indexOf('display-mode: standalone') >= 0) {
      return { matches: true, media: String(q), onchange: null, addEventListener: function(){}, removeEventListener: function(){}, addListener: function(){}, removeListener: function(){} };
    }
    return _m(q);
  };
})();`;
const INJ_IOS_STANDALONE = `(function(){ try { Object.defineProperty(navigator, 'standalone', { configurable: true, get: function(){ return true; } }); } catch(e){} })();`;
// 每个场景开头清掉「已关闭安装引导」的记账，避免上一个场景（接受安装）漏到后面（同一 origin 的 localStorage 是共享的）
const INJ_CLEAR = `(function(){ try { localStorage.removeItem('tank_install_dismissed'); } catch(e){} })();`;

const injections = [];
async function clearInjections() {
  while (injections.length) {
    const id = injections.pop();
    try { await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: id }); } catch (e) {}
  }
}
async function addInjection(source) {
  const r = await send('Page.addScriptToEvaluateOnNewDocument', { source });
  const id = r.result.identifier;
  injections.push(id);
  return id;
}
async function fresh(name, opts) {
  await clearInjections();
  for (const src of (opts.keepStorage ? [] : [INJ_CLEAR]).concat(opts.injects || [])) await addInjection(src);
  await send('Emulation.setUserAgentOverride', { userAgent: opts.ua, platform: opts.platform || '', acceptLanguage: 'zh-CN,zh;q=0.9' });
  const w = opts.w || 390, h = opts.h || 844, mobile = opts.mobile !== false;
  await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await send('Emulation.setTouchEmulationEnabled', { enabled: opts.touch !== false, maxTouchPoints: opts.touch === false ? 0 : 5 });
  await send('Page.navigate', { url: URL_APP });
  await waitFor('document.readyState === "complete" && typeof window.__pwa === "function" && !!window.__tank', 12000, name + ' 页面就绪');
  await sleep(220);
}

await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable'); await send('Network.enable');

/* ================= P1. manifest / 安装性 / 图标 ================= */
console.log('\n=== P1. manifest / 安装性 / 图标 ===');
await fresh('P1', { ua: UAS.desktop, platform: 'Win32', w: 1200, h: 860, mobile: false, touch: false });
{
  const mf = await send('Page.getAppManifest');
  const mfr = mf.result || {};
  let parsed = {};
  if (mfr.data) { try { parsed = JSON.parse(mfr.data); } catch (e) {} }
  if (!parsed.name && mfr.parsed && mfr.parsed.name) parsed = mfr.parsed;
  check('getAppManifest 无错误', !mfr.errors || mfr.errors.length === 0, JSON.stringify((mfr.errors || []).slice(0, 2)));
  check('manifest 名称 / 短名', parsed.name === '坦克大战 · TANK BATTLE' && parsed.short_name === '坦克大战', JSON.stringify({ name: parsed.name, short: parsed.short_name }));
  check('display=standalone（无地址栏全屏）', parsed.display === 'standalone', parsed.display);
  check('start_url 带 sharecode（保证线上门禁 cookie 持续续期）', /sharecode=DQI32WVDDF/.test(parsed.start_url || ''), parsed.start_url);
  check('scope=./ 且在源内', parsed.scope === './', parsed.scope);
  check('主题色 / 背景色与页面一致', parsed.theme_color === '#07090d' && parsed.background_color === '#07090d', parsed.theme_color + ' / ' + parsed.background_color);
  check('manifest 含 3 个图标（2 个 any + 1 个 maskable）',
    Array.isArray(parsed.icons) && parsed.icons.length === 3 &&
    parsed.icons.filter(i => i.purpose === 'any').length === 2 && parsed.icons.filter(i => i.purpose === 'maskable').length === 1,
    JSON.stringify((parsed.icons || []).map(i => i.src + ':' + i.sizes + ':' + i.purpose)));

  const iconRes = JSON.parse(await evalx(`(async function(){
    var res = [];
    for (var i = 0; i < ${JSON.stringify(parsed.icons || [])}.length; i++) {
      var ic = ${JSON.stringify(parsed.icons || [])}[i];
      try {
        var r = await fetch(ic.src, { cache: 'no-store' });
        var b = await r.arrayBuffer();
        var dv = new DataView(b);
        res.push({ src: ic.src, ok: r.ok, status: r.status, w: dv.getUint32(16), h: dv.getUint32(20), sizes: ic.sizes, bytes: b.byteLength });
      } catch (e) { res.push({ src: ic.src, err: String(e) }); }
    }
    return JSON.stringify(res);
  })()`));
  check('所有 manifest 图标可加载且真实尺寸与声明一致',
    iconRes.length === 3 && iconRes.every(x => x.ok && (x.w + 'x' + x.h) === x.sizes),
    JSON.stringify(iconRes.map(x => x.src + ' ' + x.w + 'x' + x.h + '=' + x.sizes)));

  const ierr = await send('Page.getInstallabilityErrors');
  const list = (ierr.result && ierr.result.installabilityErrors) || [];
  check('Chromium 安装性检查通过（installabilityErrors 为空）', list.length === 0, JSON.stringify(list.slice(0, 3)));

  const tags = JSON.parse(await evalx(`JSON.stringify({
    manifest: !!document.querySelector('link[rel="manifest"]'),
    apple: (document.querySelector('link[rel="apple-touch-icon"]')||{}).getAttribute && document.querySelector('link[rel="apple-touch-icon"]').getAttribute('href'),
    appleTitle: (document.querySelector('meta[name="apple-mobile-web-app-title"]')||{}).content,
    statusBar: (document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')||{}).content,
    iconPng: !!document.querySelector('link[rel="icon"][type="image/png"]'),
    viewportFit: /viewport-fit=cover/.test((document.querySelector('meta[name="viewport"]')||{}).content || '')
  })`));
  check('head 标签齐全（manifest / apple-touch-icon / apple-title / status-bar / png icon / viewport-fit）',
    tags.manifest && /^icon-180\.png(\?sharecode=.*)?$/.test(tags.apple || '') && tags.appleTitle === '坦克大战' && tags.statusBar === 'default' && tags.iconPng && tags.viewportFit, JSON.stringify(tags));
}

/* ================= P2. Service Worker / 缓存 ================= */
console.log('\n=== P2. Service Worker / 缓存 ===');
{
  await waitFor(`(async function(){
    var rs = await navigator.serviceWorker.getRegistrations();
    return rs.length > 0 && rs[0].active && rs[0].active.state === 'activated';
  })()`, 15000, 'SW activated');
  await waitFor('!!navigator.serviceWorker.controller', 6000, 'SW 接管页面');
  const swInfo = JSON.parse(await evalx(`(async function(){
    var rs = await navigator.serviceWorker.getRegistrations();
    var keys = await caches.keys();
    var listed = {};
    for (var i = 0; i < keys.length; i++) {
      var c = await caches.open(keys[i]);
      var reqs = await c.keys();
      listed[keys[i]] = reqs.map(function(r){ var u = new URL(r.url); return u.pathname; });
    }
    return JSON.stringify({ scope: rs[0].scope, scriptURL: rs[0].active.scriptURL, keys: keys, listed: listed, ctrl: !!navigator.serviceWorker.controller, reloaded: sessionStorage.getItem('sw-reloaded') });
  })()`));
  check('SW 已激活并接管页面', swInfo.ctrl === true && /\/sw\.js$/.test(swInfo.scriptURL), swInfo.scriptURL + ' scope=' + swInfo.scope);
  check('缓存 tank-battle-v18 已建立', swInfo.keys.indexOf('tank-battle-v18') >= 0, JSON.stringify(swInfo.keys));
  const cached = (swInfo.listed['tank-battle-v18'] || []);
  const need = ['/index.html', '/manifest.webmanifest', '/icon-180.png', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png', '/assets/skin_atlas.png', '/assets/bgm_1_guxu.mp3', '/assets/bgm_2_shirasagi.mp3', '/assets/bgm_3_strings.mp3', '/assets/bgm_4_moonlike.mp3', '/assets/bgm_5_rising.mp3'];
  const missing = need.filter(u => cached.indexOf(u) < 0);
  check('预缓存清单完整（首页 / manifest / 4 图标 / 皮肤图集 / 5 首 BGM）', missing.length === 0, missing.length ? '缺: ' + missing.join(',') : cached.length + ' 项');
  check('未缓存根路径 /（避免与 index.html 重复存）', cached.indexOf('/') < 0, JSON.stringify(cached));
  check('首次安装不触发自动刷新', swInfo.reloaded === null, String(swInfo.reloaded));
}

/* ================= P3. 真断网 ================= */
console.log('\n=== P3. 真断网（关掉服务器后刷新） ===');
if (!ONLINE) {
  const err0 = pageErrors.length, net0 = netFails.length;
  await stopServer();
  await sleep(150);
  await send('Page.reload', { ignoreCache: false });
  await waitFor('document.readyState === "complete" && !!window.__tank', 12000, '离线刷新后页面就绪');
  await sleep(400);
  const offSnap = JSON.parse(await evalx('JSON.stringify(window.__tank.snap())'));
  check('断网刷新后页面仍打开并停在标题页', offSnap.state === 'title' && offSnap.overlay === true, `state=${offSnap.state} overlay=${offSnap.overlay}`);
  await clickSelector('[data-act="start"]');
  await waitFor('window.__tank.snap().state === "playing"', 6000, '离线开始游戏');
  await sleep(900);
  const offSnap2 = JSON.parse(await evalx('JSON.stringify(window.__tank.snap())'));
  check('断网下仍可交互：点击开始 → 进入游戏', offSnap2.state === 'playing', `state=${offSnap2.state} stage=${offSnap2.stage}`);
  const a0 = await audio();
  await sleep(900);
  const a1 = await audio();
  check('断网下音频引擎照常运行（BGM 合成回退或缓存 mp3）', a1.ctx === 'running' && a1.time > a0.time + 0.4 && a1.musicVol > 0.2, JSON.stringify({ ctx: a1.ctx, t: a0.time + '->' + a1.time, vol: a1.musicVol, file: a1.filePlaying, broken: a1.fileBroken }));
  await shotPage('31-pwa-offline.png');
  pageErrors.length = err0; netFails.length = net0;   // 断网期间的网络失败属预期
  await startServer();
  await send('Page.navigate', { url: URL_APP });
  await waitFor('document.readyState === "complete" && typeof window.__pwa === "function"', 12000, '恢复服务器');
  await sleep(200);
} else {
  // 线上：用 CDP 网络离线模拟替代关服务器
  const err0 = pageErrors.length, net0 = netFails.length;
  await send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await send('Page.reload', { ignoreCache: false });
  let offOk = false;
  try { await waitFor('document.readyState === "complete" && !!window.__tank && window.__tank.snap().state === "title"', 12000, '离线刷新'); offOk = true; } catch (e) {}
  check('断网刷新后页面仍打开并停在标题页（线上，SW 缓存）', offOk);
  if (offOk) {
    await clickSelector('[data-act="start"]');
    let playOk = false;
    try { await waitFor('window.__tank.snap().state === "playing"', 6000, '离线开始'); playOk = true; } catch (e) {}
    check('断网下仍可交互：点击开始 → 进入游戏', playOk);
  }
  await send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  pageErrors.length = err0; netFails.length = net0;
}

/* ================= P4. 安装引导条：多环境 ================= */
console.log('\n=== P4. 安装引导条（多环境） ===');

// 4.1 iOS Safari
await fresh('iOS', { ua: UAS.ios, platform: 'iPhone', injects: [INJ_SWALLOW] });
{
  const p = await pwa();
  check('iOS Safari：出现文案引导且含「分享 / 主屏幕」', p.shown === true && p.mode === 'ios' && p.tip.includes('分享') && p.tip.includes('主屏幕'), JSON.stringify({ shown: p.shown, mode: p.mode, tip: p.tip }));
  check('iOS Safari：不给「一键安装」按钮（没有 beforeinstallprompt）', p.hasGo === false, 'hasGo=' + p.hasGo);
  await shotPage('28-pwa-install-ios.png');
  const r = JSON.parse(await evalx(`(function(){var b=document.getElementById('installBar'); var r=b.getBoundingClientRect(); return JSON.stringify({top:Math.round(r.top), bottom:Math.round(r.bottom), left:Math.round(r.left), right:Math.round(r.right), innerW:innerWidth, innerH:innerHeight, cw:b.clientWidth, sw:b.scrollWidth});})()`));
  check('iOS：安装条在视口内且不横向溢出', r.left >= 0 && r.right <= r.innerW + 1 && r.top >= 44 && r.sw <= r.cw + 1, JSON.stringify(r));
}

// 4.2 Android 无原生能力（等 1.6s 后转菜单文案）
await fresh('Android-menu', { ua: UAS.android, platform: 'Linux armv8l', injects: [INJ_SWALLOW] });
{
  let p = await pwa();
  check('Android 刚加载（prompt 未到）不急着出文案', p.shown === false && p.mode === '', JSON.stringify({ shown: p.shown, mode: p.mode }));
  await sleep(1700);
  p = await pwa();
  check('Android 无原生能力：1.6s 后出菜单文案引导', p.shown === true && p.mode === 'menu' && (p.tip.includes('安装应用') || p.tip.includes('添加到主屏幕')), JSON.stringify({ shown: p.shown, mode: p.mode, tip: p.tip }));
  check('Android 菜单模式：不给一键安装按钮', p.hasGo === false, 'hasGo=' + p.hasGo);
  await shotPage('29-pwa-install-android.png');
}

// 4.3 微信内置浏览器
await fresh('WeChat', { ua: UAS.wechat, platform: 'Linux armv8l', injects: [INJ_SWALLOW] });
{
  const p = await pwa();
  check('微信内置：提示「在浏览器打开」且不出现「分享」', p.shown === true && p.mode === 'inapp' && p.tip.includes('在浏览器打开') && !p.tip.includes('分享'), JSON.stringify({ shown: p.shown, mode: p.mode, tip: p.tip }));
  check('微信内置：不给一键安装按钮', p.hasGo === false, 'hasGo=' + p.hasGo);
  const n = await evalx('window.__firePrompt()');
  await sleep(150);
  const p2 = await pwa();
  check('微信内置 + 原生能力到达：仍不给按钮、仍讲在浏览器打开', n >= 1 && p2.hasGo === false && p2.mode === 'inapp' && p2.tip.includes('在浏览器打开'), JSON.stringify({ handlers: n, hasGo: p2.hasGo, mode: p2.mode }));
}

// 4.4 桌面无原生能力 → 不出现
await fresh('Desktop-none', { ua: UAS.desktop, platform: 'Win32', w: 1200, h: 860, mobile: false, touch: false, injects: [INJ_SWALLOW] });
{
  const p = await pwa();
  check('桌面（无原生能力）：不出现安装条', p.shown === false && p.mode === '', JSON.stringify({ shown: p.shown, mode: p.mode, isPhone: p.isPhone }));
}

// 4.5 桌面 + 原生能力 → 出现一键安装，点击调用 prompt() 并接受
await fresh('Desktop-prompt', { ua: UAS.desktop, platform: 'Win32', w: 1200, h: 860, mobile: false, touch: false, injects: [INJ_SWALLOW] });
{
  const n = await evalx('window.__firePrompt()');
  await sleep(150);
  let p = await pwa();
  check('桌面 + 原生能力：出现「一键安装」按钮', n >= 1 && p.shown === true && p.mode === 'desktop' && p.hasGo === true && p.tip.includes('桌面'), JSON.stringify({ handlers: n, shown: p.shown, mode: p.mode, hasGo: p.hasGo, tip: p.tip }));
  await clickSelector('#installGo');
  await sleep(350);
  const st = JSON.parse(await evalx(`JSON.stringify({pd: window.__pd, pc: window.__pc, err: window.__fireErr || null, ls: localStorage.getItem('tank_install_dismissed'), shown: document.getElementById('installBar').classList.contains('show'), disp: getComputedStyle(document.getElementById('installBar')).display})`));
  check('点「一键安装」真的调用了 prompt()（preventDefault=1, prompt=1）', st.pd === 1 && st.pc === 1, JSON.stringify(st));
  check('接受安装后：引导条收起 + 记账 localStorage', st.shown === false && st.disp === 'none' && st.ls === '1', JSON.stringify({ shown: st.shown, disp: st.disp, ls: st.ls }));
}

// 4.6 Android + 原生能力（到达时机在标题页之后）→ 升级成按钮，接受安装
await fresh('Android-prompt', { ua: UAS.android, platform: 'Linux armv8l', injects: [INJ_SWALLOW] });
{
  const n = await evalx('window.__firePrompt()');
  await sleep(180);
  const p = await pwa();
  check('Android + 原生能力到达：升级为「一键安装」按钮', n >= 1 && p.shown === true && p.mode === 'prompt' && p.hasGo === true && p.tip.includes('离线'), JSON.stringify({ shown: p.shown, mode: p.mode, hasGo: p.hasGo, tip: p.tip }));
  const btnText = await evalx('document.getElementById("installGo").textContent');
  check('按钮文案为「一键安装」', btnText === '一键安装', btnText);
  await shotPage('30-pwa-install-prompt.png');
  await clickSelector('#installGo');
  await sleep(350);
  const st = JSON.parse(await evalx(`JSON.stringify({pd: window.__pd, pc: window.__pc, ls: localStorage.getItem('tank_install_dismissed'), shown: document.getElementById('installBar').classList.contains('show'), disp: getComputedStyle(document.getElementById('installBar')).display})`));
  check('Android 一键安装：调用 prompt() → 接受后收起并记账', st.pd === 1 && st.pc === 1 && st.shown === false && st.disp === 'none' && st.ls === '1', JSON.stringify(st));
}

// 4.7 Android + 原生能力 → 用户点了取消 → 退回菜单文案
await fresh('Android-prompt-dismiss', { ua: UAS.android, platform: 'Linux armv8l', injects: [INJ_SWALLOW] });
{
  await evalx('window.__promptOutcome = "dismissed"; window.__firePrompt();');
  await sleep(150);
  await clickSelector('#installGo');
  await sleep(1800);   // 取消后 deferred 已置空；等菜单文案时机（1.6s）到齐再断言
  const p = await pwa();
  check('一键安装被取消：不记账，退回菜单文案引导', p.shown === true && p.dismissed === false && p.hasGo === false && p.mode === 'menu', JSON.stringify({ shown: p.shown, dismissed: p.dismissed, hasGo: p.hasGo, mode: p.mode }));
}

// 4.8 延迟到达：先等菜单文案，随后原生能力才到 → 升级为按钮
await fresh('Android-delayed', { ua: UAS.android, platform: 'Linux armv8l', injects: [INJ_SWALLOW] });
{
  await sleep(1750);
  let p = await pwa();
  const before = { shown: p.shown, mode: p.mode };
  await evalx('window.__firePrompt()');
  await sleep(150);
  p = await pwa();
  check('能力后到：先文案（菜单）→ 收到事件后重渲染升级为按钮', before.mode === 'menu' && p.mode === 'prompt' && p.hasGo === true && p.shown === true, JSON.stringify({ before: before, after: { mode: p.mode, hasGo: p.hasGo } }));
}

// 4.9 真实点击 ✕ → 立刻收起 + display:none + localStorage；刷新后不再出现
await fresh('Android-close', { ua: UAS.android, platform: 'Linux armv8l', injects: [INJ_SWALLOW] });
{
  await sleep(1750);
  let p = await pwa();
  check('关闭前安装条可见', p.shown === true && p.mode === 'menu');
  await clickSelector('#installClose');
  await sleep(250);
  const st = JSON.parse(await evalx(`JSON.stringify({shown: document.getElementById('installBar').classList.contains('show'), disp: getComputedStyle(document.getElementById('installBar')).display, ls: localStorage.getItem('tank_install_dismissed')})`));
  check('点真实 ✕：收起 + display:none + localStorage 记账（三项同时成立）', st.shown === false && st.disp === 'none' && st.ls === '1', JSON.stringify(st));
  await clearInjections();   // 去掉清账注入，模拟真实重开
  await send('Page.navigate', { url: URL_APP });
  await waitFor('document.readyState === "complete" && typeof window.__pwa === "function"', 12000);
  await sleep(1800);
  p = await pwa();
  check('记账后重新加载：不再出现安装条（跨会话记忆）', p.shown === false && p.dismissed === true && p.display === 'none', JSON.stringify({ shown: p.shown, dismissed: p.dismissed, display: p.display }));
}

// 4.10 已安装（matchMedia standalone 覆写）→ 不出现
await fresh('Standalone', { ua: UAS.android, platform: 'Linux armv8l', injects: [INJ_SWALLOW, INJ_STANDALONE] });
{
  await sleep(1750);
  const p = await pwa();
  const disp = await evalx('getComputedStyle(document.getElementById("installBar")).display');
  check('已安装（display-mode: standalone）：安装条不出现', p.standalone === true && p.shown === false && disp === 'none', JSON.stringify({ standalone: p.standalone, shown: p.shown, disp: disp }));
}

// 4.11 已安装（iOS navigator.standalone）→ 不出现
await fresh('Standalone-iOS', { ua: UAS.ios, platform: 'iPhone', injects: [INJ_SWALLOW, INJ_IOS_STANDALONE] });
{
  const p = await pwa();
  check('iOS navigator.standalone=true：安装条不出现', p.standalone === true && p.shown === false, JSON.stringify({ standalone: p.standalone, shown: p.shown }));
}

// 4.12 战斗中不挡视线：标题页显示 → 开始游戏隐藏 → 暂停又出现
await fresh('Playing', { ua: UAS.android, platform: 'Linux armv8l', injects: [INJ_SWALLOW] });
{
  await evalx('window.__firePrompt()');
  await sleep(180);
  let p = await pwa();
  check('标题页：安装条显示', p.shown === true && p.overlayShown === true);
  await clickSelector('[data-act="start"]');
  await waitFor('window.__tank.snap().state === "playing"', 6000, '进入游戏');
  await sleep(250);
  p = await pwa();
  check('战斗中：安装条隐藏（不挡画面与按键）', p.shown === false && p.display === 'none' && p.overlayShown === false, JSON.stringify({ shown: p.shown, disp: p.display }));
  await holdKey('KeyP');
  await sleep(350);
  p = await pwa();
  check('暂停（覆盖层出现）：安装条重新出现', p.shown === true && p.overlayShown === true, JSON.stringify({ shown: p.shown, overlay: p.overlayShown }));
}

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
if (!ONLINE) stopServer();
await sleep(400);
for (const d of [PROFILE, TMPDIR]) { try { spawnSync('cmd', ['/c', 'rd', '/s', '/q', d], { stdio: 'ignore' }); } catch (e) {} }
process.exit(ok === results.length ? 0 : 1);
