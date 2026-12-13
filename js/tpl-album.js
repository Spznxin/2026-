(function(){
'use strict';

const C = window.StudioCore;

const SYNTH_KEYS = ['retro120', 'dreamy105', 'vlog128', 'chill96', 'cinema88'];

const P = {
  yearText: '2026',
  titlePrefix: 'My',
  format: 'tapes',    // 'tapes' | 'cds' | 'vinyl' | 'covers'
  showNumbers: true,
  nightMode: true,
  ratio: '9:16',
  base: 1080,
  bitrate: 14,
  shelfIntroDur: 2.2,
  perAlbumDur: 4.5
};

let albums = [];
let selectedIdx = 0;
let openAlbumIdx = -1; // -1 = 专辑排版架总览；0..N-1 = 已点开某张专辑播放视频
let openAnimStart = 0;

let root, cv, ctx;
let SIZE = { W: 1080, H: 1920 };
let hitBoxes = []; // 画布上每张专辑的可点击区域 { idx, x, y, w, h }
let mode = 'idle'; // 'idle' | 'album_open' | 'playing_all' | 'recording'
let rafId = null, startTs = 0, playTime = 0, activeChapter = -1;
let recorder = null, chunks = [], recMime = '';
let mounted = false;

function el(name){ return root.querySelector(`[data-el="${name}"]`); }
function setStatus(msg, kind){ el('statusText').textContent = msg; el('status').className = 'statusbar' + (kind ? ' ' + kind : ''); }
function totalDur(){ return P.shelfIntroDur + albums.length * P.perAlbumDur; }
function applySize(){
  SIZE = C.calcSize(P.ratio, P.base);
  if (cv.width !== SIZE.W || cv.height !== SIZE.H){ cv.width = SIZE.W; cv.height = SIZE.H; }
}

function initDefaultAlbums(){
  const scenes = window.DemoAssets.getScenes();
  albums = [];
  for (let i = 0; i < 5; i++){
    const sc = scenes[i];
    albums.push({
      id: i + 1,
      title: sc.album,
      artist: sc.artist,
      location: sc.location,
      sub: sc.sub,
      spineColor: sc.spineColor,
      spineText: sc.spineText,
      coverEl: sc.canvas,
      coverThumb: sc.thumb,
      video: { type: 'image', name: sc.name, el: sc.canvas, thumb: sc.thumb, dur: 0, inPoint: 0, isDemo: true },
      audioBuffer: null,
      audioName: '',
      audioOffset: 0,
      synthFallback: SYNTH_KEYS[i % SYNTH_KEYS.length]
    });
  }
}

/* 绘制 CD 塑料壳/磁带盒高光质感 */
function drawPlasticGlare(g, x, y, w, h, r){
  g.save();
  C.roundRectPath(g, x, y, w, h, r);
  g.clip();
  const grd = g.createLinearGradient(x, y, x + w, y);
  grd.addColorStop(0, 'rgba(255,255,255,0.26)');
  grd.addColorStop(0.14, 'rgba(255,255,255,0.06)');
  grd.addColorStop(0.5, 'rgba(255,255,255,0.0)');
  grd.addColorStop(0.86, 'rgba(255,255,255,0.12)');
  grd.addColorStop(1, 'rgba(0,0,0,0.28)');
  g.fillStyle = grd;
  g.fillRect(x, y, w, h);
  // 上下透明盒盖边条（致敬参考图 3 磁带盒细节）
  g.fillStyle = 'rgba(255,255,255,0.22)';
  g.fillRect(x, y, w, Math.max(4, h * 0.022));
  g.fillRect(x, y + h - Math.max(4, h * 0.022), w, Math.max(4, h * 0.022));
  g.restore();

  g.save();
  C.roundRectPath(g, x, y, w, h, r);
  g.strokeStyle = 'rgba(255,255,255,0.28)';
  g.lineWidth = Math.max(1.2, w * 0.015);
  g.stroke();
  g.restore();
}

/* 绘制顶部 "My [2026] in 5 albums" 标志性标题（致敬抖音参考视频 3 & 参考图 3） */
function drawHeader(g, W, H, opts, count){
  const dark = opts.nightMode;
  const x0 = W * 0.075;
  const y0 = H * 0.068;
  const fs = Math.round(Math.min(W * 0.088, H * 0.056));

  g.save();
  g.font = `800 ${fs}px -apple-system, BlinkMacSystemFont, "Helvetica Neue", "PingFang SC", sans-serif`;
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillStyle = dark ? '#FFFFFF' : '#14161A';
  const prefix = opts.titlePrefix || 'My';
  g.fillText(prefix, x0, y0);
  const pw = g.measureText(prefix + ' ').width;

  // 亮黄 2026 圆角胶囊（与参考图 3 & 抖音 ref 3 高度一致）
  const yr = opts.yearText || '2026';
  const yw = g.measureText(yr).width;
  const pillPadX = fs * 0.24, pillH = fs * 1.12;
  g.fillStyle = '#FFE600';
  C.roundRectPath(g, x0 + pw - pillPadX * 0.3, y0 - pillH / 2, yw + pillPadX * 1.5, pillH, fs * 0.18);
  g.fill();

  g.fillStyle = '#111214';
  g.fillText(yr, x0 + pw + pillPadX * 0.45, y0 + fs * 0.03);

  // 第二行：in 5 albums
  g.fillStyle = dark ? '#FFFFFF' : '#14161A';
  g.fillText(`in ${count} albums`, x0, y0 + fs * 1.18);
  g.restore();
}

/* 绘制背景 */
function drawBackdrop(g, W, H, dark, accentHex){
  if (!dark){
    g.fillStyle = '#F7F6F2';
    g.fillRect(0, 0, W, H);
    return;
  }
  const grad = g.createRadialGradient(W * 0.5, H * 0.42, W * 0.05, W * 0.5, H * 0.5, Math.max(W, H) * 0.78);
  grad.addColorStop(0, accentHex || '#272c3a');
  grad.addColorStop(0.55, '#12151d');
  grad.addColorStop(1, '#07080c');
  g.fillStyle = grad;
  g.fillRect(0, 0, W, H);
}

/* 绘制 5 张专辑排版架（支持 Tapes / CDs / Vinyl / Covers 四种参考图 3 风格） */
function drawAlbumShelf(g, list, W, H, opts, activeIdx, introP, recordHitBoxes){
  if (recordHitBoxes) hitBoxes = [];
  const dark = opts.nightMode;
  const n = list.length;
  if (!n) return;

  const topArea = H * 0.23;
  const availH = H * 0.64;
  const padX = W * 0.075;
  const availW = W - padX * 2;
  const ease = C.easeOutCubic(introP);

  if (opts.format === 'tapes' || opts.format === 'cds'){
    const isTape = opts.format === 'tapes';
    const gap = Math.max(8, availW * (isTape ? 0.025 : 0.02));
    const itemW = Math.min(availW * 0.20, (availW - gap * (n - 1)) / n);
    const itemH = Math.min(availH * 0.86, itemW * (isTape ? 4.35 : 5.1));
    const totalW = itemW * n + gap * (n - 1);
    const startX = (W - totalW) / 2;
    const baseY = topArea + (availH - itemH) / 2;

    list.forEach((alb, i) => {
      const slide = (1 - ease) * (W * 0.35 + i * 36);
      const isAct = i === activeIdx;
      const lift = isAct ? -itemH * 0.04 : 0;
      const x = startX + i * (itemW + gap) + slide;
      const y = baseY + lift;
      const r = isTape ? Math.max(6, itemW * 0.11) : Math.max(3, itemW * 0.06);

      if (recordHitBoxes) hitBoxes.push({ idx: i, x, y, w: itemW + itemW * 0.2, h: itemH + 46 });

      // 3D 立体右侧盒身厚度与斜面（让每张磁带/CD 具有真实 3D 实体感）
      const depthW = Math.max(8, itemW * 0.22);
      const depthSkew = Math.max(6, itemW * 0.14);
      g.save();
      g.beginPath();
      g.moveTo(x + itemW - 2, y + 2);
      g.lineTo(x + itemW + depthW, y + depthSkew);
      g.lineTo(x + itemW + depthW, y + itemH - depthSkew);
      g.lineTo(x + itemW - 2, y + itemH - 2);
      g.closePath();
      const sideGrad = g.createLinearGradient(x + itemW, y, x + itemW + depthW, y);
      sideGrad.addColorStop(0, dark ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.18)');
      sideGrad.addColorStop(0.45, alb.spineColor || '#1e222c');
      sideGrad.addColorStop(1, 'rgba(0,0,0,0.68)');
      g.fillStyle = sideGrad;
      g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.20)';
      g.lineWidth = 1;
      g.stroke();
      g.restore();

      // 投影
      g.save();
      g.shadowColor = dark ? 'rgba(0,0,0,0.68)' : 'rgba(0,0,0,0.22)';
      g.shadowBlur = isAct ? 32 : 18;
      g.shadowOffsetX = isAct ? -6 : -3;
      g.shadowOffsetY = isAct ? 18 : 10;
      g.fillStyle = alb.spineColor || '#1e222c';
      C.roundRectPath(g, x, y, itemW, itemH, r);
      g.fill();
      g.restore();

      // 磁带/CD 侧脊封面缩略图（上或下，致敬参考图 3 交错构图）
      g.save();
      C.roundRectPath(g, x, y, itemW, itemH, r);
      g.clip();
      const artH = itemW * 1.18;
      const artOnTop = i % 2 === 0;
      const artY = artOnTop ? y + itemH * 0.025 : y + itemH - artH - itemH * 0.025;
      if (alb.coverEl){
        C.drawCoverIn(g, alb.coverEl, x, artY, itemW, artH, 1.02);
      }

      // 竖排艺人 + 专辑名（参考图 3 标志性粗体竖排排版）
      const textAreaY = artOnTop ? (artY + artH + itemH * 0.04) : (y + itemH * 0.05);
      const textAreaH = itemH - artH - itemH * 0.11;
      g.save();
      g.translate(x + itemW * 0.5, textAreaY + textAreaH * 0.5);
      g.rotate(Math.PI / 2);
      g.fillStyle = alb.spineText || '#ffffff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      const artistFs = Math.min(itemW * 0.44, textAreaH * 0.15);
      g.font = `800 ${Math.round(artistFs)}px "Helvetica Neue", "PingFang SC", sans-serif`;
      g.fillText(alb.artist || 'Artist', 0, -itemW * 0.12);
      g.globalAlpha = 0.72;
      g.font = `500 ${Math.round(artistFs * 0.66)}px "Helvetica Neue", "PingFang SC", sans-serif`;
      g.fillText(alb.title || 'Album', 0, itemW * 0.22);
      g.restore();
      g.restore();

      drawPlasticGlare(g, x, y, itemW, itemH, r);

      // 3D 展台底部镜面倒影
      g.save();
      const reflH = Math.min(34, H * 0.03);
      const reflGrad = g.createLinearGradient(0, y + itemH + 3, 0, y + itemH + 3 + reflH);
      reflGrad.addColorStop(0, dark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.08)');
      reflGrad.addColorStop(1, 'transparent');
      g.fillStyle = reflGrad;
      C.roundRectPath(g, x + 2, y + itemH + 3, itemW + depthW * 0.5, reflH, 4);
      g.fill();
      g.restore();

      // 底部序号胶囊（Numbers 开关）
      if (opts.showNumbers){
        const ny = y + itemH + Math.max(22, H * 0.026);
        if (isAct){
          g.fillStyle = '#FFE600';
          C.roundRectPath(g, x + itemW/2 - 16, ny - 13, 32, 26, 7);
          g.fill();
          g.fillStyle = '#111';
        } else {
          g.fillStyle = dark ? 'rgba(255,255,255,0.52)' : 'rgba(0,0,0,0.45)';
        }
        g.font = `700 ${Math.round(Math.min(W, H) * 0.022)}px "SF Mono", sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(String(i + 1), x + itemW / 2, ny);
      }
    });
  } else if (opts.format === 'vinyl'){
    // 黑胶唱片网格布局
    const cols = W > H ? Math.min(n, 5) : 2;
    const rows = Math.ceil(n / cols);
    const cellW = availW / cols;
    const cellH = availH / rows;
    const size = Math.min(cellW * 0.62, cellH * 0.68);
    list.forEach((alb, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      const cx = padX + col * cellW + cellW * 0.42;
      const cy = topArea + row * cellH + cellH * 0.46;
      const x = cx - size / 2, y = cy - size / 2;
      if (recordHitBoxes) hitBoxes.push({ idx: i, x, y, w: size * 1.4, h: size + 36 });

      // 探出的黑胶唱片
      const discX = cx + size * 0.36 * ease;
      g.save();
      g.fillStyle = '#121316';
      g.beginPath(); g.arc(discX, cy, size * 0.46, 0, Math.PI * 2); g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.12)'; g.lineWidth = 1.2;
      for (let rr = 0.24; rr <= 0.42; rr += 0.06){
        g.beginPath(); g.arc(discX, cy, size * rr, 0, Math.PI * 2); g.stroke();
      }
      g.fillStyle = alb.spineColor || '#ffe600';
      g.beginPath(); g.arc(discX, cy, size * 0.16, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#111';
      g.beginPath(); g.arc(discX, cy, size * 0.03, 0, Math.PI * 2); g.fill();
      g.restore();

      // 方形封套
      g.save();
      g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = 18;
      if (alb.coverEl) C.drawCoverRounded(g, alb.coverEl, x, y, size, size, 8, 1);
      g.restore();

      if (opts.showNumbers){
        g.fillStyle = i === activeIdx ? '#FFE600' : 'rgba(15,17,22,0.85)';
        C.roundRectPath(g, x + 6, y + 6, 24, 24, 5); g.fill();
        g.fillStyle = i === activeIdx ? '#111' : '#fff';
        g.font = '700 13px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(String(i + 1), x + 18, y + 18);
      }
      g.fillStyle = dark ? '#fff' : '#14161a';
      g.font = `700 ${Math.round(Math.min(W,H)*0.02)}px "PingFang SC", sans-serif`;
      g.textAlign = 'left'; g.fillText(alb.title, x, y + size + 18);
    });
  } else {
    // Covers 封面墙
    const cols = W > H ? Math.min(n, 5) : 2;
    const rows = Math.ceil(n / cols);
    const gap = 18;
    const size = Math.min((availW - gap * (cols - 1)) / cols, (availH - gap * (rows - 1)) / rows * 0.78);
    const totalGridW = cols * size + (cols - 1) * gap;
    const sx = (W - totalGridW) / 2;
    list.forEach((alb, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      const x = sx + col * (size + gap);
      const y = topArea + row * (size + 52) + (1 - ease) * 30;
      if (recordHitBoxes) hitBoxes.push({ idx: i, x, y, w: size, h: size + 36 });
      g.save();
      g.shadowColor = dark ? 'rgba(0,0,0,0.52)' : 'rgba(0,0,0,0.16)'; g.shadowBlur = 20;
      if (alb.coverEl) C.drawCoverRounded(g, alb.coverEl, x, y, size, size, 12, 1);
      g.restore();
      if (opts.showNumbers){
        g.fillStyle = i === activeIdx ? '#FFE600' : 'rgba(0,0,0,0.72)';
        C.roundRectPath(g, x + 8, y + 8, 26, 26, 6); g.fill();
        g.fillStyle = i === activeIdx ? '#111' : '#fff';
        g.font = '700 13px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(String(i + 1), x + 21, y + 21);
      }
      g.fillStyle = dark ? '#fff' : '#14161a';
      g.font = `700 ${Math.round(Math.min(W,H)*0.022)}px "PingFang SC", sans-serif`;
      g.textAlign = 'left'; g.fillText(alb.title, x, y + size + 20);
      g.fillStyle = dark ? 'rgba(255,255,255,0.58)' : 'rgba(0,0,0,0.52)';
      g.font = `500 ${Math.round(Math.min(W,H)*0.017)}px "PingFang SC", sans-serif`;
      g.fillText(alb.artist, x, y + size + 39);
    });
  }

  // 底部引导文字
  g.save();
  g.fillStyle = dark ? 'rgba(255,255,255,0.44)' : 'rgba(0,0,0,0.42)';
  g.font = `500 ${Math.round(Math.min(W, H) * 0.02)}px "PingFang SC", sans-serif`;
  g.textAlign = 'center';
  g.fillText('点击任意专辑打开播放对应视频 · 2026 年度原声记忆', W / 2, H * 0.935);
  g.restore();
}

/* 绘制打开某张专辑的动画：0~0.35 弹出封面 + 彩虹光盘滑出 -> 0.35~1.0 圆角视频视窗 + 黄色地标角标（致敬抖音 ref 3） */
function drawOpenedAlbum(g, alb, idx, W, H, localP, opts){
  const dark = opts.nightMode;
  const squareSize = Math.min(W * 0.72, H * 0.44);
  const cx = W * 0.5;
  const cy = H * 0.50;
  const sx = cx - squareSize / 2;
  const sy = cy - squareSize / 2;

  const popP = C.easeOutBack(C.clamp(localP / 0.22, 0, 1));
  const discSlide = C.easeOutCubic(C.clamp((localP - 0.08) / 0.22, 0, 1));
  const videoReveal = C.easeInOutCubic(C.clamp((localP - 0.30) / 0.16, 0, 1));

  // 右侧滑出的旋转银色彩虹 CD 光盘（视频展开前可见）
  if (videoReveal < 0.98){
    const discAlpha = 1 - videoReveal;
    const discR = squareSize * 0.45;
    const discCx = cx + squareSize * 0.34 * discSlide;
    g.save();
    g.globalAlpha = discAlpha;
    g.translate(discCx, cy);
    g.rotate(localP * Math.PI * 3.5);
    const cdGrad = g.createConicGradient ? g.createConicGradient(0, 0, 0) : g.createLinearGradient(-discR, -discR, discR, discR);
    cdGrad.addColorStop(0, '#dfe4ec');
    cdGrad.addColorStop(0.22, '#9fd5ff');
    cdGrad.addColorStop(0.45, '#f6d6ff');
    cdGrad.addColorStop(0.68, '#d4ffe3');
    cdGrad.addColorStop(0.85, '#b6c0cf');
    cdGrad.addColorStop(1, '#dfe4ec');
    g.fillStyle = cdGrad;
    g.beginPath(); g.arc(0, 0, discR, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.5)'; g.lineWidth = 2; g.stroke();
    // 中心封面贴纸
    g.save();
    g.beginPath(); g.arc(0, 0, discR * 0.36, 0, Math.PI * 2); g.clip();
    if (alb.coverEl) C.drawCoverIn(g, alb.coverEl, -discR*0.36, -discR*0.36, discR*0.72, discR*0.72, 1);
    g.restore();
    // 中心透明孔
    g.fillStyle = dark ? '#11141c' : '#F7F6F2';
    g.beginPath(); g.arc(0, 0, discR * 0.11, 0, Math.PI * 2); g.fill();
    g.restore();
  }

  // 中央方形封面 -> 丝滑过渡为视频片段
  g.save();
  g.translate(cx, cy);
  const sc = 0.85 + popP * 0.15;
  g.scale(sc, sc);
  g.translate(-cx, -cy);

  const frameW = C.lerp(squareSize, Math.min(W * 0.82, squareSize * 1.12), videoReveal);
  const frameH = C.lerp(squareSize, Math.min(H * 0.48, squareSize * 1.12), videoReveal);
  const fx = cx - frameW / 2, fy = cy - frameH / 2;
  const rad = Math.min(W, H) * 0.026;

  g.save();
  g.shadowColor = 'rgba(0,0,0,0.58)'; g.shadowBlur = 36; g.shadowOffsetY = 14;
  if (alb.coverEl) C.drawCoverRounded(g, alb.coverEl, fx, fy, frameW, frameH, rad, 1);
  g.restore();

  if (videoReveal > 0.01 && alb.video && alb.video.el){
    g.save();
    g.globalAlpha = videoReveal;
    C.drawCoverRounded(g, alb.video.el, fx, fy, frameW, frameH, rad, 1.03);
    g.restore();
  }

  // 左上角亮黄序号徽标
  g.fillStyle = '#FFE600';
  const badgeSz = Math.round(Math.min(W, H) * 0.048);
  C.roundRectPath(g, fx + 14, fy + 14, badgeSz, badgeSz, 8);
  g.fill();
  g.fillStyle = '#111';
  g.font = `800 ${Math.round(badgeSz * 0.56)}px "Helvetica Neue", sans-serif`;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(idx + 1), fx + 14 + badgeSz / 2, fy + 14 + badgeSz / 2 + 1);
  g.restore();

  // 下方标题切换：前期显示 专辑名/歌手 -> 视频展开后显示 📍 黄色地标 + 地点名称 + 英文副标
  const infoY = cy + Math.max(squareSize, H * 0.46) * 0.54 + Math.min(W, H) * 0.04;
  const infoX = cx - Math.min(W * 0.82, squareSize * 1.12) / 2;

  if (videoReveal < 0.5){
    g.save();
    g.globalAlpha = 1 - videoReveal * 2;
    g.fillStyle = dark ? '#FFFFFF' : '#14161A';
    g.font = `800 ${Math.round(Math.min(W, H) * 0.044)}px "PingFang SC", sans-serif`;
    g.textAlign = 'left';
    g.fillText(alb.title, infoX, infoY);
    g.fillStyle = dark ? 'rgba(255,255,255,0.64)' : 'rgba(0,0,0,0.55)';
    g.font = `500 ${Math.round(Math.min(W, H) * 0.028)}px "PingFang SC", sans-serif`;
    g.fillText(`♪ ${alb.artist}`, infoX, infoY + Math.min(W, H) * 0.052);
    g.restore();
  } else {
    g.save();
    g.globalAlpha = (videoReveal - 0.5) * 2;
    // 黄色地图定位图标
    const pinR = Math.min(W, H) * 0.015;
    g.fillStyle = '#FFE600';
    g.beginPath(); g.arc(infoX + pinR, infoY + pinR * 0.6, pinR, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.moveTo(infoX + pinR*0.2, infoY + pinR*1.1); g.lineTo(infoX + pinR, infoY + pinR*2.5); g.lineTo(infoX + pinR*1.8, infoY + pinR*1.1); g.closePath(); g.fill();
    g.fillStyle = '#111';
    g.beginPath(); g.arc(infoX + pinR, infoY + pinR * 0.6, pinR * 0.36, 0, Math.PI * 2); g.fill();

    g.fillStyle = dark ? '#FFFFFF' : '#14161A';
    g.font = `800 ${Math.round(Math.min(W, H) * 0.044)}px "PingFang SC", sans-serif`;
    g.textAlign = 'left';
    g.fillText(alb.location || alb.title, infoX + pinR * 2.8, infoY + pinR * 1.3);

    g.fillStyle = '#FFE600';
    g.font = `700 ${Math.round(Math.min(W, H) * 0.02)}px "SF Mono", "Helvetica Neue", sans-serif`;
    g.fillText((alb.sub || `${alb.artist} · ${alb.title}`).toUpperCase(), infoX + pinR * 2.8, infoY + Math.min(W, H) * 0.062);

    // 底部正在播放音乐条
    g.fillStyle = dark ? 'rgba(255,255,255,0.52)' : 'rgba(0,0,0,0.48)';
    g.font = `500 ${Math.round(Math.min(W, H) * 0.019)}px "PingFang SC", sans-serif`;
    g.fillText(`♫ ${alb.title} — ${alb.artist}`, infoX, H * 0.935);
    g.restore();
  }
}

/* 全片时间线绘制：书架入场 -> 逐一打开 5 张专辑并回到书架轮转 */
function drawFullTimeline(g, list, W, H, t, opts){
  const intro = opts.shelfIntroDur;
  const per = opts.perAlbumDur;
  if (t < intro){
    drawBackdrop(g, W, H, opts.nightMode, list[0] ? list[0].spineColor : '#252a38');
    drawHeader(g, W, H, opts, list.length);
    drawAlbumShelf(g, list, W, H, opts, 0, C.clamp(t / (intro * 0.65), 0, 1), false);
    return -1;
  }
  const at = t - intro;
  const idx = Math.min(list.length - 1, Math.floor(at / per));
  const localP = C.clamp((at - idx * per) / per, 0, 1);
  const alb = list[idx];

  drawBackdrop(g, W, H, opts.nightMode, alb.spineColor);
  drawHeader(g, W, H, opts, list.length);

  if (localP < 0.14){
    // 章节间短暂回到专辑书架并高亮当前专辑
    drawAlbumShelf(g, list, W, H, opts, idx, 1, false);
  } else {
    drawOpenedAlbum(g, alb, idx, W, H, (localP - 0.14) / 0.86, opts);
  }
  return idx;
}

/* 从封面图自动提取侧脊主题色与高对比文字色 */
function extractSpinePalette(imgEl){
  try {
    const c = document.createElement('canvas'); c.width = 24; c.height = 24;
    const g = c.getContext('2d');
    g.drawImage(imgEl, 0, 0, 24, 24);
    const d = g.getImageData(0, 0, 24, 24).data;
    let r = 0, gr = 0, b = 0, cnt = 0;
    for (let i = 0; i < d.length; i += 4){
      r += d[i]; gr += d[i+1]; b += d[i+2]; cnt++;
    }
    r = Math.round(r / cnt); gr = Math.round(gr / cnt); b = Math.round(b / cnt);
    const hex = '#' + [r, gr, b].map(v => v.toString(16).padStart(2, '0')).join('');
    const lum = 0.299 * r + 0.587 * gr + 0.114 * b;
    return { spineColor: hex, spineText: lum > 158 ? '#15171C' : '#F6F8FC' };
  } catch(e){
    return { spineColor: '#1e2432', spineText: '#ffffff' };
  }
}

/* 解析上传音频文件名中的 歌手 / 歌名 */
function parseSongFilename(fname){
  let base = String(fname || '').replace(/\.[^.]+$/, '');
  base = base.replace(/^\d{1,3}[\s._-]+/, '').replace(/[\[\(（【].*?[\]\)）】]/g, '').trim();
  const parts = base.split(/\s*[-—–_]\s*/).filter(Boolean);
  if (parts.length >= 2){
    return { query: `${parts[0]} ${parts[1]}`, guessTitle: parts[1], guessArtist: parts[0] };
  }
  return { query: base, guessTitle: base || '未知歌曲', guessArtist: '' };
}

function jsonpRequest(url, timeoutMs = 6000){
  return new Promise((resolve, reject) => {
    const cb = '__musicCb_' + Math.random().toString(36).slice(2, 10);
    const s = document.createElement('script');
    let done = false;
    const cleanup = () => {
      if (s.parentNode) s.parentNode.removeChild(s);
      try { delete window[cb]; } catch(e){ window[cb] = undefined; }
    };
    const timer = setTimeout(() => {
      if (done) return;
      done = true; cleanup(); reject(new Error('jsonp timeout'));
    }, timeoutMs);
    window[cb] = data => {
      if (done) return;
      done = true; clearTimeout(timer); cleanup(); resolve(data);
    };
    s.onerror = () => {
      if (done) return;
      done = true; clearTimeout(timer); cleanup(); reject(new Error('jsonp error'));
    };
    s.src = url + (url.includes('?') ? '&' : '?') + 'callback=' + cb;
    document.head.appendChild(s);
  });
}

/* 联网搜索歌曲与官方专辑封面：优先本地/边缘代理，纯静态托管（如艾可秀）自动走 JSONP 零跨域检索 */
async function searchOnlineSongs(query){
  const q = (query || '').trim();
  if (!q) return [];
  if (window.location.protocol.startsWith('http')){
    try {
      const resp = await fetch(`/api/music-search?q=${encodeURIComponent(q)}`);
      if (resp.ok){
        const ct = resp.headers.get('content-type') || '';
        if (ct.includes('json')){
          const data = await resp.json();
          if (data && Array.isArray(data.results) && data.results.length) return data.results;
        }
      }
    } catch(e){}
  }

  // 1. iTunes JSONP（纯静态页直接可用，不受 CORS 限制）
  try {
    const json = await jsonpRequest(`https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=8&country=CN`);
    const list = (json && json.results || []).map(r => ({
      title: r.trackName || r.collectionName || q,
      artist: r.artistName || 'Unknown',
      album: r.collectionName || '',
      coverUrl: (r.artworkUrl100 || '').replace(/\/\d+x\d+bb\./, '/600x600bb.'),
      coverThumb: r.artworkUrl100 || ''
    })).filter(x => x.coverUrl);
    if (list.length) return list;
  } catch(e){}

  // 2. Deezer JSONP 备用（国内多数网络也可直连）
  try {
    const dz = await jsonpRequest(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=8&output=jsonp`);
    const list = (dz && dz.data || []).map(r => ({
      title: r.title || q,
      artist: (r.artist && r.artist.name) || 'Unknown',
      album: (r.album && r.album.title) || '',
      coverUrl: (r.album && (r.album.cover_big || r.album.cover_medium)) || '',
      coverThumb: (r.album && (r.album.cover_medium || r.album.cover_small)) || ''
    })).filter(x => x.coverUrl);
    if (list.length) return list;
  } catch(e){}

  return [];
}

/* 通过防跨域代理加载封面图到离屏 Canvas，若无后端代理则自动回退直连 */
function loadImageEl(url, useCors){
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (useCors) img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('load failed'));
    img.src = url;
  });
}

async function loadCoverToCanvas(coverUrl){
  const isHttp = window.location.protocol.startsWith('http');
  const attempts = isHttp
    ? [
        { url: `/api/img?url=${encodeURIComponent(coverUrl)}`, cors: true, clean: true },
        { url: coverUrl, cors: true, clean: true },
        { url: `https://corsproxy.io/?${encodeURIComponent(coverUrl)}`, cors: true, clean: true },
        { url: coverUrl, cors: false, clean: false }
      ]
    : [
        { url: coverUrl, cors: true, clean: true },
        { url: `https://corsproxy.io/?${encodeURIComponent(coverUrl)}`, cors: true, clean: true },
        { url: coverUrl, cors: false, clean: false }
      ];

  for (const att of attempts){
    try {
      const img = await loadImageEl(att.url, att.cors);
      if (att.clean){
        const c = document.createElement('canvas');
        c.width = img.naturalWidth || 600;
        c.height = img.naturalHeight || 600;
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        return { canvas: c, thumb: C.grabThumb(c, 180), palette: extractSpinePalette(c) };
      }
      return { canvas: img, thumb: coverUrl, palette: { spineColor: '#232938', spineText: '#ffffff' } };
    } catch(e){}
  }
  throw new Error('封面加载失败');
}

async function applyOnlineSongToAlbum(idx, songItem){
  const alb = albums[idx];
  if (!alb || !songItem) return;
  setStatus(`正在拉取「${songItem.title}」官方专辑封面…`, 'busy');
  try {
    const loaded = await loadCoverToCanvas(songItem.coverUrl);
    alb.title = songItem.title || alb.title;
    alb.artist = songItem.artist || alb.artist;
    alb.coverEl = loaded.canvas;
    alb.coverThumb = loaded.thumb;
    alb.customCover = true;
    alb.coverSource = 'online';
    alb.spineColor = loaded.palette.spineColor;
    alb.spineText = loaded.palette.spineText;
    renderAlbumList(); syncAlbumEditor(); drawShelfStatic();
    setStatus(`已匹配「${alb.title} - ${alb.artist}」官方封面与主题色`, 'ok');
    C.toast(`已加载《${alb.title}》官方专辑封面`, 'ok');
  } catch(err){
    alb.title = songItem.title || alb.title;
    alb.artist = songItem.artist || alb.artist;
    renderAlbumList(); syncAlbumEditor(); drawShelfStatic();
    setStatus('歌名与歌手已更新，但封面图片拉取受限，可手动点「换封面」', 'err');
  }
}

function buildHTML(){
  return `
  <aside class="col left">
    <div class="colhead">
      <span>我的 2026 年度专辑 <span class="cnt" data-el="slotCnt">5 张</span></span>
      <div class="headActs">
        <button class="mini goldMini" data-el="btnAddAlbum">＋ 添加专辑</button>
        <button class="mini accentMini" data-el="btnResetDemo">重置演示</button>
      </div>
    </div>
    <div class="songSearchBox">
      <div class="songSearchRow">
        <input class="txtInput" data-el="songSearchInput" placeholder="搜歌名/歌手自动配封面（如：晴天、Blonde）">
        <button class="mini goldMini" data-el="btnSongSearch">搜封面</button>
      </div>
      <div class="songSearchTip">搜歌即可直接生成官方专辑封面与配色（音乐可后期再补传），也可直接上传本地歌曲自动识别封面。</div>
      <div class="songResults hidden" data-el="songResults"></div>
    </div>
    <div class="albumList" data-el="albumList"></div>
    <div class="leftFoot">
      <button class="pickbtn" data-el="btnQuickUploadSong">🎵 上传本地歌曲（自动联网找专辑封面）</button>
    </div>
  </aside>

  <section class="col mid">
    <div class="stage" data-el="stage">
      <div class="stageToolbar">
        <button class="stagePillBtn gold" data-el="btnModeShelf">📀 专辑排版总览</button>
        <button class="stagePillBtn hidden" data-el="btnBackShelf">‹ 返回专辑架</button>
        <button class="stagePillBtn" data-el="btnExportPoster">🖼 导出排版海报</button>
      </div>
      <canvas class="stageCv clickable" data-el="cv" width="1080" height="1920"></canvas>
      <div class="stageBeat" data-el="stageBeat"><span class="beatLamp" data-el="studioLamp"></span><span data-el="stageBeatTxt">点击专辑打开播放</span></div>
      <div class="dragHint" data-el="dragHint">直接点击画布上的任意磁带 / CD 专辑，弹出光盘并播放对应视频与音乐</div>
    </div>

    <div class="transport">
      <button class="primary" data-el="btnPlay">全片预览</button>
      <div class="timelineWrap" data-el="timelineWrap">
        <div class="progress">
          <i data-el="bar"></i>
          <div class="ticks" data-el="ticks"></div>
          <div class="thumb" data-el="barThumb"></div>
        </div>
      </div>
      <span class="tc" data-el="tc">0.0s / 24.7s</span>
      <button class="accent" data-el="btnExport">导出年度视频</button>
    </div>
    <div class="statusbar" data-el="status">
      <span data-el="statusText">就绪 · 点击画布专辑直接互动打开，或点「全片预览」观看完整 2026 专辑时刻</span>
      <span data-el="statusRight" style="font-variant-numeric:tabular-nums">1080×1920</span>
    </div>
  </section>

  <aside class="col right">
    <div class="sect">
      <h2><span>1. 专辑排版样式（参考图 3）</span></h2>
      <div class="formatGrid" data-el="formatGrid">
        <button class="fmtBtn on" data-fmt="tapes"><span class="ico">📼</span><span>Tapes</span></button>
        <button class="fmtBtn" data-fmt="cds"><span class="ico">💿</span><span>CDs</span></button>
        <button class="fmtBtn" data-fmt="vinyl"><span class="ico">🎵</span><span>Vinyl</span></button>
        <button class="fmtBtn" data-fmt="covers"><span class="ico">🖼</span><span>Covers</span></button>
      </div>
      <div class="field">
        <label>显示排名序号 (Numbers)</label>
        <label class="switch"><input type="checkbox" data-el="pNumbers" checked><span></span></label>
      </div>
      <div class="field">
        <label>暗夜氛围舞台 (Night)</label>
        <label class="switch"><input type="checkbox" data-el="pNight" checked><span></span></label>
      </div>
      <div class="field" style="margin-top:6px">
        <label>年份标题</label>
        <div class="ctl"><input class="txtInput" data-el="pYearText" value="2026" maxlength="8"></div>
      </div>
    </div>

    <div class="sect" data-el="curAlbumBox">
      <h2>
        <span data-el="curAlbumHead">2. 编辑专辑 #01</span>
        <button class="mini goldMini" data-el="btnOpenCur">▶ 打开此专辑</button>
      </h2>
      <div class="curActs">
        <button class="mini goldMini" data-el="btnUpAudio">🎵 上传歌曲(配封面)</button>
        <button class="mini accentMini" data-el="btnUpVideo">🎬 传视频/图片</button>
        <button class="mini" data-el="btnUpCover">🖼 换封面</button>
      </div>
      <div class="field">
        <label>歌曲 / 专辑名</label>
        <div class="ctl"><input class="txtInput" data-el="pAlbTitle"></div>
      </div>
      <div class="field">
        <label>歌手 / 艺人</label>
        <div class="ctl"><input class="txtInput" data-el="pAlbArtist"></div>
      </div>
      <div class="field">
        <label>瞬间地标（中文）</label>
        <div class="ctl"><input class="txtInput" data-el="pAlbLoc"></div>
      </div>
      <div class="field">
        <label>英文副标题</label>
        <div class="ctl"><input class="txtInput" data-el="pAlbSub"></div>
      </div>
      <div class="field">
        <label>侧脊主题色</label>
        <div class="ctl" style="align-items:center">
          <input type="color" data-el="pSpineColor" value="#151822">
          <button class="mini" data-el="btnMoveAlbUp">↑</button>
          <button class="mini" data-el="btnMoveAlbDown">↓</button>
          <button class="mini danger" data-el="btnDelAlb">删</button>
        </div>
      </div>
      <div class="tip" data-el="albAssetInfo">音乐：内置氛围原声 · 视频：演示瞬间</div>
    </div>

    <details class="adv">
      <summary>节奏与画幅参数</summary>
      <div class="advbody">
        <div class="slider-field">
          <div class="top"><label>每张专辑展示时长</label><span class="val" data-el="vPerDur">4.5s</span></div>
          <input type="range" data-el="pPerDur" min="2.5" max="8.0" step="0.5" value="4.5">
        </div>
        <div class="field">
          <label>画幅比例</label>
          <div class="ctl"><select data-el="pRatio">
            <option value="9:16" selected>9:16 抖音专辑竖屏</option>
            <option value="3:4">3:4 小红书画报</option>
            <option value="16:9">16:9 横屏唱片墙</option>
            <option value="1:1">1:1 方形</option>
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

function renderAlbumList(){
  const box = el('albumList'); box.innerHTML = '';
  albums.forEach((alb, i) => {
    const row = document.createElement('div');
    row.className = 'albumItem' + (i === selectedIdx ? ' sel' : '');
    const hasCustomAudio = !!alb.audioBuffer;
    const hasCustomVideo = alb.video && !alb.video.isDemo;
    row.innerHTML = `
      <div class="albumRank">${i + 1}</div>
      <img class="albumThumb" src="${alb.coverThumb || ''}" alt="">
      <div class="albumMeta">
        <div class="aTitle">${C.escapeHtml(alb.title)}</div>
        <div class="aSub">${C.escapeHtml(alb.artist)} · ${C.escapeHtml(alb.location)}</div>
        <div class="albumBadges">
          <span class="aBadge ${hasCustomAudio?'mus':''}">${hasCustomAudio ? '♪ 已传音乐' : '♪ 内置原声'}</span>
          <span class="aBadge ${hasCustomVideo?'ok':''}">${hasCustomVideo ? '🎬 已传视频' : '🎬 演示画面'}</span>
        </div>
      </div>
      <button class="albumOpenBtn" data-open-idx="${i}">打开</button>`;
    row.addEventListener('click', e => {
      if (e.target.hasAttribute('data-open-idx')){
        e.stopPropagation();
        selectedIdx = i; renderAlbumList(); syncAlbumEditor(); openSingleAlbum(i); return;
      }
      selectedIdx = i; renderAlbumList(); syncAlbumEditor();
      if (mode === 'idle'){ openAlbumIdx = -1; drawShelfStatic(); }
    });
    box.appendChild(row);
  });
  el('slotCnt').textContent = `${albums.length} 张`;
}

function syncAlbumEditor(){
  const alb = albums[selectedIdx];
  if (!alb) return;
  el('curAlbumHead').textContent = `2. 编辑专辑 #${C.pad2(selectedIdx + 1)}`;
  el('pAlbTitle').value = alb.title;
  el('pAlbArtist').value = alb.artist;
  el('pAlbLoc').value = alb.location;
  el('pAlbSub').value = alb.sub;
  el('pSpineColor').value = alb.spineColor;
  el('btnMoveAlbUp').disabled = selectedIdx <= 0;
  el('btnMoveAlbDown').disabled = selectedIdx >= albums.length - 1;
  el('btnDelAlb').disabled = albums.length <= 1;
  el('albAssetInfo').textContent = `音乐：${alb.audioName || '内置主题原声'} · 视频：${alb.video ? alb.video.name : '未上传'}`;
}

function updateTop(){
  const T = totalDur();
  if (root.classList.contains('active')){
    document.getElementById('topinfo').textContent = `2026 专辑时刻 · ${albums.length} 张专辑 · 总 ${C.fmt(T)}`;
  }
  el('tc').textContent = `${C.fmt(playTime)} / ${C.fmt(T)}`;
  el('statusRight').textContent = `${SIZE.W}×${SIZE.H}`;
  el('btnExport').disabled = !C.canRecordCanvas(cv);
  const ticks = el('ticks'); ticks.innerHTML = '';
  for (let i = 0; i < albums.length; i++){
    const sec = P.shelfIntroDur + i * P.perAlbumDur;
    const sp = document.createElement('span');
    sp.style.left = ((sec / T) * 100).toFixed(2) + '%';
    ticks.appendChild(sp);
  }
}

function drawShelfStatic(){
  applySize();
  const alb = albums[selectedIdx] || albums[0];
  drawBackdrop(ctx, SIZE.W, SIZE.H, P.nightMode, alb ? alb.spineColor : '#242936');
  drawHeader(ctx, SIZE.W, SIZE.H, P, albums.length);
  drawAlbumShelf(ctx, albums, SIZE.W, SIZE.H, P, selectedIdx, 1, true);
  el('btnBackShelf').classList.add('hidden');
  el('btnModeShelf').classList.add('gold');
  el('dragHint').classList.remove('hidden');
}

function playAlbumTrack(alb, recDest){
  C.stopAllAudio();
  if (alb.audioBuffer){
    C.playBuffer(alb.audioBuffer, alb.audioOffset || 0, null, true, recDest);
  } else {
    C.startSynth(alb.synthFallback || 'retro120', null, recDest);
  }
}

/* 交互式打开单张专辑并循环播放其上传视频 + 对应音乐 */
async function openSingleAlbum(idx){
  stop();
  const alb = albums[idx]; if (!alb) return;
  openAlbumIdx = idx;
  selectedIdx = idx;
  mode = 'album_open';
  openAnimStart = performance.now();
  el('btnBackShelf').classList.remove('hidden');
  el('btnModeShelf').classList.remove('gold');
  el('dragHint').classList.add('hidden');
  el('stageBeatTxt').textContent = `正在播放 #${idx+1} · ${alb.title}`;
  setStatus(`已打开专辑「${alb.title}」— 正在播放对应视频与音乐`, 'ok');

  if (alb.video && alb.video.type === 'video'){
    try { alb.video.el.currentTime = alb.video.inPoint || 0; alb.video.el.loop = true; const pr = alb.video.el.play(); if(pr&&pr.catch) pr.catch(()=>{}); } catch(e){}
  }
  playAlbumTrack(alb, null);

  function anim(){
    if (mode !== 'album_open') return;
    const elapsed = (performance.now() - openAnimStart) / 1000;
    const localP = C.clamp(elapsed / 2.2, 0, 1);
    drawBackdrop(ctx, SIZE.W, SIZE.H, P.nightMode, alb.spineColor);
    drawHeader(ctx, SIZE.W, SIZE.H, P, albums.length);
    drawOpenedAlbum(ctx, alb, idx, SIZE.W, SIZE.H, localP, P);
    rafId = requestAnimationFrame(anim);
  }
  rafId = requestAnimationFrame(anim);
}

/* 全片连续播放 / 30fps 视频导出（每进入一张专辑自动切换该专辑对应的音乐 + 视频！） */
async function startFullPlayback(record){
  stop();
  if (!albums.length) return;
  mode = record ? 'recording' : 'playing_all';
  if (record) root.querySelector('.col.right').classList.add('locked');
  el('btnPlay').textContent = record ? '导出中' : '停止';
  el('btnPlay').disabled = record;
  el('btnExport').disabled = true;
  el('btnBackShelf').classList.add('hidden');
  el('dragHint').classList.add('hidden');

  try {
    activeChapter = -2;
    for (const alb of albums){
      if (alb.video && alb.video.type === 'video'){
        alb.video.el.pause(); alb.video.el.loop = true;
        await C.seekTo(alb.video.el, alb.video.inPoint || 0);
        await C.waitFrame(alb.video.el);
      }
    }
    applySize();
    let recDest = null;
    if (record){
      const stream = cv.captureStream(30);
      const ac = C.ensureAudioCtx();
      recDest = ac.createMediaStreamDestination();
      recDest.stream.getAudioTracks().forEach(tr => stream.addTrack(tr));
      recMime = C.pickMime();
      try { recorder = new MediaRecorder(stream, { mimeType: recMime, videoBitsPerSecond: P.bitrate * 1000000 }); }
      catch(e){ recorder = new MediaRecorder(stream); recMime = recorder.mimeType || 'video/webm'; }
      chunks = [];
      recorder.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
      recorder.onstop = () => {
        const mime = (recorder && recorder.mimeType) || recMime || 'video/webm';
        const blob = new Blob(chunks, { type: mime });
        recorder = null; chunks = []; cleanup(); drawShelfStatic();
        if (blob.size){ C.showExportVideoModal(blob, mime, `年度专辑时刻_${P.yearText}`); setStatus('导出成功', 'ok'); }
      };
    }

    drawFullTimeline(ctx, albums, SIZE.W, SIZE.H, 0, P);
    await new Promise(r => requestAnimationFrame(r));
    // 开场播放第 1 张专辑原声
    playAlbumTrack(albums[0], recDest);

    if (record){ recorder.start(1000); setStatus('正在导出 2026 专辑时刻完整视频…', 'busy'); }
    else setStatus('全片专辑时刻预览中…', 'busy');

    startTs = performance.now(); playTime = 0;
    function tick(){
      if (mode !== 'playing_all' && mode !== 'recording') return;
      const T = totalDur(), t = (performance.now() - startTs) / 1000;
      playTime = Math.min(t, T);
      const ch = drawFullTimeline(ctx, albums, SIZE.W, SIZE.H, playTime, P);
      if (ch !== activeChapter && ch >= 0){
        activeChapter = ch;
        C.flashLamp(el('studioLamp'));
        const alb = albums[ch];
        el('stageBeatTxt').textContent = `#${ch+1} ${alb.title} · ${alb.location}`;
        playAlbumTrack(alb, recDest);
        albums.forEach((a, i) => {
          if (a.video && a.video.type === 'video'){
            if (i === ch){ try { a.video.el.currentTime = a.video.inPoint || 0; const pr = a.video.el.play(); if(pr&&pr.catch) pr.catch(()=>{}); } catch(e){} }
            else { try { a.video.el.pause(); } catch(e){} }
          }
        });
      }
      const pct = T > 0 ? Math.min(100, (playTime / T) * 100) : 0;
      el('bar').style.width = pct.toFixed(2) + '%'; el('barThumb').style.left = pct.toFixed(2) + '%';
      el('tc').textContent = `${C.fmt(playTime)} / ${C.fmt(T)}`;
      if (t >= T){ stop(); return; }
      rafId = requestAnimationFrame(tick);
    }
    rafId = requestAnimationFrame(tick);
  } catch(e){ setStatus('出错：' + e.message, 'err'); cleanup(); }
}

function stop(){
  if (rafId){ cancelAnimationFrame(rafId); rafId = null; }
  C.stopAllAudio();
  albums.forEach(a => { if (a.video && a.video.type === 'video'){ try { a.video.el.pause(); } catch(e){} } });
  if (mode === 'recording' && recorder && recorder.state !== 'inactive'){
    try { recorder.stop(); } catch(e){} setStatus('正在封装视频…', 'busy'); return;
  }
  cleanup();
  openAlbumIdx = -1;
  drawShelfStatic();
}

function cleanup(){
  mode = 'idle';
  if (root){
    root.querySelector('.col.right').classList.remove('locked');
    el('btnPlay').textContent = '全片预览';
    el('btnPlay').disabled = false;
    el('btnExport').disabled = !C.canRecordCanvas(cv);
  }
}

function mount(container){
  if (mounted) return;
  mounted = true; root = container;
  initDefaultAlbums();
  root.innerHTML = buildHTML();
  cv = el('cv'); ctx = cv.getContext('2d', { alpha: false });

  const audioIn = document.createElement('input'); audioIn.type='file'; audioIn.accept='audio/*,video/*'; audioIn.style.display='none'; root.appendChild(audioIn);
  const videoIn = document.createElement('input'); videoIn.type='file'; videoIn.accept='video/*,image/*'; videoIn.style.display='none'; root.appendChild(videoIn);
  const coverIn = document.createElement('input'); coverIn.type='file'; coverIn.accept='image/*'; coverIn.style.display='none'; root.appendChild(coverIn);

  audioIn.addEventListener('change', async e => {
    const f = e.target.files[0]; audioIn.value = ''; if (!f) return;
    const alb = albums[selectedIdx]; if (!alb) return;
    const parsed = parseSongFilename(f.name);
    setStatus(`正在解码歌曲「${parsed.guessTitle}」并联网匹配专辑封面…`, 'busy');
    try {
      alb.audioBuffer = await C.decodeAudioFile(f);
      const res = C.analyzeAudioBpmAndOffset(alb.audioBuffer);
      alb.audioOffset = res.startOffset;
      alb.audioName = f.name;
      if (parsed.guessTitle) alb.title = parsed.guessTitle;
      if (parsed.guessArtist) alb.artist = parsed.guessArtist;
      renderAlbumList(); syncAlbumEditor(); drawShelfStatic();

      // 自动联网搜索官方专辑封面
      const hits = await searchOnlineSongs(parsed.query);
      if (hits.length){
        await applyOnlineSongToAlbum(selectedIdx, hits[0]);
      } else {
        setStatus(`音乐已导入（${f.name}），未搜到在线封面，可在上方搜索框手动搜歌名`, 'ok');
        C.toast(`专辑 #${selectedIdx+1} 音乐导入成功`, 'ok');
      }
    } catch(err){ C.toast('音频解析失败', 'err'); }
  });

  videoIn.addEventListener('change', async e => {
    const f = e.target.files[0]; videoIn.value = ''; if (!f) return;
    const alb = albums[selectedIdx]; if (!alb) return;
    setStatus(`正在为 #${selectedIdx+1} 导入回忆视频 / 图片…`, 'busy');
    try {
      if (alb.video && !alb.video.isDemo) C.disposeMediaItem(alb.video);
      const m = await C.loadMediaFile(f);
      alb.video = m;
      // 回忆视频/图片与专辑封面彻底分离，不覆盖已匹配的歌曲专辑封面
      renderAlbumList(); syncAlbumEditor(); drawShelfStatic();
      setStatus(`已为「${alb.title}」绑定回忆${m.type==='video'?'视频':'图片'}：${f.name}`, 'ok');
      C.toast(`专辑 #${selectedIdx+1} 回忆画面已绑定`, 'ok');
    } catch(err){ C.toast('视频/图片读取失败', 'err'); }
  });

  coverIn.addEventListener('change', async e => {
    const f = e.target.files[0]; coverIn.value = ''; if (!f) return;
    const alb = albums[selectedIdx]; if (!alb) return;
    try {
      const m = await C.loadMediaFile(f);
      alb.coverEl = m.el; alb.coverThumb = m.thumb; alb.customCover = true;
      renderAlbumList(); drawShelfStatic();
      C.toast('封面已更新', 'ok');
    } catch(err){ C.toast('封面读取失败', 'err'); }
  });

  el('btnUpAudio').addEventListener('click', () => audioIn.click());
  el('btnQuickUploadSong').addEventListener('click', () => audioIn.click());
  el('btnUpVideo').addEventListener('click', () => videoIn.click());
  el('btnUpCover').addEventListener('click', () => coverIn.click());
  el('btnOpenCur').addEventListener('click', () => openSingleAlbum(selectedIdx));

  // 在线搜歌匹配官方专辑封面
  async function runSongSearch(){
    const q = (el('songSearchInput').value || '').trim();
    const resBox = el('songResults');
    if (!q){ resBox.classList.add('hidden'); return; }
    resBox.classList.remove('hidden');
    resBox.innerHTML = `<div style="font-size:11px;color:var(--dim);padding:6px;text-align:center">正在联网检索「${C.escapeHtml(q)}」官方专辑封面…</div>`;
    const list = await searchOnlineSongs(q);
    if (!list.length){
      resBox.innerHTML = `<div style="font-size:11px;color:var(--err);padding:6px;text-align:center">未找到匹配歌曲，请换个关键词（如歌名或歌手）重试</div>`;
      return;
    }
    resBox.innerHTML = '';
    list.forEach(item => {
      const btn = document.createElement('button');
      btn.className = 'songResItem';
      const thumbSrc = window.location.protocol.startsWith('http') ? `/api/img?url=${encodeURIComponent(item.coverThumb)}` : item.coverThumb;
      btn.innerHTML = `
        <img src="${thumbSrc}" onerror="this.onerror=null;this.src='${C.escapeHtml(item.coverThumb)}'" alt="">
        <div class="songResMeta">
          <div class="st">${C.escapeHtml(item.title)}</div>
          <div class="sa">${C.escapeHtml(item.artist)}${item.album ? ' · ' + C.escapeHtml(item.album) : ''}</div>
        </div>
        <span class="songResPick">应用到 #${selectedIdx + 1}</span>`;
      btn.addEventListener('click', async () => {
        resBox.classList.add('hidden');
        await applyOnlineSongToAlbum(selectedIdx, item);
      });
      resBox.appendChild(btn);
    });
  }
  el('btnSongSearch').addEventListener('click', runSongSearch);
  el('songSearchInput').addEventListener('keydown', e => { if (e.key === 'Enter'){ e.preventDefault(); runSongSearch(); } });

  // 支持直接拖拽音频 / 视频 / 图片到当前选中专辑
  root.addEventListener('dragover', e => { if (e.dataTransfer && Array.from(e.dataTransfer.types||[]).includes('Files')) e.preventDefault(); });
  root.addEventListener('drop', async e => {
    if (!e.dataTransfer || !e.dataTransfer.files || !e.dataTransfer.files.length) return;
    e.preventDefault();
    const f = e.dataTransfer.files[0];
    const alb = albums[selectedIdx]; if (!alb) return;
    if (f.type.startsWith('audio/') || /\.(mp3|wav|m4a|flac|ogg|aac)$/i.test(f.name||'')){
      const parsed = parseSongFilename(f.name);
      try {
        alb.audioBuffer = await C.decodeAudioFile(f);
        alb.audioName = f.name;
        const hits = await searchOnlineSongs(parsed.query);
        if (hits.length) await applyOnlineSongToAlbum(selectedIdx, hits[0]);
        else { renderAlbumList(); syncAlbumEditor(); }
      } catch(err){ C.toast('音频解析失败', 'err'); }
    } else if (f.type.startsWith('video/') || f.type.startsWith('image/') || /\.(mp4|mov|webm|jpe?g|png|webp)$/i.test(f.name||'')){
      try {
        if (alb.video && !alb.video.isDemo) C.disposeMediaItem(alb.video);
        alb.video = await C.loadMediaFile(f);
        renderAlbumList(); syncAlbumEditor(); drawShelfStatic();
        C.toast(`已拖入绑定到专辑 #${selectedIdx+1}`, 'ok');
      } catch(err){ C.toast('素材读取失败', 'err'); }
    }
  });

  el('btnAddAlbum').addEventListener('click', () => {
    if (albums.length >= 10){ C.toast('最多支持 10 张年度专辑', 'err'); return; }
    const sc = window.DemoAssets.getScenes()[albums.length % 8];
    albums.push({
      id: Date.now(), title: sc.album, artist: sc.artist, location: sc.location, sub: sc.sub,
      spineColor: sc.spineColor, spineText: sc.spineText, coverEl: sc.canvas, coverThumb: sc.thumb,
      video: { type: 'image', name: sc.name, el: sc.canvas, thumb: sc.thumb, dur: 0, inPoint: 0, isDemo: true },
      audioBuffer: null, audioName: '', audioOffset: 0, synthFallback: SYNTH_KEYS[albums.length % SYNTH_KEYS.length]
    });
    selectedIdx = albums.length - 1;
    renderAlbumList(); syncAlbumEditor(); updateTop(); drawShelfStatic();
    C.toast(`已添加第 ${albums.length} 张专辑`, 'ok');
  });

  el('btnResetDemo').addEventListener('click', () => {
    stop(); initDefaultAlbums(); selectedIdx = 0;
    renderAlbumList(); syncAlbumEditor(); updateTop(); drawShelfStatic();
    C.toast('已重置 5 张年度演示专辑', 'ok');
  });

  el('formatGrid').querySelectorAll('.fmtBtn').forEach(btn => btn.addEventListener('click', () => {
    P.format = btn.dataset.fmt;
    el('formatGrid').querySelectorAll('.fmtBtn').forEach(b => b.classList.toggle('on', b === btn));
    if (mode === 'idle') drawShelfStatic();
  }));
  el('pNumbers').addEventListener('change', e => { P.showNumbers = e.target.checked; if (mode==='idle') drawShelfStatic(); });
  el('pNight').addEventListener('change', e => { P.nightMode = e.target.checked; if (mode==='idle') drawShelfStatic(); });
  el('pYearText').addEventListener('input', e => { P.yearText = e.target.value || '2026'; if (mode==='idle') drawShelfStatic(); });

  el('pAlbTitle').addEventListener('input', e => { albums[selectedIdx].title = e.target.value; renderAlbumList(); if(mode==='idle') drawShelfStatic(); });
  el('pAlbArtist').addEventListener('input', e => { albums[selectedIdx].artist = e.target.value; renderAlbumList(); if(mode==='idle') drawShelfStatic(); });
  el('pAlbLoc').addEventListener('input', e => { albums[selectedIdx].location = e.target.value; renderAlbumList(); });
  el('pAlbSub').addEventListener('input', e => { albums[selectedIdx].sub = e.target.value; });
  el('pSpineColor').addEventListener('input', e => { albums[selectedIdx].spineColor = e.target.value; if(mode==='idle') drawShelfStatic(); });

  el('btnMoveAlbUp').addEventListener('click', () => {
    if (selectedIdx <= 0) return;
    [albums[selectedIdx-1], albums[selectedIdx]] = [albums[selectedIdx], albums[selectedIdx-1]];
    selectedIdx--; renderAlbumList(); syncAlbumEditor(); if(mode==='idle') drawShelfStatic();
  });
  el('btnMoveAlbDown').addEventListener('click', () => {
    if (selectedIdx >= albums.length - 1) return;
    [albums[selectedIdx+1], albums[selectedIdx]] = [albums[selectedIdx], albums[selectedIdx+1]];
    selectedIdx++; renderAlbumList(); syncAlbumEditor(); if(mode==='idle') drawShelfStatic();
  });
  el('btnDelAlb').addEventListener('click', () => {
    if (albums.length <= 1) return;
    albums.splice(selectedIdx, 1);
    if (selectedIdx >= albums.length) selectedIdx = albums.length - 1;
    renderAlbumList(); syncAlbumEditor(); updateTop(); if(mode==='idle') drawShelfStatic();
  });

  el('pPerDur').addEventListener('input', e => { P.perAlbumDur = parseFloat(e.target.value); el('vPerDur').textContent = P.perAlbumDur.toFixed(1)+'s'; updateTop(); });
  el('pRatio').addEventListener('change', e => { P.ratio = e.target.value; applySize(); updateTop(); if(mode==='idle') drawShelfStatic(); });
  el('pBase').addEventListener('change', e => { P.base = parseInt(e.target.value,10); applySize(); updateTop(); if(mode==='idle') drawShelfStatic(); });

  el('btnModeShelf').addEventListener('click', () => stop());
  el('btnBackShelf').addEventListener('click', () => stop());
  el('btnExportPoster').addEventListener('click', () => {
    stop(); drawShelfStatic();
    C.showExportImageModal(cv, `年度专辑排版_${P.yearText}`);
  });

  // 画布直接点击任意专辑打开视频！
  cv.addEventListener('click', e => {
    if (mode === 'recording' || mode === 'playing_all') return;
    if (mode === 'album_open'){ stop(); return; }
    const r = cv.getBoundingClientRect();
    const px = (e.clientX - r.left) * (SIZE.W / r.width);
    const py = (e.clientY - r.top) * (SIZE.H / r.height);
    const hit = hitBoxes.find(b => px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h);
    if (hit){
      selectedIdx = hit.idx; renderAlbumList(); syncAlbumEditor(); openSingleAlbum(hit.idx);
    }
  });

  const wrap = el('timelineWrap'); let scrubbing = false;
  function seekEv(e){
    if (mode === 'recording') return;
    if (mode !== 'idle') stop();
    const r = wrap.getBoundingClientRect();
    const pct = C.clamp(((e.touches ? e.touches[0].clientX : e.clientX) - r.left) / r.width, 0, 1);
    const T = totalDur(); playTime = pct * T;
    el('bar').style.width = (pct*100).toFixed(2)+'%'; el('barThumb').style.left = (pct*100).toFixed(2)+'%';
    el('tc').textContent = `${C.fmt(playTime)} / ${C.fmt(T)}`;
    drawFullTimeline(ctx, albums, SIZE.W, SIZE.H, playTime, P);
  }
  wrap.addEventListener('mousedown', e => { scrubbing=true; seekEv(e); });
  window.addEventListener('mousemove', e => { if (scrubbing) seekEv(e); });
  window.addEventListener('mouseup', () => { scrubbing=false; });

  el('btnPlay').addEventListener('click', () => { if (mode === 'playing_all') stop(); else startFullPlayback(false); });
  el('btnExport').addEventListener('click', () => { startFullPlayback(true); });

  applySize(); renderAlbumList(); syncAlbumEditor(); updateTop(); drawShelfStatic();
}

function renderHomePreview(g, W, H, t){
  const scenes = window.DemoAssets.getScenes();
  const demoAlbums = scenes.slice(0, 5).map(sc => ({
    title: sc.album, artist: sc.artist, location: sc.location, sub: sc.sub,
    spineColor: sc.spineColor, spineText: sc.spineText, coverEl: sc.canvas,
    video: { el: sc.canvas }
  }));
  const cycle = 9.0;
  const lt = t % cycle;
  if (lt < 4.0){
    // 前 4 秒展示磁带侧脊排版架（参考图 3 风格）
    drawBackdrop(g, W, H, true, demoAlbums[Math.floor(lt) % 5].spineColor);
    drawHeader(g, W, H, { titlePrefix: 'My', yearText: '2026', nightMode: true }, 5);
    drawAlbumShelf(g, demoAlbums, W, H, { format: 'tapes', showNumbers: true, nightMode: true }, Math.floor(lt) % 5, C.clamp(lt / 0.8, 0, 1), false);
  } else {
    // 后 5 秒弹出第 2 张专辑 + CD 光盘 + 地标视频（抖音 ref 3 风格）
    const lp = (lt - 4.0) / 5.0;
    drawBackdrop(g, W, H, true, demoAlbums[3].spineColor);
    drawHeader(g, W, H, { titlePrefix: 'My', yearText: '2026', nightMode: true }, 5);
    drawOpenedAlbum(g, demoAlbums[3], 3, W, H, lp, { nightMode: true });
  }
}

window.TplAlbum = {
  mount,
  activate(){
    // 同步异步加载完成的真实照片缩略图
    const scenes = window.DemoAssets.getScenes();
    albums.forEach((a, i) => {
      if (a.video && a.video.isDemo && scenes[i]){
        a.coverThumb = scenes[i].thumb;
        a.video.thumb = scenes[i].thumb;
      }
    });
    if (mounted) renderAlbumList();
    applySize(); updateTop(); drawShelfStatic();
  },
  deactivate(){ stop(); },
  togglePlay(){ if (mode === 'playing_all') stop(); else startFullPlayback(false); },
  loadDemo(){ stop(); initDefaultAlbums(); selectedIdx = 0; renderAlbumList(); syncAlbumEditor(); updateTop(); drawShelfStatic(); C.toast('已载入 5 张年度专辑演示', 'ok'); },
  renderHomePreview
};
})();
