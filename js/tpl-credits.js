(function(){
'use strict';

const C = window.StudioCore;

const DEFAULT_CREDITS = `# 鸣谢

领衔主演
老己

导演 / 编剧 / 剪辑
2026 努力生活的我

场地支持
上海 · 京都 · 镰仓
大阪 · 富士山 · 川西理塘
塞维利亚 · 巴黎

技术支持
2026 年终总结工坊
手机相册 · 随手拍的每一帧

网络与能量提供
冰美式 · 晚风 · 日落
永远在线的好朋友

特别鸣谢
每一个认真走过的瞬间
爱你老己，2027 见`;

const P = {
  targetYear: '2026',
  startYear: '2021',
  creditsHeading: '鸣谢',
  creditsText: DEFAULT_CREDITS,
  introDur: 3.8,
  cutStart: 5.50,        // 默认对齐原声 "Sometimes" 开口重拍（5.50s），之前保持一条主开场视频
  totalDur: 23.8,
  cutInterval: 0.46,     // 对齐默认原声 130 BPM 鼓点
  bodyTransition: 'dissolve', // 'dissolve' | 'cut'
  ratio: '16:9',
  base: 1080,
  bitrate: 14,
  synthTrack: 'cinema88',
  bgmOffset: 0,
  bpm: 130,
  leftWidthPct: 58,
  fontScale: 1.0
};

let root, cv, ctx, fileInput;
let segs = [], SIZE = { W: 1920, H: 1080 };
let mode = 'idle', rafId = null, startTs = 0, playTime = 0, lastClipIdx = -1, lastOverlayIdx = -1;
let recorder = null, chunks = [], recMime = '';
let bgmBuffer = null, bgmName = '', auditionObj = null;
let defaultBgmRaw = null, defaultBgmLoading = false, userClearedDefaultBgm = false, isDefaultBgm = true;
let maskCanvas = null, maskCtx = null;
let holeFracCache = null;
let mounted = false, seq = 0, curIdx = -1;

function el(name){ return root.querySelector(`[data-el="${name}"]`); }
function setStatus(msg, kind){ el('statusText').textContent = msg; el('status').className = 'statusbar' + (kind ? ' ' + kind : ''); }
function applySize(){
  SIZE = C.calcSize(P.ratio, P.base);
  if (cv.width !== SIZE.W || cv.height !== SIZE.H){ cv.width = SIZE.W; cv.height = SIZE.H; }
}

function parseCreditsLines(text){
  const raw = (text || '').split(/\r?\n/);
  const lines = [];
  raw.forEach((line, idx) => {
    const tr = line.trim();
    if (!tr){
      lines.push({ kind: 'gap', text: '' });
    } else if (tr.startsWith('#')){
      lines.push({ kind: 'title', text: tr.replace(/^#+\s*/, '') });
    } else {
      // 如果前一行是空行或文件开头且下一行非空，则视为小节标题
      const prevEmpty = idx === 0 || !raw[idx - 1].trim();
      const nextNonEmpty = idx + 1 < raw.length && !!raw[idx + 1].trim();
      if (prevEmpty && nextNonEmpty && tr.length <= 16){
        lines.push({ kind: 'section', text: tr });
      } else {
        lines.push({ kind: 'body', text: tr });
      }
    }
  });
  return lines;
}

/* 自动定位年份文字最宽实心笔画中心，确保穿出镂空数字时不撞黑边 */
function getCutoutTargetFrac(str){
  const key = String(str || '2026');
  if (holeFracCache && holeFracCache.key === key) return holeFracCache;
  const PW = 360, PH = 160, fs = 104;
  const pc = document.createElement('canvas');
  pc.width = PW; pc.height = PH;
  const pg = pc.getContext('2d');
  pg.font = `900 ${fs}px -apple-system, BlinkMacSystemFont, "Arial Black", "PingFang SC", sans-serif`;
  pg.textAlign = 'center';
  pg.textBaseline = 'middle';
  pg.fillStyle = '#fff';
  pg.fillText(key, PW / 2, PH / 2);
  const data = pg.getImageData(0, 0, PW, PH).data;
  const inside = (x, y) => x >= 0 && x < PW && y >= 0 && y < PH && data[(y * PW + x) * 4 + 3] > 180;
  let bestScore = -1, bestX = PW / 2, bestY = PH / 2;
  for (let y = 12; y < PH - 12; y += 2){
    for (let x = 20; x < PW - 20; x += 2){
      if (!inside(x, y)) continue;
      let clearR = 0;
      for (let r = 2; r <= 18; r += 2){
        if (inside(x + r, y) && inside(x - r, y) && inside(x, y + r) && inside(x, y - r) &&
            inside(x + r * 0.7, y + r * 0.7) && inside(x - r * 0.7, y - r * 0.7) &&
            inside(x + r * 0.7, y - r * 0.7) && inside(x - r * 0.7, y + r * 0.7)){
          clearR = r;
        } else break;
      }
      const distCenter = Math.hypot(x - PW / 2, y - PH / 2);
      const score = clearR * 12 - distCenter * 0.14;
      if (score > bestScore){ bestScore = score; bestX = x; bestY = y; }
    }
  }
  holeFracCache = { key, fx: (bestX - PW / 2) / fs, fy: (bestY - PH / 2) / fs };
  return holeFracCache;
}

/* 开场主画面与「Sometimes」之后卡点切换渲染器
 * t < switchT: 始终连续播放第 01 段主开场视频/画面（滚动数字内 & 穿框后均不切换）
 * t >= switchT: 从重拍起开始按 cutInterval 卡点切换其他照片/片段
 */
function resolveActiveShot(arr, t, opts){
  const introDur = opts.introDur;
  const switchT = Math.max(introDur, opts.cutStart != null ? opts.cutStart : 5.50);
  if (t < switchT || arr.length <= 1){
    return { curI: 0, prevI: 0, mixP: 0, driftA: 1.0 + C.clamp(t / Math.max(1, switchT), 0, 1) * 0.06, driftB: 1.0 };
  }
  const cutInt = Math.max(0.20, opts.cutInterval || 0.46);
  const poolLen = arr.length - 1; // 除第01段主开场外其余素材轮换
  const k = Math.floor((t - switchT) / cutInt);
  const frac = ((t - switchT) - k * cutInt) / cutInt;
  const curI = 1 + (k % poolLen);
  const prevI = k === 0 ? 0 : (1 + ((k - 1) % poolLen));
  const useDissolve = (opts.bodyTransition || 'dissolve') === 'dissolve';
  const dissolveWin = 0.28; // 重拍命中瞬间快速 0.13s 光学叠化过去
  const mixP = useDissolve
    ? (frac < dissolveWin ? C.easeOutCubic(frac / dissolveWin) : 1)
    : 1;
  return {
    curI,
    prevI,
    mixP,
    driftA: 1.0 + frac * 0.03,
    driftB: 1.04
  };
}

function drawShotComposite(g, arr, x, y, w, h, rad, shot){
  g.save();
  if (shot.mixP < 0.998 && shot.prevI !== shot.curI){
    if (rad > 0) C.drawCoverRounded(g, arr[shot.prevI].el, x, y, w, h, rad, shot.driftB);
    else C.drawCoverIn(g, arr[shot.prevI].el, x, y, w, h, shot.driftB);
    if (shot.mixP > 0.002){
      g.globalAlpha = shot.mixP;
      if (rad > 0) C.drawCoverRounded(g, arr[shot.curI].el, x, y, w, h, rad, shot.driftA);
      else C.drawCoverIn(g, arr[shot.curI].el, x, y, w, h, shot.driftA);
    }
  } else {
    if (rad > 0) C.drawCoverRounded(g, arr[shot.curI].el, x, y, w, h, rad, shot.driftA);
    else C.drawCoverIn(g, arr[shot.curI].el, x, y, w, h, shot.driftA);
  }
  g.restore();
}

/* 核心渲染：2021→2026 镂空数字内持续播放一条主开场视频 + 穿越数字 + Sometimes 响起后开始卡点切其他照片 */
function drawCreditsScene(g, arr, W, H, t, opts){
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  if (!arr.length) return -1;

  const introDur = opts.introDur;
  const totalDur = opts.totalDur;
  const shot = resolveActiveShot(arr, t, opts);

  // Phase 1: 0 ~ introDur
  //   0.00~0.50: 黑底镂空 2021..2026 数字滚动，数字里面持续播放同一条主开场视频（arr[0]）
  //   0.50~0.62: 定格 2026 并蓄力前推
  //   0.62~1.00: 相机直接穿入 2026 镂空数字内部，直达全屏同条主视频
  if (t < introDur){
    const p = C.clamp(t / introDur, 0, 1);
    const rollPhase = C.clamp(p / 0.50, 0, 1);
    const holdPhase = C.clamp((p - 0.50) / 0.12, 0, 1);
    const zoomPhase = C.clamp((p - 0.62) / 0.38, 0, 1);
    const zoomEase = Math.pow(zoomPhase, 2.4);

    // 1. 底层满铺始终绘制第 01 段主开场视频/画面（未到 Sometimes 不切其他照片）
    drawShotComposite(g, arr, 0, 0, W, H, 0, shot);

    // 2. 构建黑色前景蒙版，用 destination-out 真正镂空出滚动数字
    if (!maskCanvas){ maskCanvas = document.createElement('canvas'); maskCtx = maskCanvas.getContext('2d'); }
    if (maskCanvas.width !== W || maskCanvas.height !== H){ maskCanvas.width = W; maskCanvas.height = H; }
    const mg = maskCtx;
    mg.globalCompositeOperation = 'source-over';
    mg.clearRect(0, 0, W, H);
    mg.fillStyle = '#000000';
    mg.fillRect(0, 0, W, H);

    const startNum = parseInt(opts.startYear, 10) || 2021;
    const endNum = parseInt(opts.targetYear, 10) || 2026;
    const years = [];
    const dir = endNum >= startNum ? 1 : -1;
    const steps = Math.min(8, Math.abs(endNum - startNum));
    for (let i = 0; i <= steps; i++) years.push(String(startNum + i * dir));
    if (years[years.length - 1] !== String(opts.targetYear)) years[years.length - 1] = String(opts.targetYear);

    const fontSize = Math.round(Math.min(W * 0.25, H * 0.44));
    const lineH = fontSize * 1.18;
    const scrollIdx = C.easeOutCubic(rollPhase) * (years.length - 1);

    // 对准 targetYear 最宽实心笔画（如 '0' 侧壁 / '2' 横底），指数放大直穿镂空内部
    const hole = getCutoutTargetFrac(opts.targetYear);
    const camPan = C.easeInOutCubic(C.clamp(zoomPhase / 0.55, 0, 1));
    const camX = hole.fx * fontSize * camPan;
    const camY = hole.fy * fontSize * camPan;
    const sc = (1 + holdPhase * 0.07) * Math.pow(44, zoomEase);

    mg.save();
    mg.globalCompositeOperation = 'destination-out';
    mg.translate(W / 2, H / 2);
    mg.scale(sc, sc);
    mg.translate(-camX, -camY);
    mg.font = `900 ${fontSize}px -apple-system, BlinkMacSystemFont, "Arial Black", "PingFang SC", sans-serif`;
    mg.textAlign = 'center';
    mg.textBaseline = 'middle';
    years.forEach((yr, idx) => {
      const dy = (idx - scrollIdx) * lineH;
      if (Math.abs(dy) < H * 0.85){
        const a = C.clamp(1 - Math.abs(dy) / (lineH * 1.12), 0.14, 1);
        mg.globalAlpha = zoomPhase > 0.02 ? (idx === years.length - 1 ? 1 : Math.max(0, 1 - zoomPhase * 4) * a) : a;
        mg.fillStyle = '#ffffff';
        mg.fillText(yr, 0, dy);
      }
    });
    mg.restore();

    // 穿越末段微柔化遮罩残边，确保 100% 干净穿出
    const maskOuterAlpha = 1 - C.easeInOutCubic(C.clamp((zoomPhase - 0.82) / 0.18, 0, 1));
    if (maskOuterAlpha > 0.004){
      g.save();
      g.globalAlpha = maskOuterAlpha;
      g.drawImage(maskCanvas, 0, 0);

      // 给镂空数字边缘加上细微电影银光内描边，立体穿框质感更强
      if (zoomPhase < 0.72){
        g.save();
        g.translate(W / 2, H / 2);
        g.scale(sc, sc);
        g.translate(-camX, -camY);
        g.font = `900 ${fontSize}px -apple-system, BlinkMacSystemFont, "Arial Black", "PingFang SC", sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        years.forEach((yr, idx) => {
          const dy = (idx - scrollIdx) * lineH;
          if (Math.abs(dy) < H * 0.85){
            const a = C.clamp(1 - Math.abs(dy) / (lineH * 1.12), 0.14, 1);
            if (zoomPhase > 0.02 && idx !== years.length - 1) return;
            g.globalAlpha = a * 0.42 * (1 - C.clamp((zoomPhase - 0.35) / 0.37, 0, 1));
            g.strokeStyle = 'rgba(220, 232, 255, 0.85)';
            g.lineWidth = Math.max(1.2, fontSize * 0.011);
            g.strokeText(yr, 0, dy);
          }
        });
        g.restore();
      }
      g.restore();
    }

    // 底部极简年份副标
    if (zoomPhase < 0.25){
      const fade = 1 - zoomPhase / 0.25;
      g.save();
      g.globalAlpha = fade * 0.74;
      g.fillStyle = '#ffffff';
      g.font = `500 ${Math.round(H * 0.024)}px "PingFang SC", sans-serif`;
      g.textAlign = 'center';
      g.fillText(`YEAR IN REVIEW · ${opts.targetYear}`, W / 2, H * 0.85);
      g.restore();
    }
    return { curI: shot.curI, nextI: shot.prevI };
  }

  // Phase 2: introDur ~ totalDur
  //   - introDur ~ cutStart(5.50s): 平滑收拢到左侧 16:9 视窗，继续播同一条主开场视频等待「Sometimes」
  //   - cutStart ~ totalDur: 「Sometimes」响起，开始随重拍节奏切换其他照片
  const ct = t - introDur;
  const cdur = Math.max(1, totalDur - introDur);
  const cp = C.clamp(ct / cdur, 0, 1);
  const settleP = C.easeInOutCubic(C.clamp(ct / 0.78, 0, 1));
  const creditsAlpha = C.easeOutCubic(C.clamp((ct - 0.18) / 0.55, 0, 1));
  const fadeOut = ct > cdur - 0.8 ? C.clamp((cdur - ct) / 0.8, 0, 1) : 1;
  const alpha = fadeOut;

  const isPortrait = H > W;
  let vx, vy, vw, vh, cx, cy, cw, ch;
  if (!isPortrait){
    const padX = W * 0.055;
    const gap = W * 0.04;
    const leftFrac = C.clamp((opts.leftWidthPct || 58) / 100, 0.44, 0.66);
    vw = (W - padX * 2 - gap) * leftFrac;
    vh = Math.min(H * 0.64, vw * 9 / 16);
    vx = padX;
    vy = (H - vh) / 2;

    cx = vx + vw + gap;
    cw = W - padX - cx;
    cy = H * 0.11;
    ch = H * 0.78;
  } else {
    const padX = W * 0.06;
    vw = W - padX * 2;
    vh = vw * 9 / 16;
    vx = padX;
    vy = H * 0.10;

    cx = padX;
    cw = vw;
    cy = vy + vh + H * 0.05;
    ch = H - cy - H * 0.08;
  }

  // 从全屏 (0,0,W,H) 丝滑收缩落位到左侧影院视窗 (vx,vy,vw,vh)
  const drawVx = C.lerp(0, vx, settleP);
  const drawVy = C.lerp(0, vy, settleP);
  const drawVw = C.lerp(W, vw, settleP);
  const drawVh = C.lerp(H, vh, settleP);
  const drawRad = C.lerp(0, Math.max(6, W * 0.006), settleP);

  g.save();
  g.globalAlpha = alpha;

  // 左侧 16:9 影院视窗
  g.save();
  if (settleP > 0.15){
    g.shadowColor = `rgba(79,124,255,${(0.22 * settleP).toFixed(3)})`;
    g.shadowBlur = 42 * settleP;
  }
  drawShotComposite(g, arr, drawVx, drawVy, drawVw, drawVh, drawRad, shot);
  g.restore();
  if (settleP > 0.2){
    g.strokeStyle = `rgba(255,255,255,${(0.22 * settleP).toFixed(3)})`;
    g.lineWidth = Math.max(1.2, W * 0.0014);
    C.roundRectPath(g, drawVx, drawVy, drawVw, drawVh, drawRad);
    g.stroke();
  }

  // 左上角极简年份标记
  g.save();
  g.globalAlpha = alpha * creditsAlpha;
  g.fillStyle = 'rgba(255,255,255,0.68)';
  g.font = `600 ${Math.round(Math.min(W, H) * 0.022)}px "SF Mono", Consolas, monospace`;
  g.textAlign = 'left';
  const reelTag = shot.curI === 0 ? 'INTRO' : `${C.pad2(shot.curI)}/${C.pad2(Math.max(1, arr.length - 1))}`;
  g.fillText(`${opts.targetYear}  REEL ${reelTag}`, vx, vy - Math.max(10, H * 0.016));
  g.restore();

  // 右侧（或下方）电影鸣谢上滚区域
  const lines = parseCreditsLines(opts.creditsText);
  const fBase = Math.round(Math.min(W, H) * 0.026 * (opts.fontScale || 1));
  const rowStep = fBase * 1.65;
  let totalTextH = 0;
  const layout = lines.map(item => {
    let h = rowStep;
    if (item.kind === 'title') h = fBase * 2.4;
    else if (item.kind === 'section') h = fBase * 1.9;
    else if (item.kind === 'gap') h = fBase * 1.05;
    const y = totalTextH;
    totalTextH += h;
    return { item, y, h };
  });

  // 从区域底部进入，平稳上滚至末尾定格
  const startY = cy + ch * 0.82;
  const endY = cy + ch * 0.28 - totalTextH;
  const scrollBaseY = C.lerp(startY, endY, cp);

  g.save();
  g.beginPath();
  g.rect(cx - 10, cy, cw + 20, ch);
  g.clip();

  const midX = cx + cw / 2;
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  layout.forEach(({ item, y, h }) => {
    const drawY = scrollBaseY + y + h / 2;
    if (drawY < cy - h || drawY > cy + ch + h) return;
    if (item.kind === 'gap') return;

    // 边缘柔和渐隐（并随 creditsAlpha 平滑浮现）
    const topFade = C.clamp((drawY - cy) / (ch * 0.14), 0, 1);
    const botFade = C.clamp((cy + ch - drawY) / (ch * 0.14), 0, 1);
    g.globalAlpha = alpha * creditsAlpha * Math.min(topFade, botFade);

    if (item.kind === 'title'){
      g.fillStyle = '#ffffff';
      g.font = `700 ${Math.round(fBase * 1.55)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      g.fillText(item.text, midX, drawY);
    } else if (item.kind === 'section'){
      g.fillStyle = 'rgba(255,255,255,0.52)';
      g.font = `500 ${Math.round(fBase * 0.88)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      g.fillText(item.text, midX, drawY);
    } else {
      g.fillStyle = 'rgba(255,255,255,0.95)';
      g.font = `500 ${Math.round(fBase * 1.04)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
      g.fillText(item.text, midX, drawY);
    }
  });
  g.restore();
  g.restore();

  return { curI: shot.curI, nextI: shot.prevI };
}

function buildHTML(){
  return `
  <aside class="col left">
    <div class="colhead">
      <span>剧终视频 / 照片 <span class="cnt" data-el="slotCnt">0 段</span></span>
      <div class="headActs">
        <button class="mini accentMini" data-el="btnLoadDemo">演示素材</button>
        <button class="mini danger" data-el="btnClearAll">清空</button>
      </div>
    </div>
    <div class="slots" data-el="slots"></div>
    <div class="leftFoot">
      <div style="display:flex;gap:6px">
        <button class="pickbtn" style="flex:1" data-el="btnAlbum">＋ 导入视频 / 照片</button>
        <button class="mini goldMini" style="padding:0 11px;border-radius:9px" data-el="btnBgmLeft">🎵 传音乐</button>
      </div>
      <div class="dz" data-el="dz">
        <b>拖入视频、照片或背景音乐</b>
        <span>拖入 MP3/WAV 自动设配乐并对齐切镜节拍</span>
      </div>
    </div>
  </aside>

  <section class="col mid">
    <div class="stage empty" data-el="stage">
      <canvas class="stageCv" data-el="cv" width="1920" height="1080"></canvas>
      <div class="stageEmpty" data-el="stageEmpty">
        <b>2026 剧终剪辑 · 电影片尾鸣谢</b>
        导入视频或照片，自动生成「2026 镂空滚动开场 + 左侧快剪视窗 + 右侧电影鸣谢字幕」<br>
        <button class="mini accentMini" data-el="btnStageDemo">🎬 加载演示素材体验</button>
      </div>
      <div class="stageBeat hidden" data-el="stageBeat"><span class="beatLamp" data-el="studioLamp"></span><span data-el="stageBeatTxt">2026 电影片尾</span></div>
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
      <span class="tc" data-el="tc">0.0s / 23.8s</span>
      <button class="accent" data-el="btnExport">一键导出</button>
    </div>
    <div class="statusbar" data-el="status">
      <span data-el="statusText">就绪</span>
      <span data-el="statusRight" style="font-variant-numeric:tabular-nums">1920×1080</span>
    </div>
  </section>

  <aside class="col right">
    <div class="sect">
      <h2>
        <span>开场滚动数字与鸣谢文案</span>
        <button class="mini accentMini" data-el="btnResetCredits">恢复默认</button>
      </h2>
      <div class="field">
        <label>滚动终点年份</label>
        <div class="ctl"><input class="txtInput" data-el="pTargetYear" value="2026" maxlength="8"></div>
      </div>
      <div class="field">
        <label>滚动起始年份</label>
        <div class="ctl"><input class="txtInput" data-el="pStartYear" value="2021" maxlength="8"></div>
      </div>
      <div style="margin-top:8px">
        <div style="display:flex;justify-content:space-between;margin-bottom:4px">
          <label style="font-size:12px;color:#bcc4d1">右侧滚动鸣谢内容（# 开头为大标题）</label>
        </div>
        <textarea class="areaInput" data-el="pCreditsText" rows="10"></textarea>
      </div>
      <div class="tip">空行后的首行自动识别为灰色小标题（如「领衔主演」「场地支持」），支持自由增删城市与好友名字。</div>
    </div>

    <div class="sect">
      <h2><span>节奏与时长设置</span></h2>
      <div class="slider-field">
        <div class="top"><label>开场 2026 镂空穿越时长</label><span class="val" data-el="vIntroDur">3.8s</span></div>
        <input type="range" data-el="pIntroDur" min="1.5" max="5.4" step="0.1" value="3.8">
      </div>
      <div class="slider-field">
        <div class="top"><label>卡点切照片起点（默认对齐 Sometimes）</label><span class="val" data-el="vCutStart">5.50s</span></div>
        <input type="range" data-el="pCutStart" min="2.0" max="12.0" step="0.05" value="5.50">
      </div>
      <div class="field">
        <label>卡点照片转场</label>
        <div class="ctl"><select data-el="pBodyTrans">
          <option value="dissolve" selected>快速丝滑叠化卡点</option>
          <option value="cut">干脆节拍硬切</option>
        </select></div>
      </div>
      <div class="slider-field">
        <div class="top"><label>全片总时长（默认对齐整首原声）</label><span class="val" data-el="vTotalDur">23.8s</span></div>
        <input type="range" data-el="pTotalDur" min="10" max="35" step="0.1" value="23.8">
      </div>
      <div class="slider-field">
        <div class="top"><label>照片卡点间隔（Sometimes 起）</label><span class="val" data-el="vCutInt">0.46s / 镜</span></div>
        <input type="range" data-el="pCutInt" min="0.22" max="1.6" step="0.02" value="0.46">
      </div>
      <div class="slider-field">
        <div class="top"><label>字幕字号缩放</label><span class="val" data-el="vFontScale">100%</span></div>
        <input type="range" data-el="pFontScale" min="0.75" max="1.4" step="0.05" value="1.0">
      </div>
    </div>

    <div class="sect">
      <h2>
        <span>背景音乐与起播对齐</span>
        <button class="mini goldMini" data-el="btnBgm">🎵 上传音乐 / 视频</button>
      </h2>
      <div class="field">
        <label>内置电影感 BGM</label>
        <div class="ctl"><select data-el="pSynthTrack">
          <option value="cinema88" selected>电影片尾 · 88 BPM</option>
          <option value="retro120">复古律动 · 120 BPM</option>
          <option value="chill96">胶片慢摇 · 96 BPM</option>
          <option value="none">关闭内置音乐</option>
        </select></div>
      </div>
      <div class="bgm hidden" data-el="bgmBox">
        <span class="nm" data-el="bgmName">-</span>
        <button data-el="btnAudition" style="color:#9eb6ff">试听</button>
        <button data-el="bgmClear">移除</button>
      </div>
      <div class="waveWrap hidden" data-el="waveWrap" title="左右拖动对齐重拍或副歌"><canvas data-el="waveCv" width="310" height="54"></canvas></div>
      <div class="slider-field hidden" data-el="bgmOffWrap" style="margin-top:7px">
        <div class="top"><label>起播点（对齐副歌/重拍）</label><span class="val" data-el="vBgmOff">0.00s</span></div>
        <input type="range" data-el="pBgmOff" min="0" max="60" step="0.05" value="0">
      </div>
    </div>

    <details class="adv">
      <summary>画幅与导出参数</summary>
      <div class="advbody">
        <div class="field">
          <label>画幅比例</label>
          <div class="ctl"><select data-el="pRatio">
            <option value="16:9" selected>16:9 影院横屏</option>
            <option value="3:2">3:2 胶片横版</option>
            <option value="9:16">9:16 抖音竖屏</option>
            <option value="3:4">3:4 小红书竖版</option>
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
  const box = el('slots'); box.innerHTML = '';
  const total = Math.max(8, segs.length + 1);
  for (let i = 0; i < total; i++){
    const s = segs[i];
    const d = document.createElement('div');
    d.className = 'slot' + (s ? ' filled' : '') + (s && i === curIdx ? ' sel' : '');
    if (s){
      const tag = i === 0 ? '01 开场' : C.pad2(i+1);
      d.innerHTML = `<div class="snum" title="${i===0?'主开场视频（数字滚动到 Sometimes 前始终播放此段）':'点击设为 01 主开场视频'}">${tag}</div>${s.thumb ? `<img src="${s.thumb}" alt="">` : ''}<div class="sdel">×</div><div class="sdur">${s.type==='video'?'视频':'照片'}</div>`;
      if (i > 0){
        d.querySelector('.snum').addEventListener('click', e => {
          e.stopPropagation();
          const picked = segs.splice(i, 1)[0];
          segs.unshift(picked);
          curIdx = 0;
          renderSlots(); updateTop(); drawStatic();
          C.toast(`已将「${picked.name}」设为主开场视频`, 'ok');
        });
      }
    } else {
      d.innerHTML = `<div class="snum">${C.pad2(i+1)}</div><div class="plus">+</div><div class="emptyTip">添加片段</div>`;
    }
    box.appendChild(d);
    d.addEventListener('click', e => {
      if (e.target.classList.contains('sdel')){ e.stopPropagation(); C.disposeMediaItem(segs[i]); segs.splice(i,1); renderSlots(); updateTop(); drawStatic(); return; }
      if (s){
        curIdx = i;
        renderSlots();
        const sw = Math.max(P.introDur, P.cutStart);
        playTime = i === 0 ? P.introDur * 0.45 : Math.min(P.totalDur - 0.5, sw + (i - 1) * P.cutInterval + 0.08);
        drawStatic();
      }
      else fileInput.click();
    });
  }
  el('slotCnt').textContent = `${segs.length} 段`;
}

function updateTop(){
  if (root.classList.contains('active')){
    document.getElementById('topinfo').textContent = segs.length ? `剧终鸣谢 · ${segs.length} 段 · 总 ${C.fmt(P.totalDur)}` : '剧终鸣谢 · 待导入素材';
  }
  el('tc').textContent = `${C.fmt(playTime)} / ${C.fmt(P.totalDur)}`;
  el('statusRight').textContent = `${SIZE.W}×${SIZE.H}`;
  el('btnPlay').disabled = segs.length === 0;
  el('btnExport').disabled = segs.length === 0 || !C.canRecordCanvas(cv);
  el('stageEmpty').classList.toggle('hidden', segs.length > 0);
  el('stage').classList.toggle('empty', segs.length === 0);
  el('stageBeat').classList.toggle('hidden', segs.length === 0);
  el('stageBeatTxt').textContent = `${P.targetYear} 片尾 · ${P.cutStart.toFixed(2)}s 起切`;
  // 时间轴标记：黄色=穿出 2026，青色=Sometimes 卡点开始切换其他照片
  const ticks = el('ticks'); ticks.innerHTML = '';
  const spIntro = document.createElement('span');
  spIntro.style.left = ((P.introDur / P.totalDur) * 100).toFixed(2) + '%';
  spIntro.style.background = '#ffe600';
  ticks.appendChild(spIntro);
  const spCut = document.createElement('span');
  spCut.style.left = ((Math.max(P.introDur, P.cutStart) / P.totalDur) * 100).toFixed(2) + '%';
  spCut.style.background = '#32c47c';
  ticks.appendChild(spCut);
  if (bgmBuffer) C.drawWaveform(el('waveCv'), bgmBuffer, P.bgmOffset, P.totalDur, P.bpm);
}

function drawStatic(){
  applySize();
  if (!segs.length) return;
  const t = playTime > 0 ? playTime : P.introDur + (P.totalDur - P.introDur) * 0.22;
  drawCreditsScene(ctx, segs, SIZE.W, SIZE.H, t, P);
}

function loadDemoAssets(silent){
  segs.forEach(C.disposeMediaItem); segs = [];
  window.DemoAssets.getScenes().forEach(item => {
    segs.push({ id: ++seq, type: 'image', name: item.name, el: item.canvas, thumb: item.thumb, dur: 0, inPoint: 0 });
  });
  curIdx = 0; playTime = P.introDur + 2.4;
  renderSlots(); applySize(); updateTop(); drawStatic();
  if (!silent){ setStatus('已载入 8 段演示素材，点「预览」看 2026 滚动开场与鸣谢片尾', 'ok'); C.toast('已载入剧终剪辑演示素材', 'ok'); }
}

async function addFiles(fileList){
  const files = Array.from(fileList).filter(f => f.type.startsWith('video/') || f.type.startsWith('image/') || /\.(jpe?g|png|webp|mp4|mov|webm)$/i.test(f.name||''));
  if (!files.length) return;
  setStatus('正在导入素材…', 'busy');
  for (const f of files){
    try {
      const m = await C.loadMediaFile(f);
      const item = Object.assign(m, { id: ++seq });
      // 如果第01位当前是静态照片而新导入了视频，自动把视频提前到第01主开场位（确保文字滚动全程播视频）
      if (item.type === 'video' && segs.length && segs[0].type !== 'video'){
        segs.unshift(item);
      } else {
        segs.push(item);
      }
    }
    catch(e){ C.toast('读取失败：' + f.name, 'err'); }
  }
  curIdx = Math.max(0, curIdx);
  renderSlots(); applySize(); updateTop(); drawStatic();
  setStatus(`已导入 ${segs.length} 段素材（01号位为滚动开场主视频）`, 'ok');
}

async function ensureDefaultBgmDecoded(){
  if (bgmBuffer || userClearedDefaultBgm) return;
  try {
    if (!defaultBgmRaw){
      defaultBgmLoading = true;
      const resp = await fetch('assets/audio/credits-default.mp3');
      if (!resp.ok){ defaultBgmLoading = false; return; }
      defaultBgmRaw = await resp.arrayBuffer();
      defaultBgmLoading = false;
    }
    const ac = C.ensureAudioCtx();
    bgmBuffer = await ac.decodeAudioData(defaultBgmRaw.slice(0));
    isDefaultBgm = true;
    P.bgmOffset = 0;
    P.bpm = 130;
    P.cutInterval = 0.46;
    P.cutStart = 5.50;
    if (mounted){
      el('pCutInt').value = P.cutInterval;
      el('vCutInt').textContent = P.cutInterval.toFixed(2) + 's / 镜';
      el('pCutStart').value = P.cutStart.toFixed(2);
      el('vCutStart').textContent = P.cutStart.toFixed(2) + 's';
      bgmName = '默认剧终原声.mp3（5.50s Sometimes 精准起切）';
      el('bgmName').textContent = bgmName;
      el('bgmBox').classList.remove('hidden');
      el('waveWrap').classList.remove('hidden');
      el('bgmOffWrap').classList.remove('hidden');
      el('pBgmOff').max = Math.max(1, bgmBuffer.duration - 1).toFixed(2);
      el('pBgmOff').value = P.bgmOffset.toFixed(2);
      el('vBgmOff').textContent = P.bgmOffset.toFixed(2) + 's';
      updateTop();
    }
  } catch(e){ defaultBgmLoading = false; }
}

async function startPlayback(record){
  if (mode !== 'idle' || !segs.length) return;
  C.stopAllAudio();
  mode = record ? 'recording' : 'playing';
  if (record) root.querySelector('.col.right').classList.add('locked');
  el('btnPlay').textContent = record ? '导出中' : '停止';
  el('btnPlay').disabled = record;
  el('btnExport').disabled = true;

  try {
    await ensureDefaultBgmDecoded();
    lastClipIdx = -1; lastOverlayIdx = -1;
    for (const s of segs){
      if (s.type === 'video'){
        s.el.pause(); s.el.loop = true;
        await C.seekTo(s.el, s.inPoint); await C.waitFrame(s.el);
      }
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
        if (blob.size){ C.showExportVideoModal(blob, mime, `剧终鸣谢_${P.targetYear}`); setStatus('导出成功', 'ok'); }
      };
    }

    drawCreditsScene(ctx, segs, SIZE.W, SIZE.H, 0, P);
    await new Promise(r => requestAnimationFrame(r));
    if (bgmBuffer) C.playBuffer(bgmBuffer, P.bgmOffset, null, true, recDest);
    else if (P.synthTrack !== 'none') C.startSynth(P.synthTrack, P.bpm, recDest);

    if (record){ recorder.start(1000); setStatus('正在导出 2026 剧终鸣谢视频…', 'busy'); }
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
  const info = drawCreditsScene(ctx, segs, SIZE.W, SIZE.H, playTime, P);
  if (info && typeof info === 'object'){
    if (info.curI !== lastClipIdx && info.curI >= 0){
      lastClipIdx = info.curI;
      C.flashLamp(el('studioLamp'));
      const s = segs[info.curI];
      if (s && s.type === 'video'){
        try {
          if (info.curI === 0 && t < 0.2){ s.el.currentTime = s.inPoint; }
          else if (info.curI > 0){ s.el.currentTime = s.inPoint; }
          if (s.el.paused){ const pr = s.el.play(); if (pr && pr.catch) pr.catch(()=>{}); }
        } catch(e){}
      }
    }
    if (info.nextI !== lastOverlayIdx && info.nextI >= 0 && info.nextI !== info.curI){
      lastOverlayIdx = info.nextI;
      const ns = segs[info.nextI];
      if (ns && ns.type === 'video' && ns.el.paused){
        try { const pr = ns.el.play(); if (pr && pr.catch) pr.catch(()=>{}); } catch(e){}
      }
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
  segs.forEach(s => { if (s.type === 'video'){ try { s.el.pause(); } catch(e){} } });
  if (mode === 'recording' && recorder && recorder.state !== 'inactive'){
    try { recorder.stop(); } catch(e){}
    setStatus('正在封装视频…', 'busy');
  } else { cleanup(); setStatus('就绪'); drawStatic(); }
}

function cleanup(){
  mode = 'idle';
  root.querySelector('.col.right').classList.remove('locked');
  el('btnPlay').textContent = '预览';
  el('btnPlay').disabled = segs.length === 0;
  el('btnExport').disabled = segs.length === 0 || !C.canRecordCanvas(cv);
}

function mount(container){
  if (mounted) return;
  mounted = true;
  root = container;
  root.innerHTML = buildHTML();
  cv = el('cv'); ctx = cv.getContext('2d', { alpha: false });
  el('pCreditsText').value = P.creditsText;

  fileInput = document.createElement('input');
  fileInput.type = 'file'; fileInput.accept = 'video/*,image/*'; fileInput.multiple = true;
  fileInput.style.display = 'none'; root.appendChild(fileInput);
  fileInput.addEventListener('change', e => { addFiles(e.target.files); fileInput.value = ''; });

  const bgmInput = document.createElement('input');
  bgmInput.type = 'file'; bgmInput.accept = 'audio/*,video/*';
  bgmInput.style.display = 'none'; root.appendChild(bgmInput);
  async function loadBgmFile(f){
    if (!f) return;
    setStatus('正在解码音乐并识别节奏…', 'busy');
    try {
      bgmBuffer = await C.decodeAudioFile(f);
      isDefaultBgm = false;
      const res = C.analyzeAudioBpmAndOffset(bgmBuffer);
      P.bgmOffset = res.startOffset; P.bpm = res.bpm;
      P.cutInterval = C.clamp(Number((60 / res.bpm).toFixed(2)), 0.25, 1.2);
      el('pCutInt').value = P.cutInterval; el('vCutInt').textContent = P.cutInterval.toFixed(2) + 's / 镜';
      bgmName = f.name; el('bgmName').textContent = f.name;
      el('bgmBox').classList.remove('hidden');
      el('waveWrap').classList.remove('hidden');
      el('bgmOffWrap').classList.remove('hidden');
      el('pBgmOff').max = Math.max(1, bgmBuffer.duration - 1).toFixed(2);
      el('pBgmOff').value = P.bgmOffset.toFixed(2);
      el('vBgmOff').textContent = P.bgmOffset.toFixed(2) + 's';
      updateTop();
      setStatus(`已载入音乐：${res.bpm} BPM，切镜自动对齐 ${P.cutInterval.toFixed(2)}s`, 'ok');
      C.toast(`已自动对齐 ${res.bpm} BPM 节拍`, 'ok');
    } catch(err){ C.toast('音频解析失败', 'err'); }
  }
  bgmInput.addEventListener('change', e => { const f = e.target.files[0]; bgmInput.value = ''; loadBgmFile(f); });

  el('btnAlbum').addEventListener('click', () => fileInput.click());
  el('dz').addEventListener('click', () => fileInput.click());
  el('btnBgm').addEventListener('click', () => bgmInput.click());
  el('btnBgmLeft').addEventListener('click', () => bgmInput.click());
  el('btnLoadDemo').addEventListener('click', () => loadDemoAssets(false));
  el('btnStageDemo').addEventListener('click', () => loadDemoAssets(false));
  el('btnClearAll').addEventListener('click', () => { segs.forEach(C.disposeMediaItem); segs=[]; renderSlots(); updateTop(); });

  el('btnAudition').addEventListener('click', () => {
    if (!bgmBuffer) return;
    if (auditionObj){ C.stopAllAudio(); auditionObj=null; el('btnAudition').textContent='试听'; return; }
    auditionObj = C.playBuffer(bgmBuffer, P.bgmOffset, 4, false);
    el('btnAudition').textContent = '停止';
    auditionObj.src.onended = () => { auditionObj=null; el('btnAudition').textContent='试听'; };
  });
  el('bgmClear').addEventListener('click', () => {
    C.stopAllAudio(); bgmBuffer=null; P.bgmOffset=0; userClearedDefaultBgm = true;
    el('bgmBox').classList.add('hidden'); el('waveWrap').classList.add('hidden'); el('bgmOffWrap').classList.add('hidden');
  });
  el('pBgmOff').addEventListener('input', e => {
    P.bgmOffset = parseFloat(e.target.value); el('vBgmOff').textContent = P.bgmOffset.toFixed(2) + 's'; updateTop();
  });
  const waveWrap = el('waveWrap'); let wDrag = false, wStartX = 0, wStartOff = 0;
  waveWrap.addEventListener('mousedown', e => { if (!bgmBuffer) return; wDrag=true; wStartX=e.clientX; wStartOff=P.bgmOffset; });
  window.addEventListener('mousemove', e => {
    if (!wDrag || !bgmBuffer) return;
    P.bgmOffset = C.clamp(wStartOff - (e.clientX - wStartX) * 0.03, 0, Math.max(0, bgmBuffer.duration - 1));
    el('pBgmOff').value = P.bgmOffset.toFixed(2); el('vBgmOff').textContent = P.bgmOffset.toFixed(2) + 's'; updateTop();
  });
  window.addEventListener('mouseup', () => { wDrag=false; });

  el('pTargetYear').addEventListener('input', e => { P.targetYear = e.target.value || '2026'; updateTop(); drawStatic(); });
  el('pStartYear').addEventListener('input', e => { P.startYear = e.target.value || '2021'; drawStatic(); });
  el('pCreditsText').addEventListener('input', e => { P.creditsText = e.target.value; drawStatic(); });
  el('btnResetCredits').addEventListener('click', () => {
    P.targetYear = '2026'; P.startYear = '2021'; P.creditsText = DEFAULT_CREDITS;
    el('pTargetYear').value = P.targetYear; el('pStartYear').value = P.startYear; el('pCreditsText').value = P.creditsText;
    drawStatic(); C.toast('已恢复默认 2026 鸣谢模板', 'ok');
  });

  el('pIntroDur').addEventListener('input', e => { P.introDur = parseFloat(e.target.value); el('vIntroDur').textContent = P.introDur.toFixed(1)+'s'; updateTop(); drawStatic(); });
  el('pCutStart').addEventListener('input', e => { P.cutStart = parseFloat(e.target.value); el('vCutStart').textContent = P.cutStart.toFixed(2)+'s'; updateTop(); drawStatic(); });
  el('pBodyTrans').addEventListener('change', e => { P.bodyTransition = e.target.value; drawStatic(); });
  el('pTotalDur').addEventListener('input', e => { P.totalDur = parseFloat(e.target.value); el('vTotalDur').textContent = P.totalDur.toFixed(1)+'s'; updateTop(); drawStatic(); });
  el('pCutInt').addEventListener('input', e => { P.cutInterval = parseFloat(e.target.value); el('vCutInt').textContent = P.cutInterval.toFixed(2)+'s / 镜'; updateTop(); drawStatic(); });
  el('pFontScale').addEventListener('input', e => { P.fontScale = parseFloat(e.target.value); el('vFontScale').textContent = Math.round(P.fontScale*100)+'%'; drawStatic(); });
  el('pSynthTrack').addEventListener('change', e => { P.synthTrack = e.target.value; });
  el('pRatio').addEventListener('change', e => { P.ratio = e.target.value; applySize(); updateTop(); drawStatic(); });
  el('pBase').addEventListener('change', e => { P.base = parseInt(e.target.value,10); applySize(); updateTop(); drawStatic(); });

  const wrap = el('timelineWrap'); let scrubbing = false;
  function seekEv(e){
    if (!segs.length || mode === 'recording') return;
    if (mode === 'playing') stop();
    const r = wrap.getBoundingClientRect();
    const pct = C.clamp(((e.touches ? e.touches[0].clientX : e.clientX) - r.left) / r.width, 0, 1);
    playTime = pct * P.totalDur;
    el('bar').style.width = (pct*100).toFixed(2)+'%'; el('barThumb').style.left = (pct*100).toFixed(2)+'%';
    el('tc').textContent = `${C.fmt(playTime)} / ${C.fmt(P.totalDur)}`;
    drawCreditsScene(ctx, segs, SIZE.W, SIZE.H, playTime, P);
  }
  wrap.addEventListener('mousedown', e => { scrubbing=true; seekEv(e); });
  window.addEventListener('mousemove', e => { if (scrubbing) seekEv(e); });
  window.addEventListener('mouseup', () => { scrubbing=false; });

  el('btnPlay').addEventListener('click', () => { if (mode === 'playing') stop(); else if (mode === 'idle') startPlayback(false); });
  el('btnExport').addEventListener('click', () => { if (mode === 'idle') startPlayback(true); });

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
      if (mediaFiles.length) addFiles(mediaFiles);
    }
  });

  applySize(); renderSlots(); updateTop();
  // 后台预拉取默认上传的剧终原声（真正播放/点击时再解码，避免浏览器自动播放拦截）
  fetch('assets/audio/credits-default.mp3').then(r => r.ok ? r.arrayBuffer() : null).then(ab => {
    if (ab && !defaultBgmRaw){
      defaultBgmRaw = ab;
      if (!bgmBuffer && !userClearedDefaultBgm){
        el('bgmName').textContent = '默认剧终原声.mp3（点预览自动载入卡点）';
        el('bgmBox').classList.remove('hidden');
      }
    }
  }).catch(() => {});
}

function renderHomePreview(g, W, H, t){
  const scenes = window.DemoAssets.getScenes().map(d => ({ el: d.canvas }));
  const cycle = 13.0;
  drawCreditsScene(g, scenes, W, H, t % cycle, {
    targetYear: '2026', startYear: '2021', creditsText: DEFAULT_CREDITS,
    introDur: 3.4, cutStart: 4.8, totalDur: cycle, cutInterval: 0.46,
    bodyTransition: 'dissolve', leftWidthPct: 58, fontScale: 1.08
  });
}

window.TplCredits = {
  mount,
  activate(){ applySize(); updateTop(); drawStatic(); },
  deactivate(){ stop(); },
  togglePlay(){ if (mode === 'playing') stop(); else if (mode === 'idle') startPlayback(false); },
  loadDemo(){ loadDemoAssets(false); },
  renderHomePreview
};
})();
