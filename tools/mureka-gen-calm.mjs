// Mureka REST 兜底：生成适合长时间播放的「耐听缓和版」坦克大战 BGM（裁掉结尾 3 秒 AI 标识语音）
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const KEY = fs.readFileSync('F:/WorkBuddyData/mcp-servers/mureka/mureka.key', 'utf8').split(/\r?\n/)[0].trim();
const BASE = 'https://api.mureka.cn';
const OUT_DIR = 'F:/WorkBuddyData/mureka/workbuddy-bgm';
const NAME = 'bgm_tank_battle_calm';
const FINAL = path.join(OUT_DIR, NAME + '.mp3');
const PROMPT = 'Calm, understated 8-bit chiptune background loop for long gaming sessions in a tank battle game: gentle muted square-wave arpeggio, soft walking triangle bassline, light brushed noise tick hats, no heavy drums, no snare rolls, no lead fanfare, relaxed steady groove, Dorian minor key, low-key tactical mood, 96 BPM, soft even dynamics with no big builds or drops, NES/Famicom style but mellow and warm, instrumental, no vocals, seamless loop feel, unobtrusive and easy to listen to for a long time.';

fs.mkdirSync(path.join(OUT_DIR, '_prompts'), { recursive: true });
fs.writeFileSync(path.join(OUT_DIR, '_prompts', NAME + '.txt'), PROMPT + '\n', 'utf8');

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function api(p, opt = {}) {
  const res = await fetch(BASE + p, {
    method: opt.method || 'GET',
    headers: { Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' },
    body: opt.body ? JSON.stringify(opt.body) : undefined,
  });
  const text = await res.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
  if (!res.ok) { const err = new Error('HTTP ' + res.status + ' ' + text.slice(0, 400)); err.status = res.status; throw err; }
  return data;
}

(async () => {
  console.log('[mureka] submitting instrumental...');
  let task;
  try {
    task = await api('/v1/instrumental/generate', { method: 'POST', body: { prompt: PROMPT, title: 'Tank Battle Calm Loop', model: 'auto', n: 1 } });
  } catch (e) {
    console.log('[mureka] SUBMIT FAILED:', e.message);
    process.exit(e.status === 429 ? 3 : 2);
  }
  const id = task.id;
  console.log('[mureka] task id:', id, 'status:', task.status);
  const started = Date.now();
  let done = null;
  while (Date.now() - started < 360000) {
    await sleep(6000);
    try { done = await api('/v1/instrumental/query/' + encodeURIComponent(id)); } catch (e) { console.log('[mureka] query err', e.message); continue; }
    const st = String(done.status || '').toLowerCase();
    console.log('[mureka]', st, Math.round((Date.now() - started) / 1000) + 's');
    if (['succeeded', 'completed', 'failed', 'timeouted', 'cancelled'].includes(st)) break;
  }
  if (!done) { console.log('[mureka] poll timeout'); process.exit(4); }
  const list = done.choices || done.songs || [];
  const url = list.length ? (list[0].url || list[0].mp3_url || list[0].audio_url) : null;
  console.log('[mureka] status', done.status, 'watermarked', done.watermarked, 'choices', list.length, 'url?', !!url);
  if (!url) { console.log('[mureka] NO URL', JSON.stringify(done).slice(0, 600)); process.exit(5); }
  const r = await fetch(url);
  if (!r.ok) { console.log('[mureka] download failed', r.status); process.exit(6); }
  const buf = Buffer.from(await r.arrayBuffer());
  const tmp = path.join(process.env.TEMP || '.', NAME + '.raw.mp3');
  fs.writeFileSync(tmp, buf);
  console.log('[mureka] downloaded bytes', buf.length, '-> trimming tail 3s');
  const ffmpeg = 'F:/WorkBuddyData/mcp-servers/mureka/bin/ffmpeg.exe';
  const ffprobe = 'F:/WorkBuddyData/mcp-servers/mureka/bin/ffprobe.exe';
  const durOut = spawnSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', tmp], { encoding: 'utf8' });
  const dur = parseFloat(String(durOut.stdout || '').trim());
  const target = (dur - 3).toFixed(3);
  const cut = spawnSync(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-i', tmp, '-t', target, '-c', 'copy', FINAL], { encoding: 'utf8' });
  if (cut.status !== 0) {
    console.log('[mureka] trim failed, keeping full:', cut.stderr);
    fs.copyFileSync(tmp, FINAL);
  }
  try { fs.unlinkSync(tmp); } catch {}
  const finalDur = spawnSync(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', FINAL], { encoding: 'utf8' });
  console.log('[mureka] DONE', FINAL, fs.statSync(FINAL).size, 'bytes, duration', String(finalDur.stdout || '').trim(), 's (before', dur + 's)');
})();
