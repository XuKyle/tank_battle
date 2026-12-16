// 构建发布产物 dist/：
//   tank-battle.html（纯单文件，零外部引用） → dist/index.html（注入 PWA 标签 + 安装引导 + SW 注册）
// 同时写出 manifest.webmanifest / sw.js，并同步 icons 与 assets。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const PWA = path.join(ROOT, 'tools', 'pwa');
const SHARECODE = process.env.SHARECODE || 'DQI32WVDDF';

fs.mkdirSync(path.join(DIST, 'assets'), { recursive: true });

const src = fs.readFileSync(path.join(ROOT, 'tank-battle.html'), 'utf8');
if (/rel="manifest"/.test(src)) throw new Error('源文件 tank-battle.html 不应包含 PWA 标签（保持纯单文件双产物）');

// 线上有分享码门禁：浏览器抓 manifest / 图标时不一定带 cookie，统一在 URL 上挂 ?sharecode= 才稳
const head = fs.readFileSync(path.join(PWA, 'head.html'), 'utf8').trim().replace(/\{\{SHARECODE\}\}/g, SHARECODE);
const tail = fs.readFileSync(path.join(PWA, 'tail.html'), 'utf8').trim();

if (src.indexOf('</head>') < 0 || src.indexOf('</body>') < 0) throw new Error('找不到 </head> 或 </body>');
const htmlPwa = src.replace('</head>', head + '\n</head>').replace('</body>', tail + '\n</body>');
if (htmlPwa === src) throw new Error('PWA 注入失败');
if (!/manifest\.webmanifest/.test(htmlPwa) || !/id="installBar"/.test(htmlPwa) || !/serviceWorker\.register\('sw\.js'\)/.test(htmlPwa)) {
  throw new Error('PWA 注入自检失败：缺 manifest / 安装条 / SW 注册');
}
if (/\{\{[A-Z_]+\}\}/.test(htmlPwa)) throw new Error('模板占位符未替换');

fs.writeFileSync(path.join(DIST, 'index.html'), htmlPwa);

/* ---------- manifest ---------- */
const manifest = {
  name: '坦克大战 · TANK BATTLE',
  short_name: '坦克大战',
  description: 'FC 经典玩法：30 关（每 5 关一场 Boss 战）、14 种道具（含有水关卡专属「渡水」）、8 种敌方坦克 + 6 位 Boss、Rogue 工具箱升级（火力保底 / 基地加固 / 护甲 / 道具时长 / 永久渡水 / 移速）；本地存档 + 到过的关卡都能选关续玩；默认经典像素原版画风，可选新插画风一键切换，手机电脑都能玩，装到桌面全屏离线可玩。',
  lang: 'zh-CN',
  dir: 'ltr',
  start_url: './?sharecode=' + SHARECODE,
  scope: './',
  display: 'standalone',
  orientation: 'any',
  background_color: '#07090d',
  theme_color: '#07090d',
  icons: [
    { src: 'icon-192.png?sharecode=' + SHARECODE, sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'icon-512.png?sharecode=' + SHARECODE, sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'icon-maskable-512.png?sharecode=' + SHARECODE, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};
fs.writeFileSync(path.join(DIST, 'manifest.webmanifest'), JSON.stringify(manifest, null, 2) + '\n');

/* ---------- sw.js ---------- */
fs.copyFileSync(path.join(PWA, 'sw.js'), path.join(DIST, 'sw.js'));

/* ---------- 同步 assets（清掉源目录已删除的旧文件） ---------- */
const srcAssets = new Set(fs.readdirSync(path.join(ROOT, 'assets')));
for (const f of fs.readdirSync(path.join(DIST, 'assets'))) {
  if (!srcAssets.has(f)) fs.rmSync(path.join(DIST, 'assets', f));
}
for (const f of srcAssets) {
  fs.copyFileSync(path.join(ROOT, 'assets', f), path.join(DIST, 'assets', f));
}

/* ---------- 自检：manifest 声明的图标、SW 预缓存清单都得真实存在 ---------- */
const must = ['index.html', 'manifest.webmanifest', 'sw.js', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'assets/skin_atlas.png', 'assets/bgm_1_guxu.mp3', 'assets/bgm_2_shirasagi.mp3', 'assets/bgm_3_strings.mp3', 'assets/bgm_4_moonlike.mp3', 'assets/bgm_5_rising.mp3'];
for (const f of must) {
  if (!fs.existsSync(path.join(DIST, f))) throw new Error('dist 缺文件: ' + f);
}
for (const ic of manifest.icons) {
  const b = fs.readFileSync(path.join(DIST, ic.src.split('?')[0]));
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
  const [ew, eh] = ic.sizes.split('x').map(Number);
  if (w !== ew || h !== eh) throw new Error(`图标尺寸不符 ${ic.src}: ${w}x${h} ≠ ${ic.sizes}`);
}
const sw = fs.readFileSync(path.join(DIST, 'sw.js'), 'utf8');
const swAssets = [...sw.matchAll(/'(\.\/[^']+)'/g)].map(m => m[1]);
for (const a of swAssets) {
  if (a === './' || a === './sw.js') continue;
  if (!fs.existsSync(path.join(DIST, a.slice(2)))) throw new Error('sw.js 预缓存清单里的文件不存在: ' + a);
}

const sz = f => fs.statSync(path.join(DIST, f)).size;
console.log('[build] dist/index.html', sz('index.html') + 'B（源 tank-battle.html ' + Buffer.byteLength(src) + 'B）');
console.log('[build] manifest.webmanifest', sz('manifest.webmanifest') + 'B · sw.js', sz('sw.js') + 'B');
console.log('[build] icons:', ['icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'].map(f => f + ' ' + sz(f) + 'B').join(' · '));
console.log('[build] sw 预缓存条目:', swAssets.length, '· 全部存在');
