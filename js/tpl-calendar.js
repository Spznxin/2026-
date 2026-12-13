(function(){
'use strict';

const C = window.StudioCore;

const MONTH_NAMES = [
  'JANUARY','FEBRUARY','MARCH','APRIL','MAY','JUNE',
  'JULY','AUGUST','SEPTEMBER','OCTOBER','NOVEMBER','DECEMBER'
];
const WEEKDAYS_FULL = ['MONDAY','TUESDAY','WEDNESDAY','THURSDAY','FRIDAY','SATURDAY','SUNDAY'];
const WEEKDAYS_SHORT = ['MON','TUE','WED','THU','FRI','SAT','SUN'];

// 对标参考视频 1440×1080 / 7.80s 的精确日历落位与 19 声卡点时间表
const REF_DAYS_19 = [1, 2, 3, 4, 5, 6, 8, 9, 13, 14, 17, 18, 19, 21, 23, 27, 29, 30, 31];
const REF_TIMES_19 = [
  0.333, 0.400, 0.500, 0.600, 0.667, 0.767, 0.867,
  1.233, 1.600, 1.800, 2.300, 2.800, 2.967, 3.167,
  3.800, 4.300, 4.433, 4.633, 4.733
];
const REF_OUTRO_START = 6.033;
const REF_TOTAL_DUR = 7.80;

const P = {
  year: 2026,
  month: 10,
  monthTitle: 'OCTOBER',
  latelyTitle: 'OCTOBER , LATELY.',
  outroLine1: 'SEE YOU NEXT TIME',
  outroLine2: '【持续收集好玩的照片和日常瞬间】',
  tileStyle: 'mosaic',     // 'mosaic' | 'rounded'
  popAnim: 'snap',         // 'snap' | 'pop'
  latelyColor: 'plum',     // 'plum' | 'white' | 'cream'
  totalDur: 7.80,
  ratio: '4:3',
  base: 1080,
  bitrate: 14,
  synthTrack: 'dreamy105',
  bgmOffset: 0,
  bpm: 118
};

let root, cv, ctx, fileInput, heroInput;
let items = [];
let heroItem = null;
let demoPool = [];
let SIZE = { W: 1440, H: 1080 };
let mode = 'idle', rafId = null, startTs = 0, playTime = 0, lastPopKey = '';
let recorder = null, chunks = [], recMime = '';
let bgmBuffer = null, bgmName = '', auditionObj = null;
let defaultBgmRaw = null, isDefaultBgm = true, userClearedDefaultBgm = false;
let customOnsets = [];
let mounted = false, seq = 0;

function el(name){ return root.querySelector(`[data-el="${name}"]`); }
function setStatus(msg, kind){ el('statusText').textContent = msg; el('status').className = 'statusbar' + (kind ? ' ' + kind : ''); }
function applySize(){
  SIZE = C.calcSize(P.ratio, P.base);
  if (cv.width !== SIZE.W || cv.height !== SIZE.H){ cv.width = SIZE.W; cv.height = SIZE.H; }
}

function getMonthMeta(year, month){
  const y = Math.max(1970, Math.min(2099, parseInt(year, 10) || 2026));
  const m = Math.max(1, Math.min(12, parseInt(month, 10) || 10));
  const days = new Date(y, m, 0).getDate();
  // 周一为第一列 (0=MON .. 6=SUN)
  const firstCol = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const rows = Math.ceil((firstCol + days) / 7);
  return { y, m, days, firstCol, rows };
}

/* 从任意音频缓冲提取旋律/鼓点起音峰值用于自动卡点 */
function extractOnsetsFromBuffer(buffer, startSec, spanSec){
  try {
    const ch = buffer.getChannelData(0);
    const sr = buffer.sampleRate;
    const hop = Math.max(1, Math.floor(sr * 0.01));
    const win = Math.max(hop * 2, Math.floor(sr * 0.03));
    const s0 = Math.max(0, Math.floor(startSec * sr));
    const s1 = Math.min(ch.length - win, Math.floor((startSec + spanSec) * sr));
    const rms = [];
    for (let i = s0; i < s1; i += hop){
      let sum = 0;
      for (let j = 0; j < win; j += 2){
        const v = ch[i + j];
        sum += v * v;
      }
      rms.push(Math.sqrt(sum / (win / 2)));
    }
    const maxR = rms.reduce((a, b) => Math.max(a, b), 0.001);
    const floorThresh = maxR * 0.22;
    const peaks = [];
    for (let i = 2; i < rms.length - 2; i++){
      if (rms[i] > floorThresh && rms[i] > rms[i - 1] * 1.18 && rms[i] > rms[i - 2] * 1.22 && rms[i] >= rms[i + 1]){
        const t = Number((i * 0.01).toFixed(3));
        if (!peaks.length || t - peaks[peaks.length - 1] >= 0.11) peaks.push(t);
      }
    }
    return peaks;
  } catch(e){
    return [];
  }
}

/* 把用户导入的多张照片/视频智能映射到当月日历日期与音乐落点时刻 */
function buildSchedule(itemList, opts, onsets){
  const meta = getMonthMeta(opts.year, opts.month);
  const totalDur = Math.max(4.5, opts.totalDur || REF_TOTAL_DUR);
  const timeScale = totalDur / REF_TOTAL_DUR;
  const outroStart = REF_OUTRO_START * timeScale;

  if (!itemList.length) return { meta, entries: [], outroStart, totalDur };

  const count = Math.min(itemList.length, meta.days);
  const used = new Set();
  const mapped = [];

  // 先尊重用户手动指定的日期
  itemList.slice(0, count).forEach((it, idx) => {
    const manual = parseInt(it.day, 10);
    if (manual >= 1 && manual <= meta.days && !used.has(manual)){
      used.add(manual);
      mapped.push({ item: it, day: manual, idx });
    } else {
      mapped.push({ item: it, day: null, idx });
    }
  });

  // 其余自动优先填满参考高亮日期骨架，再补齐剩余日期
  const candidateDays = [];
  REF_DAYS_19.forEach(d => { if (d <= meta.days && !used.has(d)) candidateDays.push(d); });
  for (let d = 1; d <= meta.days; d++){
    if (!used.has(d) && !candidateDays.includes(d)) candidateDays.push(d);
  }

  const autoRows = mapped.filter(m => m.day === null);
  if (autoRows.length <= 19 && candidateDays.length >= 19 && autoRows.length === itemList.length){
    // 与参考高亮分布保持均匀节奏
    for (let i = 0; i < autoRows.length; i++){
      const pick = autoRows.length === 19
        ? i
        : Math.min(candidateDays.length - 1, Math.round((i / Math.max(1, autoRows.length - 1)) * (Math.min(19, candidateDays.length) - 1)));
      let d = candidateDays[pick];
      while (used.has(d) && candidateDays.some(x => !used.has(x))){
        d = candidateDays.find(x => !used.has(x));
      }
      used.add(d);
      autoRows[i].day = d;
    }
  } else {
    let ci = 0;
    autoRows.forEach(m => {
      while (ci < candidateDays.length && used.has(candidateDays[ci])) ci++;
      const d = candidateDays[ci] || 1;
      used.add(d);
      m.day = d;
    });
  }

  mapped.sort((a, b) => a.day - b.day);

  const fillEnd = outroStart * 0.80; // ~4.82s when total=7.80s
  const hasCustomOnsets = onsets && onsets.length >= Math.max(4, Math.floor(mapped.length * 0.55));
  const entries = mapped.map((m, k) => {
    let popT;
    if (hasCustomOnsets){
      const valid = onsets.filter(t => t >= 0.25 && t <= fillEnd);
      if (valid.length >= mapped.length){
        const oi = Math.min(valid.length - 1, Math.round((k / Math.max(1, mapped.length - 1)) * (valid.length - 1)));
        popT = valid[oi];
      } else {
        popT = C.lerp(0.32 * timeScale, fillEnd, mapped.length === 1 ? 0 : k / (mapped.length - 1));
      }
    } else if (mapped.length <= 19){
      const ri = mapped.length === 19
        ? k
        : Math.min(REF_TIMES_19.length - 1, Math.round((k / Math.max(1, mapped.length - 1)) * (REF_TIMES_19.length - 1)));
      popT = REF_TIMES_19[ri] * timeScale;
    } else {
      const fastN = Math.min(7, mapped.length);
      if (k < fastN){
        popT = REF_TIMES_19[k] * timeScale;
      } else {
        const frac = (k - fastN) / Math.max(1, mapped.length - 1 - fastN);
        popT = C.lerp(REF_TIMES_19[7] * timeScale, fillEnd, frac);
      }
    }
    return { item: m.item, day: m.day, popT, order: k };
  });

  return { meta, entries, outroStart, totalDur };
}

/* 矢量四芒星闪烁图标 ✦ */
function drawSparkleStar(g, cx, cy, r, color){
  g.save();
  g.translate(cx, cy);
  g.fillStyle = color;
  g.beginPath();
  for (let i = 0; i < 8; i++){
    const ang = (i * Math.PI) / 4;
    const rad = i % 2 === 0 ? r : r * 0.26;
    const px = Math.cos(ang) * rad;
    const py = Math.sin(ang) * rad;
    if (i === 0) g.moveTo(px, py);
    else g.lineTo(px, py);
  }
  g.closePath();
  g.fill();
  g.restore();
}

/* 矢量双秋叶徽标（代替系统差异较大的 emoji，各平台保持清晰统一） */
function drawAutumnLeaves(g, cx, cy, s){
  g.save();
  g.translate(cx, cy);
  // 背面淡叶
  g.save();
  g.translate(-s * 0.1, -s * 0.28);
  g.rotate(-0.45);
  g.fillStyle = 'rgba(214, 152, 74, 0.85)';
  g.beginPath();
  g.moveTo(0, -s * 0.48);
  g.quadraticCurveTo(s * 0.42, -s * 0.12, 0, s * 0.45);
  g.quadraticCurveTo(-s * 0.42, -s * 0.12, 0, -s * 0.48);
  g.fill();
  g.restore();

  // 前景主叶
  g.save();
  g.translate(s * 0.14, s * 0.12);
  g.rotate(-0.78);
  const grd = g.createLinearGradient(-s * 0.4, -s * 0.5, s * 0.4, s * 0.5);
  grd.addColorStop(0, '#e28836');
  grd.addColorStop(1, '#9d4316');
  g.fillStyle = grd;
  g.beginPath();
  g.moveTo(0, -s * 0.55);
  g.quadraticCurveTo(s * 0.46, -s * 0.1, 0, s * 0.52);
  g.quadraticCurveTo(-s * 0.46, -s * 0.1, 0, -s * 0.55);
  g.fill();
  g.strokeStyle = 'rgba(255, 224, 178, 0.65)';
  g.lineWidth = Math.max(1, s * 0.06);
  g.beginPath(); g.moveTo(0, -s * 0.44); g.lineTo(0, s * 0.56); g.stroke();
  g.restore();
  g.restore();
}

/* 核心渲染：1:1 复刻「OCTOBER 照片月度日历」+ 结尾「OCTOBER, LATELY.」 */
function drawCalendarScene(g, heroEl, itemList, W, H, t, opts, onsets){
  g.fillStyle = '#0c1118';
  g.fillRect(0, 0, W, H);

  if (heroEl){
    C.drawCoverIn(g, heroEl, 0, 0, W, H, 1.0);
  }

  // 顶部与底部微弱自然压暗保护字迹识别，不破坏通透电影蓝色调
  const topShade = g.createLinearGradient(0, 0, 0, H * 0.34);
  topShade.addColorStop(0, 'rgba(10,16,28,0.16)');
  topShade.addColorStop(1, 'rgba(10,16,28,0)');
  g.fillStyle = topShade;
  g.fillRect(0, 0, W, H * 0.34);

  const botShade = g.createLinearGradient(0, H * 0.66, 0, H);
  botShade.addColorStop(0, 'rgba(10,16,28,0)');
  botShade.addColorStop(1, 'rgba(10,16,28,0.22)');
  g.fillStyle = botShade;
  g.fillRect(0, H * 0.66, W, H * 0.34);

  const sched = buildSchedule(itemList, opts, onsets);
  const { meta, entries, outroStart, totalDur } = sched;
  const isPortrait = H > W;

  let popKey = '';

  // ================= 阶段一：月度日历网格 & 照片卡点落位 =================
  if (t < outroStart){
    const gridW = isPortrait ? W * 0.90 : W * 0.722;
    const cellW = gridW / 7;
    const cellH = isPortrait ? cellW : cellW * 0.75; // 4:3 画幅下每格也是清爽 4:3
    const gridLeft = (W - gridW) / 2;
    const gridTop = isPortrait
      ? Math.max(H * 0.30, (H - meta.rows * cellH) * 0.56)
      : (meta.rows <= 5 ? H * 0.295 : H * 0.265);

    // 月份大标题 OCTOBER
    const titleSize = Math.round(Math.min(W, H) * (isPortrait ? 0.068 : 0.056));
    g.save();
    g.fillStyle = '#ffffff';
    g.shadowColor = 'rgba(0,0,0,0.24)';
    g.shadowBlur = Math.round(H * 0.015);
    g.font = `800 ${titleSize}px "Noto Sans SC", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const titleY = gridTop - Math.max(H * 0.125, cellH * 1.15);
    g.fillText((opts.monthTitle || 'OCTOBER').toUpperCase(), W / 2, titleY);
    g.restore();

    // 星期表头 MONDAY .. SUNDAY
    const wdLabels = cellW < 92 ? WEEKDAYS_SHORT : WEEKDAYS_FULL;
    const wdSize = Math.round(cellW * (cellW < 92 ? 0.145 : 0.118));
    g.save();
    g.fillStyle = 'rgba(255,255,255,0.95)';
    g.shadowColor = 'rgba(0,0,0,0.26)';
    g.shadowBlur = 8;
    g.font = `700 ${wdSize}px "Noto Sans SC", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'bottom';
    const wdY = gridTop - Math.max(6, cellH * 0.14);
    for (let c = 0; c < 7; c++){
      g.fillText(wdLabels[c], gridLeft + (c + 0.5) * cellW, wdY);
    }
    g.restore();

    // 先建立 day -> entry 映射
    const byDay = new Map();
    entries.forEach(en => byDay.set(en.day, en));

    const numSize = Math.max(12, Math.round(cellH * 0.165));
    const useRounded = opts.tileStyle === 'rounded';
    const pad = useRounded ? Math.max(2, cellW * 0.025) : 0;
    const rad = useRounded ? Math.max(4, cellW * 0.06) : 0;

    let visibleCount = 0;
    for (let d = 1; d <= meta.days; d++){
      const slotPos = meta.firstCol + (d - 1);
      const col = slotPos % 7;
      const row = Math.floor(slotPos / 7);
      const cx = gridLeft + col * cellW;
      const cy = gridTop + row * cellH;
      const en = byDay.get(d);
      const shown = !!(en && t >= en.popT);

      if (!shown){
        // 未填充或还未卡点到达的日期，清晰绘制白色日期数字
        g.save();
        g.fillStyle = '#ffffff';
        g.shadowColor = 'rgba(0,0,0,0.34)';
        g.shadowBlur = 6;
        g.font = `700 ${numSize}px "Noto Sans SC", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif`;
        g.textAlign = 'left';
        g.textBaseline = 'top';
        g.fillText(String(d), cx + cellW * 0.10, cy + cellH * 0.14);
        g.restore();
      } else {
        visibleCount++;
        const dt = t - en.popT;
        let sc = 1.0;
        let al = 1.0;
        if (opts.popAnim === 'pop' && dt < 0.11){
          const p = C.easeOutBack(dt / 0.11);
          sc = C.lerp(0.84, 1.0, p);
          al = C.clamp(dt / 0.04, 0, 1);
        }
        const tx = cx + pad + ((cellW - pad * 2) * (1 - sc)) / 2;
        const ty = cy + pad + ((cellH - pad * 2) * (1 - sc)) / 2;
        const tw = (cellW - pad * 2) * sc;
        const th = (cellH - pad * 2) * sc;

        g.save();
        g.globalAlpha = al;
        if (rad > 0) C.drawCoverRounded(g, en.item.el, tx, ty, tw, th, rad, 1.0);
        else C.drawCoverIn(g, en.item.el, tx, ty, tw, th, 1.0);
        g.restore();
      }
    }

    popKey = `grid-${visibleCount}`;
    return { popKey, visibleEntries: entries.filter(en => t >= en.popT) };
  }

  // ================= 阶段二：结尾空镜「OCTOBER , LATELY.」+ 闪烁打字落款 =================
  const ot = t - outroStart;
  const odur = Math.max(0.5, totalDur - outroStart);
  const op = C.clamp(ot / odur, 0, 1);

  const topColor = opts.latelyColor === 'white'
    ? '#ffffff'
    : (opts.latelyColor === 'cream' ? '#f7efe2' : '#6c4b66');

  // 顶部「OCTOBER , LATELY.」 + 秋叶图标
  const hdSize = Math.round(Math.min(W, H) * (isPortrait ? 0.050 : 0.046));
  const hdText = (opts.latelyTitle || 'OCTOBER , LATELY.').toUpperCase();
  const hdAlpha = C.easeOutCubic(C.clamp(ot / 0.22, 0, 1));
  g.save();
  g.globalAlpha = hdAlpha;
  g.font = `700 ${hdSize}px Georgia, "Noto Serif SC", "Times New Roman", serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const tw = g.measureText(hdText).width;
  const hdY = isPortrait ? H * 0.26 : H * 0.228;
  const leafS = hdSize * 0.44;
  const totalBlockW = tw + leafS * 2.2;
  const textCx = W / 2 - leafS * 0.9;

  if (opts.latelyColor !== 'plum'){
    g.shadowColor = 'rgba(0,0,0,0.42)';
    g.shadowBlur = 12;
  }
  g.fillStyle = topColor;
  g.fillText(hdText, textCx, hdY);
  drawAutumnLeaves(g, textCx + tw / 2 + leafS * 1.35, hdY - hdSize * 0.06, leafS);
  g.restore();

  // 背景氛围闪烁小星芒（对照参考片 k_04 / k_05）
  const sparkA1 = 0.35 + 0.65 * Math.abs(Math.sin(t * 7.2));
  const sparkA2 = 0.35 + 0.65 * Math.abs(Math.cos(t * 8.4));
  if (op < 0.48){
    drawSparkleStar(g, W * 0.405, H * 0.815, Math.max(5, H * 0.011 * sparkA1), '#ffffff');
    drawSparkleStar(g, W * 0.305, H * 0.875, Math.max(5, H * 0.011 * sparkA2), '#ffffff');
  }

  // 底部英文与中文打字机渐显落款
  const typeP = C.clamp(ot / (odur * 0.68), 0, 1);
  const l1 = (opts.outroLine1 || '').trim();
  const l2 = (opts.outroLine2 || '').trim();
  const l1Sub = l1.slice(0, Math.round(l1.length * typeP));
  const l2Sub = l2.slice(0, Math.round(l2.length * typeP));

  g.save();
  g.fillStyle = '#ffffff';
  g.shadowColor = 'rgba(0,0,0,0.58)';
  g.shadowBlur = 10;
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  if (l1Sub){
    const f1 = Math.round(Math.min(W, H) * (isPortrait ? 0.032 : 0.029));
    g.font = `900 ${f1}px "Noto Sans SC", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif`;
    const w1 = g.measureText(l1Sub).width;
    const y1 = H * 0.815;
    g.fillText(l1Sub, W / 2, y1);
    drawSparkleStar(g, W / 2 + w1 / 2 + f1 * 0.55, y1, f1 * (0.36 + 0.14 * Math.abs(Math.sin(t * 10))), '#ffffff');
  }
  if (l2Sub){
    const f2 = Math.round(Math.min(W, H) * (isPortrait ? 0.028 : 0.026));
    g.font = `700 ${f2}px "Noto Sans SC", "PingFang SC", sans-serif`;
    const w2 = g.measureText(l2Sub).width;
    const y2 = H * 0.878;
    g.fillText(l2Sub, W / 2, y2);
    drawSparkleStar(g, W / 2 + w2 / 2 + f2 * 0.55, y2, f2 * (0.36 + 0.14 * Math.abs(Math.cos(t * 10))), '#ffffff');
  }
  g.restore();

  return { popKey: 'outro', visibleEntries: [] };
}

/* 从演示真实照片生成 19 张视觉丰富的方格缩略画布（不同真实景别裁剪，避免单调重复） */
function buildDemoTileCanvas(srcCanvas, cropMode){
  const c = document.createElement('canvas');
  c.width = 480; c.height = 360;
  const g = c.getContext('2d');
  const sw = srcCanvas.width || 900, sh = srcCanvas.height || 600;
  const crops = [
    [0, 0, 1, 1],
    [0.05, 0.04, 0.72, 0.72],
    [0.24, 0.08, 0.72, 0.72],
    [0.14, 0.24, 0.72, 0.72],
    [0.0, 0.18, 0.68, 0.68],
    [0.28, 0.20, 0.68, 0.68]
  ];
  const cp = crops[cropMode % crops.length];
  const sx = sw * cp[0], sy = sh * cp[1], cw = sw * cp[2], ch = sh * cp[3];
  g.drawImage(srcCanvas, sx, sy, cw, ch, 0, 0, c.width, c.height);
  return c;
}

function buildHTML(){
  return `
  <aside class="col left">
    <div class="colhead">
      <span>日历照片/视频 <span class="cnt" data-el="slotCnt">0 格</span></span>
      <div class="headActs">
        <button class="mini accentMini" data-el="btnLoadDemo">演示素材</button>
        <button class="mini danger" data-el="btnClearAll">清空</button>
      </div>
    </div>

    <div style="margin:8px 12px 2px;padding:8px 10px;border-radius:10px;background:var(--panel2);border:1px solid var(--line);display:flex;align-items:center;gap:9px">
      <img data-el="heroThumb" alt="" style="width:52px;height:39px;border-radius:6px;object-fit:cover;background:#0d1016;flex:0 0 auto">
      <div style="min-width:0;flex:1">
        <div style="font-size:11.5px;font-weight:600;color:#e8ebf2">全屏风景底图 / 视频</div>
        <div data-el="heroName" style="font-size:10.5px;color:var(--dim);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">未选择（可从相册选）</div>
      </div>
      <button class="mini accentMini" data-el="btnPickHero">换底图</button>
    </div>

    <div class="slots" data-el="slots"></div>

    <div class="leftFoot">
      <div style="display:flex;gap:6px">
        <button class="pickbtn" style="flex:1" data-el="btnAlbum">＋ 导入日期照片 / 视频</button>
        <button class="mini goldMini" style="padding:0 11px;border-radius:9px" data-el="btnBgmLeft">🎵 换音乐</button>
      </div>
      <div class="dz" data-el="dz">
        <b>拖入照片、视频或背景音乐</b>
        <span>点击格子左上角可指定日期号数，默认 19 格踩点参考原片节奏</span>
      </div>
    </div>
  </aside>

  <section class="col mid">
    <div class="stage empty" data-el="stage">
      <div class="stageToolbar">
        <button class="stagePillBtn" data-el="btnJumpStart">空白网格</button>
        <button class="stagePillBtn" data-el="btnJumpMid">日历进行中</button>
        <button class="stagePillBtn" data-el="btnJumpFull">整月完成</button>
        <button class="stagePillBtn gold" data-el="btnJumpOutro">LATELY 结尾</button>
      </div>
      <canvas class="stageCv" data-el="cv" width="1440" height="1080"></canvas>
      <div class="stageEmpty" data-el="stageEmpty">
        <b>IG 同款 · 2026 月度照片日历</b>
        4:3 全屏风景底图 + 周历数字网 + 踩点连续跳格 + 结尾「OCTOBER , LATELY.」<br>
        <button class="mini accentMini" data-el="btnStageDemo">🎬 加载演示素材体验</button>
      </div>
      <div class="stageBeat hidden" data-el="stageBeat"><span class="beatLamp" data-el="studioLamp"></span><span data-el="stageBeatTxt">原片同款 · 7.8s</span></div>
    </div>

    <div class="transport">
      <button class="primary" data-el="btnPlay">预览</button>
      <div class="timelineWrap" data-el="timelineWrap">
        <div class="progress">
          <i data-el="bar"></i>
          <div class="ticks" data-el="ticks"></div>
          <div class="thumb" data-el="barThumb"></div>
        </div>
      </div>
      <span class="tc" data-el="tc">0.0s / 7.8s</span>
      <button class="mini" data-el="btnExportPng" style="padding:9px 11px;border-radius:8px;white-space:nowrap">导出海报 PNG</button>
      <button class="accent" data-el="btnExport">导出视频</button>
    </div>
    <div class="statusbar" data-el="status">
      <span data-el="statusText">就绪 · 默认已内置原片同款轻快配乐，点「演示素材」+「预览」即可观看</span>
      <span data-el="statusRight" style="font-variant-numeric:tabular-nums">1440×1080</span>
    </div>
  </section>

  <aside class="col right">
    <div class="sect">
      <h2><span>月份日历排布（2026 真实星期）</span></h2>
      <div class="field">
        <label>年份 / 月份</label>
        <div class="ctl" style="display:flex;gap:6px">
          <select data-el="pYear" style="width:48%">
            <option value="2025">2025 年</option>
            <option value="2026" selected>2026 年</option>
            <option value="2027">2027 年</option>
          </select>
          <select data-el="pMonth" style="width:52%">
            <option value="1">1 月 (JAN)</option><option value="2">2 月 (FEB)</option>
            <option value="3">3 月 (MAR)</option><option value="4">4 月 (APR)</option>
            <option value="5">5 月 (MAY)</option><option value="6">6 月 (JUN)</option>
            <option value="7">7 月 (JUL)</option><option value="8">8 月 (AUG)</option>
            <option value="9">9 月 (SEP)</option><option value="10" selected>10 月 (OCT)</option>
            <option value="11">11 月 (NOV)</option><option value="12">12 月 (DEC)</option>
          </select>
        </div>
      </div>
      <div class="field">
        <label>日历顶部大字</label>
        <div class="ctl"><input class="txtInput" data-el="pMonthTitle" value="OCTOBER"></div>
      </div>
      <div class="field">
        <label>图块风格</label>
        <div class="ctl"><select data-el="pTileStyle">
          <option value="mosaic" selected>4:3 无缝方格（原片默认）</option>
          <option value="rounded">圆角带间距卡片</option>
        </select></div>
      </div>
      <div class="field">
        <label>落格动效</label>
        <div class="ctl"><select data-el="pPopAnim">
          <option value="snap" selected>瞬现踩点（原片节奏）</option>
          <option value="pop">微弹Q萌放大</option>
        </select></div>
      </div>
    </div>

    <div class="sect">
      <h2><span>结尾 Empty Air 文案（6.0s 后）</span></h2>
      <div class="field">
        <label>主标题</label>
        <div class="ctl"><input class="txtInput" data-el="pLatelyTitle" value="OCTOBER , LATELY."></div>
      </div>
      <div class="field">
        <label>主标题色</label>
        <div class="ctl"><select data-el="pLatelyColor">
          <option value="plum" selected>复古梅紫（原片同款）</option>
          <option value="white">纯白高反差（深背景推荐）</option>
          <option value="cream">奶油暖白</option>
        </select></div>
      </div>
      <div class="field">
        <label>底部第一行</label>
        <div class="ctl"><input class="txtInput" data-el="pOutro1" value="SEE YOU NEXT TIME"></div>
      </div>
      <div class="field">
        <label>底部第二行</label>
        <div class="ctl"><input class="txtInput" data-el="pOutro2" value="【持续收集好玩的照片和日常瞬间】"></div>
      </div>
    </div>

    <div class="sect">
      <h2>
        <span>默认原声与音乐自动卡点</span>
        <button class="mini goldMini" data-el="btnBgm">🎵 替换音乐 / 视频</button>
      </h2>
      <div class="slider-field">
        <div class="top"><label>全片总时长</label><span class="val" data-el="vTotalDur">7.8s</span></div>
        <input type="range" data-el="pTotalDur" min="5.5" max="18.0" step="0.1" value="7.8">
      </div>
      <div class="bgm hidden" data-el="bgmBox">
        <span class="nm" data-el="bgmName">默认日历原声.mp3</span>
        <button data-el="btnAudition" style="color:#9eb6ff">试听</button>
        <button data-el="bgmClear">移除</button>
      </div>
      <div class="waveWrap hidden" data-el="waveWrap" title="左右拖动波形对齐前奏重拍"><canvas data-el="waveCv" width="310" height="54"></canvas></div>
      <div class="slider-field hidden" data-el="bgmOffWrap" style="margin-top:7px">
        <div class="top"><label>音乐起播点</label><span class="val" data-el="vBgmOff">0.00s</span></div>
        <input type="range" data-el="pBgmOff" min="0" max="60" step="0.05" value="0">
      </div>
      <div class="field" style="margin-top:8px">
        <label>备用内置配乐</label>
        <div class="ctl"><select data-el="pSynthTrack">
          <option value="dreamy105" selected>手账温暖 · 105 BPM</option>
          <option value="retro120">复古律动 · 120 BPM</option>
          <option value="none">关闭备用乐</option>
        </select></div>
      </div>
    </div>

    <details class="adv">
      <summary>画幅与导出参数</summary>
      <div class="advbody">
        <div class="field">
          <label>画幅比例</label>
          <div class="ctl"><select data-el="pRatio">
            <option value="4:3" selected>4:3 IG / 抖音横版（原片）</option>
            <option value="3:4">3:4 小红书竖版</option>
            <option value="9:16">9:16 满屏竖屏</option>
            <option value="16:9">16:9 宽屏</option>
          </select></div>
        </div>
        <div class="field">
          <label>清晰度</label>
          <div class="ctl"><select data-el="pBase">
            <option value="720">720p</option>
            <option value="1080" selected>1080p</option>
          </select></div>
        </div>
      </div>
    </details>
  </aside>`;
}

function renderSlots(){
  const heroThumb = el('heroThumb');
  const heroName = el('heroName');
  if (heroItem){
    heroThumb.src = heroItem.thumb || '';
    heroName.textContent = heroItem.name || '已设置底图';
  } else {
    heroThumb.removeAttribute('src');
    heroName.textContent = '未选择（点右侧「换底图」导入）';
  }

  const sched = buildSchedule(items, P, customOnsets);
  const dayById = new Map();
  sched.entries.forEach(en => dayById.set(en.item.id, en.day));

  const box = el('slots'); box.innerHTML = '';
  const total = Math.max(8, items.length + 1);
  for (let i = 0; i < total; i++){
    const it = items[i];
    const d = document.createElement('div');
    d.className = 'slot' + (it ? ' filled' : '');
    if (it){
      const dayNum = dayById.get(it.id);
      const badge = dayNum ? `${dayNum}日` : '备';
      d.innerHTML = `
        <div class="snum" title="点击修改对应日历几号">${badge}${it.day ? '*' : ''}</div>
        ${it.thumb ? `<img src="${it.thumb}" alt="">` : ''}
        <div class="sdel">×</div>
        <div class="sdur">${it.type==='video'?'视频':'照片'}</div>`;
      d.querySelector('.snum').addEventListener('click', e => {
        e.stopPropagation();
        const meta = getMonthMeta(P.year, P.month);
        const cur = it.day ? String(it.day) : '';
        const ans = window.prompt(`把「${it.name}」放到 ${P.month} 月几号？（输入 1~${meta.days}，留空恢复自动分配）`, cur);
        if (ans === null) return;
        const n = parseInt(ans.trim(), 10);
        it.day = (n >= 1 && n <= meta.days) ? n : null;
        renderSlots(); updateTop(); drawStatic();
      });
    } else {
      d.innerHTML = `<div class="snum">${C.pad2(i+1)}</div><div class="plus">+</div><div class="emptyTip">添加片段</div>`;
    }
    box.appendChild(d);
    d.addEventListener('click', e => {
      if (e.target.classList.contains('sdel')){
        e.stopPropagation();
        if (!it.isDemo) C.disposeMediaItem(it);
        items.splice(i, 1);
        renderSlots(); updateTop(); drawStatic();
        return;
      }
      if (it){
        // 点按素材时，自动把它设为当前背景或在提示里说明，双击或点击直接跳转到该格子出现时刻预览！
        const en = sched.entries.find(x => x.item.id === it.id);
        playTime = en ? Math.min(sched.outroStart - 0.05, en.popT + 0.05) : 4.8;
        drawStatic();
      } else {
        fileInput.click();
      }
    });
  }
  el('slotCnt').textContent = `${items.length} 格`;
}

function updateTop(){
  const T = P.totalDur;
  const ready = items.length > 0 || !!heroItem;
  if (root.classList.contains('active')){
    document.getElementById('topinfo').textContent = ready
      ? `${P.month}月照片日历 · ${items.length} 格 · ${C.fmt(T)}`
      : `${P.month}月照片日历 · 待导入素材`;
  }
  el('tc').textContent = `${C.fmt(playTime)} / ${C.fmt(T)}`;
  el('statusRight').textContent = `${SIZE.W}×${SIZE.H}`;
  el('btnPlay').disabled = !ready;
  el('btnExport').disabled = !ready || !C.canRecordCanvas(cv);
  el('btnExportPng').disabled = !ready;
  el('stageEmpty').classList.toggle('hidden', ready);
  el('stage').classList.toggle('empty', !ready);
  el('stageBeat').classList.toggle('hidden', !ready);
  el('stageBeatTxt').textContent = `原片同款 · ${items.length}格 · ${C.fmt(T)}`;

  const ticks = el('ticks'); ticks.innerHTML = '';
  const outroFrac = (REF_OUTRO_START / REF_TOTAL_DUR);
  const sp = document.createElement('span');
  sp.style.left = (outroFrac * 100).toFixed(2) + '%';
  sp.style.background = '#ffe600';
  ticks.appendChild(sp);

  if (bgmBuffer) C.drawWaveform(el('waveCv'), bgmBuffer, P.bgmOffset, T, P.bpm);
}

function drawStatic(){
  applySize();
  if (!heroItem && !items.length) return;
  const t = playTime >= 0 ? playTime : 4.85;
  drawCalendarScene(ctx, heroItem ? heroItem.el : (items[0] && items[0].el), items, SIZE.W, SIZE.H, t, P, customOnsets);
}

function refreshDemoAssets(){
  const scenes = window.DemoAssets.getScenes();
  if (heroItem && heroItem.isDemo && scenes[3]){
    heroItem.el = scenes[3].canvas;
    heroItem.thumb = scenes[3].thumb;
  }
  demoPool.forEach(d => {
    const sc = scenes[d.sceneIdx];
    if (sc && d.el){
      const next = buildDemoTileCanvas(sc.canvas, d.cropMode);
      d.el.getContext('2d').drawImage(next, 0, 0);
      d.thumb = C.grabThumb(d.el, 160);
    }
  });
}

function loadDemoAssets(silent){
  items.forEach(it => { if (!it.isDemo) C.disposeMediaItem(it); });
  if (heroItem && !heroItem.isDemo) C.disposeMediaItem(heroItem);
  items = [];
  demoPool = [];

  const scenes = window.DemoAssets.getScenes();
  const heroSc = scenes[3] || scenes[0];
  heroItem = {
    id: ++seq, isDemo: true, type: 'image',
    name: heroSc.name + '（风景底图）', el: heroSc.canvas, thumb: heroSc.thumb
  };

  // 用 8 张真实胶片实拍照的多景别裁剪组成 19 格丰富日历拼图
  const order = [0,1,2,4,5,6,7,3, 0,1,2,4,5,6,7, 0,2,5,7];
  order.forEach((scIdx, i) => {
    const sc = scenes[scIdx % scenes.length];
    const cropMode = Math.floor(i / 7) + (i % 4);
    const tileCv = buildDemoTileCanvas(sc.canvas, cropMode);
    const entry = {
      id: ++seq, isDemo: true, sceneIdx: scIdx % scenes.length, cropMode,
      type: 'image', name: sc.name, el: tileCv, thumb: C.grabThumb(tileCv, 160), day: null
    };
    items.push(entry);
    demoPool.push(entry);
  });

  playTime = 4.95; // 静态首次停在 19 张全部落地后的饱满日历页
  renderSlots(); applySize(); updateTop(); drawStatic();
  if (!silent){
    setStatus('已载入 19 格实拍演示日历 + 原片默认配乐，点「预览」看完整落格节奏', 'ok');
    C.toast('已载入月度照片日历演示素材', 'ok');
  }
}

async function addFiles(fileList, asHero){
  const files = Array.from(fileList).filter(f => f.type.startsWith('video/') || f.type.startsWith('image/') || /\.(jpe?g|png|webp|mp4|mov|webm)$/i.test(f.name||''));
  if (!files.length) return;
  setStatus(asHero ? '正在载入背景底图…' : '正在导入日历素材…', 'busy');
  for (const f of files){
    try {
      const m = await C.loadMediaFile(f);
      const item = Object.assign(m, { id: ++seq, isDemo: false, day: null });
      if (asHero){
        if (heroItem && !heroItem.isDemo) C.disposeMediaItem(heroItem);
        heroItem = item;
        break;
      } else {
        if (!heroItem){
          heroItem = item;
        } else {
          // 如果当前还是全套 demo，首次真实上传自动清空 demo（保留底图或一并更新）
          if (items.length && items.every(x => x.isDemo)) items = [];
          items.push(item);
        }
      }
    } catch(e){
      C.toast('读取失败：' + f.name, 'err');
    }
  }
  playTime = Math.min(P.totalDur * 0.72, 4.95);
  renderSlots(); applySize(); updateTop(); drawStatic();
  setStatus(`已准备底图 + ${items.length} 格日历素材`, 'ok');
}

async function ensureDefaultBgmDecoded(){
  if (bgmBuffer || userClearedDefaultBgm) return;
  try {
    if (!defaultBgmRaw){
      const resp = await fetch('assets/audio/calendar-default.mp3');
      if (!resp.ok) return;
      defaultBgmRaw = await resp.arrayBuffer();
    }
    const ac = C.ensureAudioCtx();
    bgmBuffer = await ac.decodeAudioData(defaultBgmRaw.slice(0));
    isDefaultBgm = true;
    customOnsets = [];
    const res = C.analyzeAudioBpmAndOffset(bgmBuffer);
    P.bgmOffset = 0;
    P.bpm = res.bpm || 118;
    if (mounted){
      bgmName = '默认月度日历原声.mp3（已精准对齐 7.8s）';
      el('bgmName').textContent = bgmName;
      el('bgmBox').classList.remove('hidden');
      el('waveWrap').classList.remove('hidden');
      el('bgmOffWrap').classList.remove('hidden');
      el('pBgmOff').max = Math.max(0.5, bgmBuffer.duration - 0.5).toFixed(2);
      el('pBgmOff').value = '0.00';
      el('vBgmOff').textContent = '0.00s';
      updateTop();
    }
  } catch(e){}
}

async function startPlayback(record){
  if (mode !== 'idle') return;
  if (!heroItem && !items.length) loadDemoAssets(true);
  C.stopAllAudio();
  mode = record ? 'recording' : 'playing';
  if (record) root.querySelector('.col.right').classList.add('locked');
  el('btnPlay').textContent = record ? '导出中' : '停止';
  el('btnPlay').disabled = record;
  el('btnExport').disabled = true;

  try {
    await ensureDefaultBgmDecoded();
    lastPopKey = '';
    if (heroItem && heroItem.type === 'video'){
      heroItem.el.pause();
      await C.seekTo(heroItem.el, heroItem.inPoint);
      await C.waitFrame(heroItem.el);
      try { heroItem.el.loop = true; const pr = heroItem.el.play(); if (pr && pr.catch) pr.catch(()=>{}); } catch(e){}
    }
    for (const it of items){
      if (it.type === 'video'){ it.el.pause(); await C.seekTo(it.el, it.inPoint); await C.waitFrame(it.el); }
    }
    applySize();

    let recDest = null;
    if (record){
      const stream = cv.captureStream(30);
      if (bgmBuffer || P.synthTrack !== 'none'){
        const ac = C.ensureAudioCtx(); recDest = ac.createMediaStreamDestination();
        recDest.stream.getAudioTracks().forEach(tr => stream.addTrack(tr));
      }
      recMime = C.pickMime();
      try { recorder = new MediaRecorder(stream, { mimeType: recMime, videoBitsPerSecond: P.bitrate * 1000000 }); }
      catch(e){ recorder = new MediaRecorder(stream); recMime = recorder.mimeType || 'video/webm'; }
      chunks = [];
      recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
      recorder.onstop = () => {
        const mime = (recorder && recorder.mimeType) || recMime || 'video/webm';
        const blob = new Blob(chunks, { type: mime });
        recorder = null; chunks = []; cleanup(); drawStatic();
        if (blob.size){ C.showExportVideoModal(blob, mime, `月度照片日历_${P.monthTitle}`); setStatus('导出成功', 'ok'); }
      };
    }

    drawCalendarScene(ctx, heroItem ? heroItem.el : items[0].el, items, SIZE.W, SIZE.H, 0, P, customOnsets);
    await new Promise(r => requestAnimationFrame(r));
    if (bgmBuffer) C.playBuffer(bgmBuffer, P.bgmOffset, null, true, recDest);
    else if (P.synthTrack !== 'none') C.startSynth(P.synthTrack, P.bpm, recDest);

    if (record){ recorder.start(1000); setStatus('正在导出 30fps 月度照片日历视频…', 'busy'); }
    else setStatus('预览中…', 'busy');

    startTs = performance.now(); playTime = 0;
    rafId = requestAnimationFrame(loop);
  } catch(e){
    setStatus('出错：' + e.message, 'err'); cleanup();
  }
}

function loop(){
  if (mode === 'idle') return;
  const T = P.totalDur, t = (performance.now() - startTs) / 1000;
  playTime = Math.min(t, T);
  const res = drawCalendarScene(ctx, heroItem ? heroItem.el : (items[0] && items[0].el), items, SIZE.W, SIZE.H, playTime, P, customOnsets);
  if (res && res.popKey !== lastPopKey){
    lastPopKey = res.popKey;
    C.flashLamp(el('studioLamp'));
    // 新落入日历的视频格自动起播
    const newest = res.visibleEntries[res.visibleEntries.length - 1];
    if (newest && newest.item.type === 'video' && newest.item.el.paused){
      try {
        newest.item.el.loop = true;
        newest.item.el.currentTime = newest.item.inPoint;
        const pr = newest.item.el.play(); if (pr && pr.catch) pr.catch(()=>{});
      } catch(e){}
    }
  }
  const pct = T > 0 ? Math.min(100, (playTime / T) * 100) : 0;
  el('bar').style.width = pct.toFixed(2) + '%';
  el('barThumb').style.left = pct.toFixed(2) + '%';
  el('tc').textContent = `${C.fmt(playTime)} / ${C.fmt(T)}`;
  if (t >= T){ stop(); return; }
  rafId = requestAnimationFrame(loop);
}

function stop(){
  if (mode === 'idle'){ C.stopAllAudio(); return; }
  if (rafId){ cancelAnimationFrame(rafId); rafId = null; }
  C.stopAllAudio();
  if (heroItem && heroItem.type === 'video'){ try { heroItem.el.pause(); } catch(e){} }
  items.forEach(it => { if (it.type === 'video'){ try { it.el.pause(); } catch(e){} } });
  if (mode === 'recording' && recorder && recorder.state !== 'inactive'){
    try { recorder.stop(); } catch(e){}
    setStatus('正在封装视频…', 'busy');
  } else { cleanup(); setStatus('就绪'); drawStatic(); }
}

function cleanup(){
  mode = 'idle';
  root.querySelector('.col.right').classList.remove('locked');
  el('btnPlay').textContent = '预览';
  const ready = items.length > 0 || !!heroItem;
  el('btnPlay').disabled = !ready;
  el('btnExport').disabled = !ready || !C.canRecordCanvas(cv);
}

function exportPngPoster(){
  applySize();
  const fullGridT = Math.min(P.totalDur * 0.72, 5.2);
  drawCalendarScene(ctx, heroItem ? heroItem.el : (items[0] && items[0].el), items, SIZE.W, SIZE.H, fullGridT, P, customOnsets);
  C.showExportImageModal(cv, `月度日历海报_${P.monthTitle}`);
  drawStatic();
}

function mount(container){
  if (mounted) return;
  mounted = true;
  root = container;
  root.innerHTML = buildHTML();
  cv = el('cv'); ctx = cv.getContext('2d', { alpha: false });

  fileInput = document.createElement('input');
  fileInput.type = 'file'; fileInput.accept = 'video/*,image/*'; fileInput.multiple = true;
  fileInput.style.display = 'none'; root.appendChild(fileInput);
  fileInput.addEventListener('change', e => { addFiles(e.target.files, false); fileInput.value = ''; });

  heroInput = document.createElement('input');
  heroInput.type = 'file'; heroInput.accept = 'video/*,image/*'; heroInput.multiple = false;
  heroInput.style.display = 'none'; root.appendChild(heroInput);
  heroInput.addEventListener('change', e => { addFiles(e.target.files, true); heroInput.value = ''; });

  const bgmInput = document.createElement('input');
  bgmInput.type = 'file'; bgmInput.accept = 'audio/*,video/*';
  bgmInput.style.display = 'none'; root.appendChild(bgmInput);
  async function loadBgmFile(f){
    if (!f) return;
    setStatus('正在解码音乐并分析起音卡点…', 'busy');
    try {
      bgmBuffer = await C.decodeAudioFile(f);
      isDefaultBgm = false;
      const res = C.analyzeAudioBpmAndOffset(bgmBuffer);
      P.bgmOffset = res.startOffset; P.bpm = res.bpm;
      customOnsets = extractOnsetsFromBuffer(bgmBuffer, P.bgmOffset, P.totalDur);
      bgmName = f.name; el('bgmName').textContent = `${f.name}（${res.bpm} BPM）`;
      el('bgmBox').classList.remove('hidden');
      el('waveWrap').classList.remove('hidden');
      el('bgmOffWrap').classList.remove('hidden');
      el('pBgmOff').max = Math.max(0.5, bgmBuffer.duration - 0.5).toFixed(2);
      el('pBgmOff').value = P.bgmOffset.toFixed(2);
      el('vBgmOff').textContent = P.bgmOffset.toFixed(2) + 's';
      updateTop(); drawStatic();
      setStatus(`已载入音乐（${res.bpm} BPM），日历照片已自动对齐音乐卡点`, 'ok');
      C.toast(`已对齐 ${res.bpm} BPM 节拍`, 'ok');
    } catch(err){ C.toast('音频解析失败', 'err'); }
  }
  bgmInput.addEventListener('change', e => { const f = e.target.files[0]; bgmInput.value = ''; loadBgmFile(f); });

  el('btnAlbum').addEventListener('click', () => fileInput.click());
  el('btnPickHero').addEventListener('click', () => heroInput.click());
  el('dz').addEventListener('click', () => fileInput.click());
  el('btnBgm').addEventListener('click', () => bgmInput.click());
  el('btnBgmLeft').addEventListener('click', () => bgmInput.click());
  el('btnLoadDemo').addEventListener('click', () => loadDemoAssets(false));
  el('btnStageDemo').addEventListener('click', () => loadDemoAssets(false));
  el('btnClearAll').addEventListener('click', () => {
    items.forEach(it => { if (!it.isDemo) C.disposeMediaItem(it); });
    if (heroItem && !heroItem.isDemo) C.disposeMediaItem(heroItem);
    items = []; heroItem = null; demoPool = [];
    renderSlots(); updateTop();
  });

  el('btnAudition').addEventListener('click', () => {
    if (!bgmBuffer) return;
    if (auditionObj){ C.stopAllAudio(); auditionObj = null; el('btnAudition').textContent = '试听'; return; }
    auditionObj = C.playBuffer(bgmBuffer, P.bgmOffset, 5, false);
    el('btnAudition').textContent = '停止';
    auditionObj.src.onended = () => { auditionObj = null; el('btnAudition').textContent = '试听'; };
  });
  el('bgmClear').addEventListener('click', () => {
    C.stopAllAudio(); bgmBuffer = null; P.bgmOffset = 0; customOnsets = []; isDefaultBgm = false; userClearedDefaultBgm = true;
    el('bgmBox').classList.add('hidden'); el('waveWrap').classList.add('hidden'); el('bgmOffWrap').classList.add('hidden');
    drawStatic();
  });
  el('pBgmOff').addEventListener('input', e => {
    P.bgmOffset = parseFloat(e.target.value);
    el('vBgmOff').textContent = P.bgmOffset.toFixed(2) + 's';
    if (bgmBuffer && !isDefaultBgm) customOnsets = extractOnsetsFromBuffer(bgmBuffer, P.bgmOffset, P.totalDur);
    updateTop(); drawStatic();
  });

  const waveWrap = el('waveWrap'); let wDrag = false, wStartX = 0, wStartOff = 0;
  waveWrap.addEventListener('mousedown', e => { if (!bgmBuffer) return; wDrag = true; wStartX = e.clientX; wStartOff = P.bgmOffset; });
  window.addEventListener('mousemove', e => {
    if (!wDrag || !bgmBuffer) return;
    P.bgmOffset = C.clamp(wStartOff - (e.clientX - wStartX) * 0.03, 0, Math.max(0, bgmBuffer.duration - 0.5));
    el('pBgmOff').value = P.bgmOffset.toFixed(2);
    el('vBgmOff').textContent = P.bgmOffset.toFixed(2) + 's';
    if (!isDefaultBgm) customOnsets = extractOnsetsFromBuffer(bgmBuffer, P.bgmOffset, P.totalDur);
    updateTop(); drawStatic();
  });
  window.addEventListener('mouseup', () => { wDrag = false; });

  el('btnJumpStart').addEventListener('click', () => { if (mode==='playing') stop(); playTime = 0.05; drawStatic(); updateTop(); });
  el('btnJumpMid').addEventListener('click', () => { if (mode==='playing') stop(); playTime = P.totalDur * (2.6 / 7.80); drawStatic(); updateTop(); });
  el('btnJumpFull').addEventListener('click', () => { if (mode==='playing') stop(); playTime = P.totalDur * (5.2 / 7.80); drawStatic(); updateTop(); });
  el('btnJumpOutro').addEventListener('click', () => { if (mode==='playing') stop(); playTime = P.totalDur * 0.90; drawStatic(); updateTop(); });

  el('pYear').addEventListener('change', e => { P.year = parseInt(e.target.value, 10); renderSlots(); drawStatic(); });
  el('pMonth').addEventListener('change', e => {
    const prevName = MONTH_NAMES[P.month - 1];
    P.month = parseInt(e.target.value, 10);
    const nextName = MONTH_NAMES[P.month - 1];
    if (P.monthTitle.toUpperCase() === prevName){
      P.monthTitle = nextName;
      el('pMonthTitle').value = nextName;
    }
    if (P.latelyTitle.toUpperCase() === `${prevName} , LATELY.`){
      P.latelyTitle = `${nextName} , LATELY.`;
      el('pLatelyTitle').value = P.latelyTitle;
    }
    renderSlots(); updateTop(); drawStatic();
  });
  el('pMonthTitle').addEventListener('input', e => { P.monthTitle = e.target.value || 'OCTOBER'; drawStatic(); });
  el('pTileStyle').addEventListener('change', e => { P.tileStyle = e.target.value; drawStatic(); });
  el('pPopAnim').addEventListener('change', e => { P.popAnim = e.target.value; drawStatic(); });
  el('pLatelyTitle').addEventListener('input', e => { P.latelyTitle = e.target.value || ''; drawStatic(); });
  el('pLatelyColor').addEventListener('change', e => { P.latelyColor = e.target.value; drawStatic(); });
  el('pOutro1').addEventListener('input', e => { P.outroLine1 = e.target.value; drawStatic(); });
  el('pOutro2').addEventListener('input', e => { P.outroLine2 = e.target.value; drawStatic(); });
  el('pTotalDur').addEventListener('input', e => {
    P.totalDur = parseFloat(e.target.value);
    el('vTotalDur').textContent = P.totalDur.toFixed(1) + 's';
    if (bgmBuffer && !isDefaultBgm) customOnsets = extractOnsetsFromBuffer(bgmBuffer, P.bgmOffset, P.totalDur);
    updateTop(); drawStatic();
  });
  el('pSynthTrack').addEventListener('change', e => { P.synthTrack = e.target.value; });
  el('pRatio').addEventListener('change', e => { P.ratio = e.target.value; applySize(); updateTop(); drawStatic(); });
  el('pBase').addEventListener('change', e => { P.base = parseInt(e.target.value, 10); applySize(); updateTop(); drawStatic(); });

  const wrap = el('timelineWrap'); let scrubbing = false;
  function seekEv(e){
    if ((!heroItem && !items.length) || mode === 'recording') return;
    if (mode === 'playing') stop();
    const r = wrap.getBoundingClientRect();
    const pct = C.clamp(((e.touches ? e.touches[0].clientX : e.clientX) - r.left) / r.width, 0, 1);
    playTime = pct * P.totalDur;
    el('bar').style.width = (pct * 100).toFixed(2) + '%';
    el('barThumb').style.left = (pct * 100).toFixed(2) + '%';
    el('tc').textContent = `${C.fmt(playTime)} / ${C.fmt(P.totalDur)}`;
    drawCalendarScene(ctx, heroItem ? heroItem.el : (items[0] && items[0].el), items, SIZE.W, SIZE.H, playTime, P, customOnsets);
  }
  wrap.addEventListener('mousedown', e => { scrubbing = true; seekEv(e); });
  window.addEventListener('mousemove', e => { if (scrubbing) seekEv(e); });
  window.addEventListener('mouseup', () => { scrubbing = false; });

  el('btnPlay').addEventListener('click', () => { if (mode === 'playing') stop(); else if (mode === 'idle') startPlayback(false); });
  el('btnExport').addEventListener('click', () => { if (mode === 'idle') startPlayback(true); });
  el('btnExportPng').addEventListener('click', exportPngPoster);

  const dz = el('dz');
  root.addEventListener('dragover', e => { if (e.dataTransfer && Array.from(e.dataTransfer.types||[]).includes('Files')){ e.preventDefault(); dz.classList.add('over'); } });
  root.addEventListener('dragleave', e => { if (!e.relatedTarget || !root.contains(e.relatedTarget)) dz.classList.remove('over'); });
  root.addEventListener('drop', e => {
    dz.classList.remove('over');
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length){
      e.preventDefault();
      const files = Array.from(e.dataTransfer.files);
      const audioFile = files.find(f => f.type.startsWith('audio/') || /\.(mp3|wav|m4a|flac|ogg|aac)$/i.test(f.name||''));
      if (audioFile) loadBgmFile(audioFile);
      const mediaFiles = files.filter(f => f !== audioFile);
      if (mediaFiles.length) addFiles(mediaFiles, false);
    }
  });

  if (window.DemoAssets && window.DemoAssets.onPhotoLoaded){
    window.DemoAssets.onPhotoLoaded(() => {
      if (demoPool.length || (heroItem && heroItem.isDemo)){
        refreshDemoAssets();
        renderSlots();
        drawStatic();
      }
    });
  }

  applySize(); renderSlots(); updateTop();
  fetch('assets/audio/calendar-default.mp3').then(r => r.ok ? r.arrayBuffer() : null).then(ab => {
    if (ab && !defaultBgmRaw){
      defaultBgmRaw = ab;
      if (!bgmBuffer && !userClearedDefaultBgm){
        el('bgmName').textContent = '默认月度日历原声.mp3（点预览自动载入卡点）';
        el('bgmBox').classList.remove('hidden');
      }
    }
  }).catch(() => {});
}

let previewDemoCache = null;
function renderHomePreview(g, W, H, t){
  const scenes = window.DemoAssets.getScenes();
  const hero = scenes[3] || scenes[0];
  if (!previewDemoCache || previewDemoCache.heroRef !== hero.canvas || previewDemoCache.loaded !== hero.loaded){
    const order = [0,1,2,4,5,6,7,3, 0,1,2,4,5,6,7, 0,2,5,7];
    previewDemoCache = {
      heroRef: hero.canvas,
      loaded: hero.loaded,
      tiles: order.map((scIdx, i) => ({
        id: 'p' + i,
        el: buildDemoTileCanvas(scenes[scIdx % scenes.length].canvas, Math.floor(i / 7) + (i % 4)),
        day: null
      }))
    };
  }
  const cycle = 7.80;
  drawCalendarScene(g, hero.canvas, previewDemoCache.tiles, W, H, t % cycle, {
    year: 2026, month: 10, monthTitle: 'OCTOBER', latelyTitle: 'OCTOBER , LATELY.',
    outroLine1: 'SEE YOU NEXT TIME', outroLine2: '2026 MONTHLY CALENDAR',
    tileStyle: 'mosaic', popAnim: 'snap', latelyColor: 'plum', totalDur: cycle
  }, null);
}

window.TplCalendar = {
  mount,
  activate(){ refreshDemoAssets(); applySize(); updateTop(); drawStatic(); },
  deactivate(){ stop(); },
  togglePlay(){ if (mode === 'playing') stop(); else if (mode === 'idle') startPlayback(false); },
  loadDemo(){ loadDemoAssets(false); },
  renderHomePreview
};
})();
