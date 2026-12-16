// 生成 PWA 图标：icon-180 / icon-192 / icon-512 / icon-maskable-512
// 用无头 Edge + CDP Emulation.setDeviceMetricsOverride 截图（--window-size 在本机不准）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const SHOTS = path.join(ROOT, 'tools', 'shots');
fs.mkdirSync(DIST, { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ============================================================
 *  图标几何（唯一一份）—— 本地 24x24 格，1 格 = 16px，偏移 (64,64)
 *  ============================================================ */
const CELL = 16, OFF = 64;
const rect = (u, v, w, h, fill, extra = '') =>
  `<rect x="${OFF + u * CELL}" y="${OFF + v * CELL}" width="${w * CELL}" height="${h * CELL}" fill="${fill}"${extra}/>`;
const starPts = (cx, cy, R, r, n = 5) => {
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + i * Math.PI / n;
    const rad = i % 2 === 0 ? R : r;
    pts.push((cx + Math.cos(a) * rad).toFixed(2) + ',' + (cy + Math.sin(a) * rad).toFixed(2));
  }
  return pts.join(' ');
};

// 图形最外包围盒（本地坐标）—— 用于 maskable 安全区几何自检
const BBOX = { u0: 0, v0: 0, u1: 24, v1: 24 }; // → 像素 [64, 448] x [64, 448]

function tankMarkup() {
  let s = '';
  // 地面阴影
  s += `<ellipse cx="256" cy="436" rx="150" ry="20" fill="#000" opacity="0.42"/>`;
  // 履带（左 0..4 / 右 20..24）
  for (const u of [0, 20]) {
    s += rect(u, 3, 4, 21, '#5a3f10');
    s += rect(u, 3, 0.55, 21, '#7a5718');           // 外侧受光边
    s += rect(u + 3.45, 3, 0.55, 21, '#2e2108');     // 内侧暗边
    for (let v = 4.4; v < 22.6; v += 2.8) s += rect(u, v, 4, 1.25, '#231905'); // 履带齿
    s += rect(u, 22.7, 4, 1.3, '#3a2a0c');
  }
  // 车体
  s += rect(4, 4, 16, 19, 'url(#hullGrad)');
  s += rect(4, 4, 1.1, 19, '#fff2b8', ' opacity="0.55"');   // 左受光
  s += rect(18.9, 4, 1.1, 19, '#6b4a0c', ' opacity="0.6"'); // 右背光
  s += rect(4, 13.2, 16, 0.5, '#a06f1c', ' opacity="0.55"'); // 车体接缝
  s += rect(5, 4, 14, 0.6, '#fff6cf', ' opacity="0.7"');
  for (const [u, v] of [[5.4, 18.8], [17.6, 18.8], [5.4, 15.2], [17.6, 15.2]]) {
    s += rect(u, v, 1, 1, '#8a5a10');
    s += rect(u + 0.22, v + 0.22, 0.56, 0.56, '#ffe58a', ' opacity="0.75"');
  }
  // 炮管（v 0..12）
  s += rect(10.5, 0.2, 1, 12, '#ffe58a');
  s += rect(11.5, 0.2, 1, 12, '#ffd24a');
  s += rect(12.5, 0.2, 1, 12, '#c98f22');
  // 炮口
  s += rect(9.3, 0.2, 5.4, 2.7, '#ffe58a', ' stroke="#8a5a10" stroke-width="0.45"');
  s += rect(11.05, 0.95, 1.9, 1.25, '#4a3308');
  // 炮塔（八边形）
  s += `<polygon points="${[[9.2, 8.3], [14.8, 8.3], [17, 10.5], [17, 17.9], [14.8, 20.1], [9.2, 20.1], [7, 17.9], [7, 10.5]].map(p => (OFF + p[0] * CELL) + ',' + (OFF + p[1] * CELL)).join(' ')}" fill="#ffd24a" stroke="#8a5a10" stroke-width="0.7" stroke-linejoin="round"/>`;
  s += `<polygon points="${[[10, 9.3], [14, 9.3], [15.7, 11], [15.7, 12.6], [8.3, 12.6], [8.3, 11]].map(p => (OFF + p[0] * CELL) + ',' + (OFF + p[1] * CELL)).join(' ')}" fill="#ffe58a" opacity="0.95"/>`;
  // 舱盖 + 五角星徽记
  s += `<circle cx="${OFF + 12 * CELL}" cy="${OFF + 14.4 * CELL}" r="${3.15 * CELL}" fill="#8a5a10"/>`;
  s += `<circle cx="${OFF + 12 * CELL}" cy="${OFF + 14.4 * CELL}" r="${2.75 * CELL}" fill="#6b4308"/>`;
  s += `<polygon points="${starPts(OFF + 12 * CELL, OFF + 14.55 * CELL, 2.35 * CELL, 0.98 * CELL)}" fill="#ff6b5a" stroke="#4a120c" stroke-width="0.3" stroke-linejoin="round"/>`;
  return s;
}

function iconSvg(size, maskable) {
  const sc = maskable ? 0.68 : 1;
  // 背景网格
  let grid = '';
  for (let i = 0; i <= 16; i++) {
    const p = i * 32;
    grid += `<line x1="${p}" y1="0" x2="${p}" y2="512"/><line x1="0" y1="${p}" x2="512" y2="${p}"/>`;
  }
  const spark = (cx, cy, r) => `<path d="M${cx} ${cy - r}L${cx + r * 0.28} ${cy - r * 0.28}L${cx + r} ${cy}L${cx + r * 0.28} ${cy + r * 0.28}L${cx} ${cy + r}L${cx - r * 0.28} ${cy + r * 0.28}L${cx - r} ${cy}L${cx - r * 0.28} ${cy - r * 0.28}Z" fill="#ffd86b" opacity="0.75"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${size}" height="${size}">
  <defs>
    <radialGradient id="bgGrad" cx="50%" cy="42%" r="78%">
      <stop offset="0%" stop-color="#1e3252"/>
      <stop offset="52%" stop-color="#0f1826"/>
      <stop offset="100%" stop-color="#06090f"/>
    </radialGradient>
    <linearGradient id="hullGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffe07a"/>
      <stop offset="0.42" stop-color="#f2c14e"/>
      <stop offset="1" stop-color="#b8801a"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" fill="url(#bgGrad)"/>
  <g stroke="#7fa8e0" stroke-opacity="0.07" stroke-width="1.5">${grid}</g>
  ${maskable ? '' : spark(72, 96, 22) + spark(438, 128, 15) + spark(96, 408, 13) + spark(430, 396, 20)}
  <g transform="translate(256 256) scale(${sc}) translate(-256 -256)">
    ${tankMarkup()}
  </g>
  <rect width="512" height="512" fill="none" stroke="#000" stroke-opacity="0.25" stroke-width="10"/>
</svg>`;
}

/* ============================================================
 *  maskable 安全区几何自检（圆直径 80% ，即半径 204.8）
 *  ============================================================ */
const MASK_SC = 0.68, SAFE_R = 512 * 0.4;
{
  const corners = [[BBOX.u0, BBOX.v0], [BBOX.u1, BBOX.v0], [BBOX.u0, BBOX.v1], [BBOX.u1, BBOX.v1]]
    .map(([u, v]) => [OFF + u * CELL, OFF + v * CELL]);
  const worst = Math.max(...corners.map(([x, y]) => Math.hypot(x - 256, y - 256) * MASK_SC));
  console.log('[maskable 安全区] 最远角到圆心距离 =', worst.toFixed(1), '/ 上限', SAFE_R, ' 余量', (SAFE_R - worst).toFixed(1));
  if (worst > SAFE_R - 10) { console.error('maskable 安全区余量不足'); process.exit(1); }
}

/* ============================================================
 *  无头 Edge 截图
 *  ============================================================ */
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const DP_PORT = 9411 + Math.floor(Math.random() * 40);
// 临时目录优先用 PROBE_TMP；否则若本机有 D:/tankproj（数据盘）就放那里，避免 F 盘被探针配置目录塞满
const TMP_BASE = process.env.PROBE_TMP || (fs.existsSync('D:/tankproj') ? 'D:/tankproj/pb_tmp' : ROOT);
const PROFILE = path.join(TMP_BASE, 'wb_edgeicons_' + Date.now());
const TMPDIR = path.join(TMP_BASE, 'wb_edgetmp_' + Date.now());
fs.mkdirSync(PROFILE, { recursive: true });
fs.mkdirSync(TMPDIR, { recursive: true });
const child = spawn(EDGE, ['--headless=new', '--remote-debugging-port=' + DP_PORT, '--user-data-dir=' + PROFILE, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--force-color-profile=srgb', 'about:blank'], { stdio: 'ignore', env: { ...process.env, TEMP: TMPDIR, TMP: TMPDIR } });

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
let msgId = 0; const pending = new Map();
ws.onmessage = ev => { const m = JSON.parse(ev.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
const send = (method, params) => new Promise(resolve => { const id = ++msgId; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params: params || {} })); });
await send('Page.enable');

const pageHtml = (inner) => `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#0c121b;overflow:hidden}svg{display:block}</style></head><body>${inner}</body></html>`;

async function shotSvg(svg, size, out) {
  await send('Emulation.setDeviceMetricsOverride', { width: +size, height: +size, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: 'data:text/html;charset=utf-8,' + encodeURIComponent(pageHtml(svg)) });
  await sleep(260);
  const res = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  const buf = Buffer.from(res.result.data, 'base64');
  fs.writeFileSync(out, buf);
  // 回读 PNG 头核对真实宽高
  if (buf.toString('latin1', 1, 4) !== 'PNG') throw new Error('不是 PNG: ' + out);
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  if (w !== size || h !== size) throw new Error(`尺寸不符 ${path.basename(out)}: 实际 ${w}x${h}，期望 ${size}x${size}`);
  console.log('  [icon]', path.basename(out), `${w}x${h}`, buf.length + 'B');
}

const jobs = [
  ['icon-180.png', 180, false],
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['icon-maskable-512.png', 512, true],
];
for (const [name, size, mask] of jobs) await shotSvg(iconSvg(size, mask), size, path.join(DIST, name));

/* ---------- 预览对比页：多尺寸并排看清晰度 ---------- */
{
  const preview = `<!doctype html><html><head><meta charset="utf-8"><style>
    body{margin:0;background:#20242c;font-family:Consolas,monospace;color:#cfd8e3;padding:18px}
    .row{display:flex;align-items:flex-end;gap:18px;margin-bottom:16px}
    .cell{text-align:center}
    .cell img{display:block;image-rendering:auto;margin:0 auto 4px}
    .circle{border-radius:50%;overflow:hidden;display:inline-block}
    .sq{border-radius:22%;overflow:hidden;display:inline-block}
  </style></head><body>
  <div class="row">
    <div class="cell"><img src="icon-512.png" width="256" height="256"><div>any 256</div></div>
    <div class="cell"><div class="sq"><img src="icon-512.png" width="128" height="128"></div><div>rounded 128</div></div>
    <div class="cell"><div class="circle"><img src="icon-maskable-512.png" width="128" height="128"></div><div>maskable ○ 128</div></div>
    <div class="cell"><img src="icon-180.png" width="90" height="90"><div>180→90</div></div>
    <div class="cell"><img src="icon-192.png" width="64" height="64"><div>192→64</div></div>
    <div class="cell"><img src="icon-192.png" width="48" height="48"><div>48</div></div>
    <div class="cell"><img src="icon-192.png" width="32" height="32"><div>32</div></div>
    <div class="cell"><img src="icon-192.png" width="24" height="24"><div>24</div></div>
  </div>
  <div class="row">
    <div class="cell"><div class="circle"><img src="icon-512.png" width="256" height="256"></div><div>any 裁圆 256（对比 maskable 安全区）</div></div>
    <div class="cell"><div class="circle"><img src="icon-maskable-512.png" width="256" height="256"></div><div>maskable 裁圆 256</div></div>
  </div>
  </body></html>`;
  const srvPort = 8551 + Math.floor(Math.random() * 30);
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(preview); return; }
    const f = path.join(DIST, path.basename(u.pathname));
    if (!fs.existsSync(f)) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': 'image/png' }); fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => srv.listen(srvPort, '127.0.0.1', r));
  await send('Emulation.setDeviceMetricsOverride', { width: 1220, height: 640, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: `http://127.0.0.1:${srvPort}/` });
  await sleep(600);
  const res = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
  fs.writeFileSync(path.join(SHOTS, '27-icons-preview.png'), Buffer.from(res.result.data, 'base64'));
  console.log('  [preview] tools/shots/27-icons-preview.png');
  srv.close();
}

try { ws.close(); } catch (e) {}
try { child.kill(); } catch (e) {}
await sleep(400);
for (const d of [PROFILE, TMPDIR]) { try { spawnSync('cmd', ['/c', 'rd', '/s', '/q', d], { stdio: 'ignore' }); } catch (e) {} }
process.exit(0);
