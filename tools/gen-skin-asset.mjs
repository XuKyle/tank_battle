// 生成插画皮肤图集 assets/skin_atlas.png（从 generated-images 的两张 AI 样张裁剪）
// 坦克贴图：从阵容图按统一 3:2 裁剪框裁出后，四周做径向羽化 alpha（边缘渐隐，避免矩形底板露边），
// 与 1:1 拼图样张 new-style-mockup.html 里的 tankSprite 完全同一手法；同时输出帧表 JSON 供 SKIN_FRAMES 使用。
// 用法：node tools/gen-skin-asset.mjs
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const GEN = path.join(ROOT, 'generated-images');
const TMP = fs.existsSync('F:/WorkBuddyData/wbtemp') ? 'F:/WorkBuddyData/wbtemp/wbprobe' : path.join(ROOT, '.pb_tmp');
fs.mkdirSync(TMP, { recursive: true });
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

const TILE_ORDER = ['ground', 'brick', 'steel', 'water', 'grass', 'ice', 'eagle'];
const CROP = {
  ground: { img: 'scene', x: 840, y: 16, w: 200, h: 180 },
  brick: { img: 'scene', x: 104, y: 612, w: 128, h: 120 },
  steel: { img: 'scene', x: 296, y: 232, w: 120, h: 120 },
  water: { img: 'scene', x: 112, y: 992, w: 136, h: 136 },
  ice: { img: 'scene', x: 424, y: 1072, w: 136, h: 136 },
  grass: { img: 'scene', x: 1200, y: 1000, w: 160, h: 160 },
  eagle: { img: 'scene', x: 696, y: 0, w: 112, h: 120 },
  t_player: { img: 'lineup', x: 129, y: 83, w: 651, h: 434 },
  t_olive: { img: 'lineup', x: 851, y: 74, w: 618, h: 412 },
  t_red: { img: 'lineup', x: 112, y: 523, w: 654, h: 436 },
  t_silver: { img: 'lineup', x: 757, y: 537, w: 691, h: 461 },
  t_teal: { img: 'lineup', x: 129, y: 993, w: 639, h: 426 },
  t_boss: { img: 'lineup', x: 757, y: 976, w: 774, h: 516 }
};
// fac：原图里坦克炮口朝向（0 上 1 右 2 下 3 左）；AI 阵容图里紫金 Boss 炮口朝下，其余朝右
const TANK_ORDER = ['t_player', 't_olive', 't_silver', 't_red', 't_teal', 't_boss'];
const TANK_FAC = { t_player: 1, t_olive: 1, t_silver: 1, t_red: 1, t_teal: 1, t_boss: 2 };
const TANK_W = 160, TILE = 64, ATLAS_W = 960, ATLAS_H = 224, TANK_Y = 80;

const page = `<!doctype html><meta charset="utf-8"><pre id="out">loading</pre>
<script>
const scene=new Image(), lineup=new Image();
let ready=0;
scene.onload=lineup.onload=()=>{ if(++ready===2) build(); };
scene.src='file:///${GEN.replace(/\\/g, '/')}/新画风战场样张.png';
lineup.src='file:///${GEN.replace(/\\/g, '/')}/新画风坦克阵容.png';
const CROP=${JSON.stringify(CROP)};
const TILE_ORDER=${JSON.stringify(TILE_ORDER)};
const TANK_ORDER=${JSON.stringify(TANK_ORDER)};
const TANK_FAC=${JSON.stringify(TANK_FAC)};
const TANK_W=${TANK_W}, TILE=${TILE};
const ATLAS_W=${ATLAS_W}, ATLAS_H=${ATLAS_H}, TANK_Y=${TANK_Y};

function cutTank(img, c, key) {
  // 与样张同一手法：紧裁剪 + 径向羽化（中心实、边缘渐隐），不依赖抠图，避免车体被误伤
  const w = c.w, h = c.h;
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  g.drawImage(img, c.x, c.y, w, h, 0, 0, w, h);
  g.globalCompositeOperation = 'destination-in';
  const grd = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.34, w / 2, h / 2, Math.max(w, h) * 0.54);
  grd.addColorStop(0, 'rgba(0,0,0,1)');
  grd.addColorStop(0.66, 'rgba(0,0,0,1)');
  grd.addColorStop(0.86, 'rgba(0,0,0,0.55)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd; g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'source-over';
  if (key === 't_boss') {
    // 清掉原图右下角的「AI生成」水印：高亮 + 低饱和的灰白像素
    const id = g.getImageData(0, 0, w, h), d = id.data;
    for (let i = 0; i < w * h; i++) {
      const q = i * 4, r = d[q], gg = d[q + 1], b = d[q + 2];
      const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b);
      const luma = 0.299 * r + 0.587 * gg + 0.114 * b;
      if ((mx - mn) <= 18 && luma >= 112) d[q + 3] = 0;
    }
    g.putImageData(id, 0, 0);
  }
  return cv;
}

function build(){
  try{
    const atlas=document.createElement('canvas');
    atlas.width=ATLAS_W; atlas.height=ATLAS_H;
    const g=atlas.getContext('2d');
    g.imageSmoothingEnabled=true; g.imageSmoothingQuality='high';
    TILE_ORDER.forEach((k,i)=>{
      const c=CROP[k];
      g.drawImage(scene, c.x,c.y,c.w,c.h, i*TILE,0,TILE,TILE);
    });
    const frames={};
    const dbg=[];  // 调试信息：帧尺寸
    TANK_ORDER.forEach((k,i)=>{
      const sp=cutTank(lineup, CROP[k], k);
      const hh=Math.round(TANK_W*sp.height/sp.width);
      const x=i*TANK_W, y=TANK_Y;
      g.drawImage(sp, 0,0,sp.width,sp.height, x,y,TANK_W,Math.min(hh, ATLAS_H-y));
      frames[k]=[x,y,TANK_W,hh];
      dbg.push(k+' src='+sp.width+'x'+sp.height+' -> '+TANK_W+'x'+hh);
    });
    const info={frames:frames, dbg:dbg, atlas:[ATLAS_W,ATLAS_H], tiles:{}};
    TILE_ORDER.forEach((k,i)=>{ info.tiles[k]=[i*TILE,0,TILE,TILE]; });
    document.getElementById('out').textContent='OK '+JSON.stringify(info)+' '+atlas.toDataURL('image/png');
  }catch(e){ document.getElementById('out').textContent='ERR '+e.message; }
}
</script>`;

const htmlPath = path.join(TMP, 'skin-atlas-gen.html');
fs.writeFileSync(htmlPath, page);
const prof = path.join(TMP, 'skingenprof_' + Date.now());
fs.mkdirSync(prof, { recursive: true });
const dom = execFileSync(EDGE, ['--headless=new', '--disable-gpu', '--allow-file-access-from-files', '--user-data-dir=' + prof, '--virtual-time-budget=5000', '--dump-dom', 'file:///' + htmlPath.replace(/\\/g, '/')], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
const m = /<pre id="out">([\s\S]*?)<\/pre>/.exec(dom);
const txt = m ? m[1].trim() : '';
if (!txt.startsWith('OK ')) { console.error('FAILED:', txt.slice(0, 400)); process.exit(1); }
const sp = txt.indexOf(' data:image/png;base64,');
const info = JSON.parse(txt.slice(3, sp));
const buf = Buffer.from(txt.slice(sp + ' data:image/png;base64,'.length), 'base64');
const out = path.join(ROOT, 'assets', 'skin_atlas.png');
fs.writeFileSync(out, buf);
fs.writeFileSync(path.join(ROOT, 'tools', 'skin-atlas-frames.json'), JSON.stringify(info, null, 2) + '\n');
console.log('atlas written', out, buf.length + 'B', buf.readUInt32BE(16) + 'x' + buf.readUInt32BE(20));
console.log(info.dbg.join('\n'));
console.log('frames', JSON.stringify(info.frames));
try { fs.rmSync(prof, { recursive: true, force: true }); fs.rmSync(htmlPath, { force: true }); } catch (e) {}
