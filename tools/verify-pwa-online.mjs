// 线上核对：绕 CDN 缓存（?_=时间戳 + no-cache 头）逐文件比字节，并断言新版特征字符串
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const BASE = process.env.BASE_URL || 'https://tank-battle-80477.app.workbuddy.host';
const SHARE = process.env.SHARECODE || 'DQI32WVDDF';
const results = [];
const check = (name, cond, extra) => { results.push({ name, ok: !!cond }); console.log((cond ? '  PASS ' : '  FAIL ') + name + (extra !== undefined ? ' :: ' + extra : '')); };

let cookie = '';
async function rawGet(pathname, opts = {}) {
  const url = BASE + pathname + (pathname.includes('?') ? '&' : '?') + '_=' + Date.now() + Math.floor(Math.random() * 1e6);
  const headers = { 'cache-control': 'no-cache', 'pragma': 'no-cache', ...(opts.headers || {}) };
  if (cookie) headers.cookie = cookie;
  const res = await fetch(url, { headers, redirect: 'manual' });
  if (res.headers.getSetCookie) { const sc = res.headers.getSetCookie().find(c => c.startsWith('__wb_rsc=')); if (sc) cookie = sc.split(';')[0]; }
  else { const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0]; }
  return res;
}
const sha = b => crypto.createHash('sha256').update(b).digest('hex').slice(0, 12);

// 先访问分享链接拿门禁 cookie
{
  const r = await fetch(`${BASE}/?sharecode=${SHARE}&_=${Date.now()}`, { headers: { 'cache-control': 'no-cache' } });
  const sc = r.headers.getSetCookie ? r.headers.getSetCookie().find(c => c.startsWith('__wb_rsc=')) : (r.headers.get('set-cookie') || '').split(';')[0];
  if (sc) cookie = sc.split(';')[0];
  const buf = Buffer.from(await r.arrayBuffer());
  const local = fs.readFileSync(path.join(DIST, 'index.html'));
  check('线上首页与本地 dist/index.html 字节完全一致', Buffer.compare(buf, local) === 0, `${buf.length}B vs ${local.length}B sha=${sha(buf)}`);
  const txt = buf.toString('utf8');
  check('线上首页含新版特征（manifest / installBar / SW 注册 / 双轨音频）',
    txt.includes('rel="manifest" href="manifest.webmanifest?sharecode=DQI32WVDDF"') && txt.includes('id="installBar"') && txt.includes('serviceWorker.register(\'sw.js\')') && txt.includes('assets/bgm_1_guxu.mp3') && txt.includes('tank_install_dismissed'));
  check('线上首页为 5 首 BGM 歌单 + 压低混音 + 草丛半遮挡版',
    txt.includes('assets/bgm_2_shirasagi.mp3') && txt.includes('assets/bgm_3_strings.mp3') && txt.includes('assets/bgm_4_moonlike.mp3') && txt.includes('assets/bgm_5_rising.mp3') && txt.includes('const BGM_FILE_GAIN = 0.58') && txt.includes("au.getAttribute('src') !== want") && txt.includes('endBgmSoon') && txt.includes('endBgmByShortClip') && txt.includes('const GRASS_COVER = 0.55') && txt.includes('overlapFrac'));
  check('线上首页保留图鉴与新玩法（14 道具含渡水 / 8 敌军 / 月亮太阳 / 30 关 6 Boss / Boss 横幅 / Boss 血条在画布上方）', txt.includes('作 战 图 鉴') && txt.includes('POWERUP_DEFS') && txt.includes('幸运箱') && txt.includes("name: '渡水'") && txt.includes("id: 'water'") && txt.includes('waterWalk') && txt.includes('stageHasWater') && txt.includes('tank_progress') && txt.includes('data-act=\"stages\"') && txt.includes('stagePickHTML') && txt.includes('name: ' + String.fromCharCode(39) + '月亮' + String.fromCharCode(39)) && txt.includes("name: '太阳'") && txt.includes('const TOTAL_STAGES = 30') && txt.includes('const BOSS_TYPES = {') && txt.includes('boss_final') && txt.includes('boss_thunder') && txt.includes('NORMAL_BOSS_CHANCE') && txt.includes('announceBoss') && txt.includes('drawBossAura') && txt.includes('!tk.bossType') && txt.includes('id="bossRow"') && txt.includes('function syncBossBar') && !txt.includes('drawBossBar'));
  check('线上首页默认经典像素原版 + 可选新插画风皮肤（默认 pixel / 皮肤图集 / 图鉴切换 / 失败回退）', txt.includes("let skin = 'pixel'") && txt.includes('assets/skin_atlas.png') && txt.includes('SKIN_FRAMES') && txt.includes('function getTankSpriteIll') && txt.includes('const ILL_SIZE') && txt.includes('ILL_ARMOR') && txt.includes('buildWaterIllFrames') && txt.includes('function applySkin') && txt.includes('data-skin-toggle') && txt.includes('skin_atlas.png') && txt.includes('BASE_HEAD_PIX') && txt.includes('bakeBaseHead') && txt.includes('BASE_HEAD_PAL_DEAD'));
  check('线上首页含 Rogue 升级 / 手雷 Boss 规则 / 时停不变色 / 基地 5 血新版特征',
    txt.includes('ROGUE_UPGRADES') && txt.includes('ROGUE_SAVE_KEY') && txt.includes('tank_rogue') && txt.includes('data-act="upgrades"') && txt.includes('function upgradePanelHTML') && txt.includes('function buyRogueUpgrade') && txt.includes('canWalkWater') && txt.includes('minPlayerPower') && txt.includes('maxPlayerArmor') && txt.includes('function damageBase') && txt.includes('baseMaxHp') && txt.includes('e.isBoss && !e.normalBoss') && txt.includes('Math.ceil(e.maxHp / 2)') && txt.includes('addToolbox') && !txt.includes('return PAL.frozen') && !txt.includes('头顶小血条') && txt.includes('const tDur = DUR'));
  check('线上首页含「到过即可续关」进度机制（markStageReached / reached 存档 / 续关按钮）',
    txt.includes('function markStageReached') && txt.includes('reached: maxReached') && txt.includes('let maxReached = 1') && txt.includes('关续关') && txt.includes('已到过第 <b>') && txt.includes('尚未到达') && !txt.includes('尚未通关'));
  check('线上首页无模板占位符残留', !/\{\{[A-Z_]+\}\}/.test(txt));
}

const files = ['manifest.webmanifest', 'sw.js', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'assets/bgm_1_guxu.mp3', 'assets/bgm_2_shirasagi.mp3', 'assets/bgm_3_strings.mp3', 'assets/bgm_4_moonlike.mp3', 'assets/bgm_5_rising.mp3', 'assets/skin_atlas.png'];
for (const f of files) {
  const r = await rawGet('/' + f);
  const got = Buffer.from(await r.arrayBuffer());
  const local = fs.readFileSync(path.join(DIST, f));
  const same = Buffer.compare(got, local) === 0;
  check(`线上 /${f} 200 且字节与本地一致`, r.status === 200 && same, `status=${r.status} type=${r.headers.get('content-type')} ${got.length}B sha=${sha(got)}`);
}

// manifest 内容核对（线上实际返回）
{
  const r = await rawGet('/manifest.webmanifest');
  const mf = await r.json();
  check('线上 manifest：standalone + start_url 带 sharecode + 3 图标',
    mf.display === 'standalone' && /sharecode=DQI32WVDDF/.test(mf.start_url || '') && (mf.icons || []).length === 3,
    JSON.stringify({ display: mf.display, start_url: mf.start_url, icons: (mf.icons || []).map(i => i.src + ':' + i.purpose) }));
}

const ok = results.filter(r => r.ok).length;
console.log(`\n=== 汇总 ===\n通过 ${ok} / ${results.length}`);
process.exit(ok === results.length ? 0 : 1);
