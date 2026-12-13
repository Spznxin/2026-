(function(){
'use strict';

const C = window.StudioCore;

const PAGES_DEFAULT = [
  { id: 'intro1', kind: 'intro', tab: '序页 1', months: 'OPENING 01', title: '年度开篇 · 上下双格', color: '#F5E1DC', ink: '#4F302D', clips: [] },
  { id: 'intro2', kind: 'intro', tab: '序页 2', months: 'OPENING 02', title: '高光序曲 · 上下双格', color: '#E7DFF0', ink: '#382B4B', clips: [] },
  { id: 'q1', kind: 'quarter', tab: 'Q1 春', months: '01-03月', monthNames: ['1月','2月','3月'], title: '春风与新程', color: '#F5E4A4', ink: '#4A3820', clips: [] },
  { id: 'q2', kind: 'quarter', tab: 'Q2 夏', months: '04-06月', monthNames: ['4月','5月','6月'], title: '盛夏与海风', color: '#BFD3B7', ink: '#223626', clips: [] },
  { id: 'q3', kind: 'quarter', tab: 'Q3 秋', months: '07-09月', monthNames: ['7月','8月','9月'], title: '日落与远行', color: '#D9A77A', ink: '#3B2314', clips: [] },
  { id: 'q4', kind: 'quarter', tab: 'Q4 冬', months: '10-12月', monthNames: ['10月','11月','12月'], title: '灯火与收官', color: '#E2C6D2', ink: '#3E2534', clips: [] }
];

const P = {
  yearText: '2026',
  coverSub: '2026 is coming to an end.\nThis is my summary of the year.',
  coverColor: '#F4D5D8',
  coverDur: 2.0,
  introPageDur: 3.6,
  monthDur: 4.5, // 每个月份 4~5s（默认 4.5s）
  autoBeatSync: true,
  ratio: '9:16',
  base: 1080,
  bitrate: 14,
  synthTrack: 'dreamy105',
  bgmOffset: 0,
  bpm: 105
};

let pages = PAGES_DEFAULT.map(q => Object.assign({}, q, { clips: [] }));
let activePage = 0; // 0..5 (序页1, 序页2, Q1..Q4)
let root, cv, ctx, fileInput;
let SIZE = { W: 1080, H: 1920 };
let mode = 'idle', rafId = null, startTs = 0, playTime = 0, lastVideoKey = '';
let recorder = null, chunks = [], recMime = '';
let bgmBuffer = null, bgmName = '', auditionObj = null;
let mounted = false, seq = 0;

function el(name){ return root.querySelector(`[data-el="${name}"]`); }
function setStatus(msg, kind){ el('statusText').textContent = msg; el('status').className = 'statusbar' + (kind ? ' ' + kind : ''); }
function totalClipCount(){ return pages.reduce((acc, q) => acc + q.clips.length, 0); }
function pageDur(pg){ return pg.kind === 'intro' ? P.introPageDur : P.monthDur * 3; }
function pageStartTime(idx){
  let acc = P.coverDur;
  for (let i = 0; i < idx; i++) acc += pageDur(pages[i]);
  return acc;
}
function totalDur(){
  return P.coverDur + pages.reduce((acc, pg) => acc + pageDur(pg), 0);
}
function applySize(){
  SIZE = C.calcSize(P.ratio, P.base);
  if (cv.width !== SIZE.W || cv.height !== SIZE.H){ cv.width = SIZE.W; cv.height = SIZE.H; }
}

/* 绘制带右侧异形圆角书签耳朵的纸质文件夹 */
function drawFolderShape(g, x, y, w, h, tabTopRatio, tabH, tabW, fillColor, shadowAlpha){
  const r = Math.min(w, h) * 0.028;
  const ty = y + h * tabTopRatio;
  const tr = Math.min(tabW * 0.55, tabH * 0.25);

  g.save();
  if (shadowAlpha){
    g.shadowColor = `rgba(25,18,14,${shadowAlpha})`;
    g.shadowBlur = Math.max(12, w * 0.032);
    g.shadowOffsetX = -Math.max(4, w * 0.008);
    g.shadowOffsetY = Math.max(4, h * 0.006);
  }
  g.fillStyle = fillColor;
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, ty - tr);
  g.quadraticCurveTo(x + w, ty, x + w + tr * 0.6, ty);
  g.lineTo(x + w + tabW - tr, ty);
  g.quadraticCurveTo(x + w + tabW, ty, x + w + tabW, ty + tr);
  g.lineTo(x + w + tabW, ty + tabH - tr);
  g.quadraticCurveTo(x + w + tabW, ty + tabH, x + w + tabW - tr, ty + tabH);
  g.lineTo(x + w + tr * 0.6, ty + tabH);
  g.quadraticCurveTo(x + w, ty + tabH, x + w, ty + tabH + tr);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
  g.fill();
  g.restore();

  g.save();
  g.strokeStyle = 'rgba(255,255,255,0.38)';
  g.lineWidth = Math.max(1, w * 0.002);
  g.stroke();
  g.restore();

  return { tabX: x + w, tabY: ty, tabW, tabH };
}

function drawVerticalLabel(g, text, cx, cy, fontSize, color){
  g.save();
  g.translate(cx, cy);
  g.rotate(Math.PI / 2);
  g.fillStyle = color;
  g.font = `700 ${Math.round(fontSize)}px "PingFang SC", "Microsoft YaHei", sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 0, 0);
  g.restore();
}

/* 绘制手账上下双格拍立得照片/视频页（用于 2 页开场序页 & 季度翻开起始） */
function drawTwoUpPolaroids(g, pg, drawX, padY, folderW, folderH, W, H, stageLocal){
  const innerPad = folderW * 0.068;
  const ix = drawX + innerPad;
  const iy = padY + folderH * 0.045;
  const iw = folderW - innerPad * 2;

  g.save();
  g.fillStyle = pg.ink;
  g.font = `800 ${Math.round(Math.min(W, H) * 0.052)}px "PingFang SC", sans-serif`;
  g.textAlign = 'left';
  g.textBaseline = 'top';
  g.fillText(`${pg.tab} · ${pg.months}`, ix, iy);
  g.globalAlpha = 0.72;
  g.font = `500 ${Math.round(Math.min(W, H) * 0.025)}px "PingFang SC", sans-serif`;
  g.fillText(pg.title, ix, iy + Math.min(W, H) * 0.068);
  g.restore();

  const contentTop = iy + Math.min(W, H) * 0.12;
  const contentH = folderH - (contentTop - padY) - folderH * 0.06;
  const clips = pg.clips;
  const gap = folderH * 0.028;
  const cardH = (contentH - gap) / 2;
  const borderW = Math.max(5, folderW * 0.014);

  if (clips.length > 0){
    const c0 = clips[0];
    const c1 = clips[Math.min(1, clips.length - 1)];
    const cardScale = 1.0 + Math.sin(stageLocal * Math.PI) * 0.018;
    [[c0, contentTop], [c1, contentTop + cardH + gap]].forEach(([clip, cy], slotI) => {
      const tilt = slotI === 0 ? -0.016 : 0.014;
      g.save();
      g.translate(ix + iw/2, cy + cardH/2);
      g.rotate(tilt);
      g.translate(-(ix + iw/2), -(cy + cardH/2));
      g.shadowColor = 'rgba(0,0,0,0.24)';
      g.shadowBlur = 18;
      g.shadowOffsetY = 8;
      g.fillStyle = '#ffffff';
      C.roundRectPath(g, ix, cy, iw, cardH, Math.min(W, H) * 0.016);
      g.fill();
      g.shadowColor = 'transparent';
      C.drawCoverRounded(g, clip.el, ix + borderW, cy + borderW, iw - borderW*2, cardH - borderW*2, Math.min(W, H) * 0.01, cardScale);

      // 顶部半透明纸胶带
      g.fillStyle = 'rgba(255,255,255,0.52)';
      g.fillRect(ix + iw*0.36, cy - 5, iw*0.28, 12);

      // 角标
      g.fillStyle = 'rgba(255,255,255,0.9)';
      C.roundRectPath(g, ix + iw - borderW - 76, cy + cardH - borderW - 26, 68, 20, 4);
      g.fill();
      g.fillStyle = pg.ink;
      g.font = '600 11px "PingFang SC", sans-serif';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(slotI === 0 ? 'TOP 01' : 'BOT 02', ix + iw - borderW - 42, cy + cardH - borderW - 16);
      g.restore();
    });
    return [c0, c1];
  } else {
    g.save();
    g.strokeStyle = pg.ink;
    g.globalAlpha = 0.26;
    g.setLineDash([10, 8]);
    g.lineWidth = 2;
    C.roundRectPath(g, ix, contentTop, iw, contentH, 12);
    g.stroke();
    g.globalAlpha = 0.62;
    g.fillStyle = pg.ink;
    g.font = `600 ${Math.round(Math.min(W, H) * 0.03)}px "PingFang SC", sans-serif`;
    g.textAlign = 'center';
    g.fillText(`在左侧「${pg.tab}」上传上下两段照片/视频`, ix + iw/2, contentTop + contentH/2);
    g.restore();
    return [];
  }
}

/* 核心渲染：封面 -> 序页1（上下双格）-> 序页2（上下双格）-> 四季书签按月份拼接（每月 4-5s） */
function drawBookmarkScene(g, pgList, W, H, t, opts){
  g.fillStyle = '#241d1a';
  g.fillRect(0, 0, W, H);

  const coverDur = opts.coverDur;
  const introDur = opts.introPageDur;
  const monthDur = opts.monthDur;
  const padX = W * 0.036;
  const padY = H * 0.038;
  const tabW = W * 0.064;
  const tabH = H * 0.115;
  const folderW = W - padX * 2 - tabW * 1.95;
  const folderH = H - padY * 2;
  const stackStep = tabW * 0.16;

  // 右侧常驻 01-12月 粉色背条
  const stripX = W - padX - tabW * 0.88;
  g.save();
  C.roundRectPath(g, stripX, padY, tabW * 0.88, folderH, W * 0.02);
  g.fillStyle = '#F7DCE1';
  g.fill();
  drawVerticalLabel(g, '01 — 12 月 · ' + opts.yearText, stripX + tabW * 0.44, H * 0.5, Math.min(W, H) * 0.024, '#6B4249');
  g.restore();

  // 计算当前处于哪个页面（-1 = 封面，0..5 = pgList）
  let curStage = -1, stageLocal = 0, stageElapsed = 0, stageDur = coverDur;
  if (t < coverDur){
    curStage = -1; stageElapsed = t; stageDur = coverDur; stageLocal = C.clamp(t / coverDur, 0, 1);
  } else {
    let acc = coverDur;
    curStage = pgList.length - 1;
    for (let i = 0; i < pgList.length; i++){
      const d = pgList[i].kind === 'intro' ? introDur : monthDur * 3;
      if (t < acc + d || i === pgList.length - 1){
        curStage = i; stageElapsed = Math.max(0, t - acc); stageDur = d;
        stageLocal = C.clamp(stageElapsed / d, 0, 1);
        break;
      }
      acc += d;
    }
  }

  let activeVideoInfo = null;
  let coverSlide = curStage === -1
    ? (stageLocal > 0.72 ? C.easeInOutCubic((stageLocal - 0.72) / 0.28) : 0)
    : 1;

  // 从底层到顶层逆序绘制 6 页文件夹
  for (let pi = pgList.length - 1; pi >= 0; pi--){
    const pg = pgList[pi];
    let slideOut = 0;
    if (curStage > pi) slideOut = 1;
    else if (curStage === pi && pi < pgList.length - 1){
      const turnDur = Math.min(0.65, stageDur * 0.16);
      if (stageElapsed > stageDur - turnDur){
        slideOut = C.easeInOutCubic((stageElapsed - (stageDur - turnDur)) / turnDur);
      }
    }
    if (slideOut >= 0.999) continue;

    const baseX = padX + (pi + 1) * stackStep;
    const drawX = baseX - slideOut * (W * 0.25);
    const tabTop = 0.13 + pi * 0.135;

    // 3D 书页铰链翻开透视
    const flipAngle = slideOut * (Math.PI * 0.49);
    const scaleX3d = Math.max(0.02, Math.cos(flipAngle));
    const skewY3d = -Math.sin(flipAngle) * 0.14;

    g.save();
    g.translate(drawX, padY + folderH * 0.5);
    g.transform(scaleX3d, skewY3d, 0, 1, 0, 0);
    g.translate(-drawX, -(padY + folderH * 0.5));

    const tabBox = drawFolderShape(g, drawX, padY, folderW, folderH, tabTop, tabH, tabW, pg.color, 0.25);
    drawVerticalLabel(g, pg.tab, tabBox.tabX + tabBox.tabW * 0.48, tabBox.tabY + tabBox.tabH * 0.5, Math.min(W, H) * 0.021, pg.ink);

    if (curStage >= pi - 1){
      if (pg.kind === 'intro'){
        // 开场 2 页：纯粹的上下两段照片/视频手账页
        const pair = drawTwoUpPolaroids(g, pg, drawX, padY, folderW, folderH, W, H, stageLocal);
        if (curStage === pi && pair.length) activeVideoInfo = { key: `intro-${pi}`, clips: pair };
      } else {
        // 四季书签页：先短暂展示 0.85s 季度书签双格，然后按 3 个月份拼接（每月 4-5s！）
        const folderPreviewDur = Math.min(0.9, monthDur * 0.24);
        if (curStage !== pi || stageElapsed < folderPreviewDur || pg.clips.length === 0){
          const pair = drawTwoUpPolaroids(g, pg, drawX, padY, folderW, folderH, W, H, stageLocal);
          if (curStage === pi && pair.length) activeVideoInfo = { key: `qpair-${pi}`, clips: pair };
        } else {
          // 按月份拼接播放：每个月占 monthDur（4~5s）
          const mIdx = Math.min(2, Math.floor(stageElapsed / monthDur));
          const mLocal = C.clamp((stageElapsed - mIdx * monthDur) / monthDur, 0, 1);
          const monthLabel = (pg.monthNames && pg.monthNames[mIdx]) || `${mIdx + 1}月`;
          const clip = pg.clips[mIdx % pg.clips.length];
          activeVideoInfo = { key: `q-${pi}-m-${mIdx}`, clip };

          const leftBarW = W * 0.084;
          const zoom = 1.01 + mLocal * 0.035;
          // 月份切换柔和淡入
          const mFade = C.easeOutCubic(C.clamp(mLocal / 0.12, 0, 1));
          g.save();
          C.drawCoverIn(g, clip.el, leftBarW, 0, W - leftBarW, H, zoom);
          if (mFade < 1 && mIdx > 0){
            const prevClip = pg.clips[(mIdx - 1) % pg.clips.length];
            g.globalAlpha = 1 - mFade;
            C.drawCoverIn(g, prevClip.el, leftBarW, 0, W - leftBarW, H, 1.04);
            g.globalAlpha = 1;
          }

          // 顶部暗角 + 左上角清晰月份与章节标题
          const topGrad = g.createLinearGradient(0, 0, 0, H * 0.24);
          topGrad.addColorStop(0, 'rgba(0,0,0,0.52)');
          topGrad.addColorStop(1, 'transparent');
          g.fillStyle = topGrad;
          g.fillRect(leftBarW, 0, W - leftBarW, H * 0.24);

          g.fillStyle = '#ffffff';
          g.font = `800 ${Math.round(Math.min(W, H) * 0.052)}px "PingFang SC", sans-serif`;
          g.textAlign = 'left';
          g.textBaseline = 'top';
          g.fillText(`${monthLabel}  ${pg.title}`, leftBarW + W * 0.045, H * 0.052);

          // 月份进度小胶囊（1月 / 2月 / 3月）
          const pillY = H * 0.118;
          (pg.monthNames || ['1月','2月','3月']).forEach((mn, mi) => {
            const px = leftBarW + W * 0.045 + mi * Math.min(W, H) * 0.11;
            const pw = Math.min(W, H) * 0.095, ph = Math.min(W, H) * 0.034;
            g.fillStyle = mi === mIdx ? pg.color : 'rgba(255,255,255,0.22)';
            C.roundRectPath(g, px, pillY, pw, ph, ph / 2);
            g.fill();
            g.fillStyle = mi === mIdx ? pg.ink : 'rgba(255,255,255,0.88)';
            g.font = `700 ${Math.round(ph * 0.56)}px "PingFang SC", sans-serif`;
            g.textAlign = 'center';
            g.textBaseline = 'middle';
            g.fillText(mn, px + pw / 2, pillY + ph / 2);
          });

          // 左侧常驻彩色书签条
          g.fillStyle = pg.color;
          g.fillRect(0, 0, leftBarW, H);
          g.fillStyle = '#F4D5D8';
          g.fillRect(0, 0, leftBarW * 0.34, H);
          drawVerticalLabel(g, `${pg.tab} · ${monthLabel}`, leftBarW * 0.67, H * 0.5, Math.min(W, H) * 0.025, pg.ink);
          g.restore();
        }
      }
    }

    if (slideOut > 0.02){
      g.fillStyle = `rgba(0,0,0,${(slideOut * 0.28).toFixed(3)})`;
      g.fillRect(drawX, padY, folderW, folderH);
    }
    g.restore();
  }

  // 最顶层：粉色 2026 手账封面
  if (coverSlide < 0.999){
    const drawX = padX - coverSlide * (W * 0.22);
    const cAngle = coverSlide * (Math.PI * 0.49);
    g.save();
    g.translate(drawX, padY + folderH * 0.5);
    g.transform(Math.max(0.02, Math.cos(cAngle)), -Math.sin(cAngle) * 0.14, 0, 1, 0, 0);
    g.translate(-drawX, -(padY + folderH * 0.5));
    const tabBox = drawFolderShape(g, drawX, padY, folderW, folderH, 0.06, tabH, tabW, opts.coverColor, 0.3);
    drawVerticalLabel(g, 'Preview', tabBox.tabX + tabBox.tabW * 0.48, tabBox.tabY + tabBox.tabH * 0.5, Math.min(W, H) * 0.021, '#6F494D');

    const ix = drawX + folderW * 0.09;
    const iy = padY + folderH * 0.08;
    g.save();
    g.fillStyle = '#5E3C2C';
    g.font = `900 ${Math.round(Math.min(folderW * 0.28, folderH * 0.14))}px "Arial Rounded MT Bold", "PingFang SC", sans-serif`;
    g.textAlign = 'left'; g.textBaseline = 'top';
    g.fillText(opts.yearText, ix, iy);

    const subLines = (opts.coverSub || '').split('\n');
    g.font = `500 ${Math.round(Math.min(W, H) * 0.024)}px Georgia, "PingFang SC", serif`;
    g.fillStyle = '#7C5A54';
    subLines.forEach((ln, idx) => g.fillText(ln, ix, iy + Math.min(folderW * 0.29, folderH * 0.155) + idx * Math.min(W, H) * 0.036));

    const listY = iy + folderH * 0.29;
    pgList.forEach((pg, idx) => {
      const ly = listY + idx * folderH * 0.084;
      g.fillStyle = pg.color;
      C.roundRectPath(g, ix, ly, folderW * 0.80, folderH * 0.068, 9);
      g.fill();
      g.fillStyle = pg.ink;
      g.font = `700 ${Math.round(Math.min(W, H) * 0.025)}px "PingFang SC", sans-serif`;
      g.fillText(`${pg.tab}  ${pg.months}`, ix + 14, ly + folderH * 0.014);
      g.font = `500 ${Math.round(Math.min(W, H) * 0.019)}px "PingFang SC", sans-serif`;
      g.globalAlpha = 0.78;
      g.fillText(`${pg.title} · ${pg.clips.length} 段素材`, ix + 14, ly + folderH * 0.041);
      g.globalAlpha = 1;
    });
    g.restore();
    g.restore();
  }

  return activeVideoInfo;
}

function buildHTML(){
  return `
  <aside class="col left">
    <div class="colhead">
      <span>序页 + 四季书签 <span class="cnt" data-el="slotCnt">0 段</span></span>
      <div class="headActs">
        <button class="mini accentMini" data-el="btnLoadDemo">演示素材</button>
        <button class="mini danger" data-el="btnClearAll">清空</button>
      </div>
    </div>
    <div class="quarterTabs" data-el="quarterTabs">
      ${pages.map((q, i) => `
        <button class="qTab ${i===0?'active':''}" data-qi="${i}">
          <span class="qDot" style="background:${q.color}"></span>
          <span>${q.tab}</span>
          <span class="qSub" data-qcnt="${i}">0 段</span>
        </button>`).join('')}
    </div>
    <div class="slots" data-el="slots"></div>
    <div class="leftFoot">
      <div style="display:flex;gap:6px">
        <button class="pickbtn" style="flex:1" data-el="btnAlbum">＋ 传当前页视频/图</button>
        <button class="mini goldMini" style="padding:0 11px;border-radius:9px" data-el="btnBgmLeft">🎵 传音乐</button>
      </div>
      <div class="dz" data-el="dz">
        <b>拖入照片、视频或背景音乐</b>
        <span>序页放上下 2 段；四季按 3 个月份拼接，拖入 MP3 自动卡点</span>
      </div>
    </div>
  </aside>

  <section class="col mid">
    <div class="stage" data-el="stage">
      <div class="stageToolbar">
        <button class="stagePillBtn" data-el="btnJumpCover">封面</button>
        <button class="stagePillBtn" data-el="btnJumpP0">序页1</button>
        <button class="stagePillBtn" data-el="btnJumpP1">序页2</button>
        <button class="stagePillBtn" data-el="btnJumpP2">Q1春</button>
        <button class="stagePillBtn" data-el="btnJumpP3">Q2夏</button>
        <button class="stagePillBtn" data-el="btnJumpP4">Q3秋</button>
        <button class="stagePillBtn" data-el="btnJumpP5">Q4冬</button>
      </div>
      <canvas class="stageCv" data-el="cv" width="1080" height="1920"></canvas>
      <div class="stageBeat" data-el="stageBeat"><span class="beatLamp" data-el="studioLamp"></span><span data-el="stageBeatTxt">序页+四季月度书签</span></div>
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
      <span class="tc" data-el="tc">0.0s / 63.2s</span>
      <button class="accent" data-el="btnExport">导出手账视频</button>
    </div>
    <div class="statusbar" data-el="status">
      <span data-el="statusText">就绪 · 2 页开场上下双格 + 四季按 12 个月份拼接（每月 4.5s）</span>
      <span data-el="statusRight" style="font-variant-numeric:tabular-nums">1080×1920</span>
    </div>
  </section>

  <aside class="col right">
    <div class="sect">
      <h2><span>当前书签页设置</span></h2>
      <div class="field">
        <label>书签标签</label>
        <div class="ctl"><input class="txtInput" data-el="pQTab" value="序页 1"></div>
      </div>
      <div class="field">
        <label>副标 / 月份</label>
        <div class="ctl"><input class="txtInput" data-el="pQMonths" value="OPENING 01"></div>
      </div>
      <div class="field">
        <label>章节标题</label>
        <div class="ctl"><input class="txtInput" data-el="pQTitle" value="年度开篇 · 上下双格"></div>
      </div>
      <div class="field">
        <label>文件夹纸张色</label>
        <div class="ctl" style="align-items:center">
          <input type="color" data-el="pQColor" value="#F5E1DC">
          <span style="font-size:11px;color:var(--dim)" data-el="vQColor">#F5E1DC</span>
        </div>
      </div>
    </div>

    <div class="sect">
      <h2><span>月份时长与封面设置</span></h2>
      <div class="slider-field">
        <div class="top"><label>每个月份展示时长（建议 4~5s）</label><span class="val" data-el="vMonthDur">4.5s / 月</span></div>
        <input type="range" data-el="pMonthDur" min="3.0" max="6.0" step="0.1" value="4.5">
      </div>
      <div class="slider-field">
        <div class="top"><label>开场序页单页时长</label><span class="val" data-el="vIntroDur">3.6s / 页</span></div>
        <input type="range" data-el="pIntroDur" min="2.0" max="6.0" step="0.1" value="3.6">
      </div>
      <div class="field">
        <label>封面年份</label>
        <div class="ctl"><input class="txtInput" data-el="pYearText" value="2026"></div>
      </div>
      <div style="margin-top:7px">
        <label style="font-size:12px;color:#bcc4d1;display:block;margin-bottom:4px">封面手写寄语</label>
        <textarea class="areaInput" data-el="pCoverSub" rows="2" style="min-height:50px"></textarea>
      </div>
    </div>

    <div class="sect">
      <h2>
        <span>背景音乐与自动卡点</span>
        <button class="mini goldMini" data-el="btnBgm">🎵 上传音乐 / 视频</button>
      </h2>
      <div class="field">
        <label>上传音频自动卡点对齐乐句</label>
        <label class="switch"><input type="checkbox" data-el="pAutoBeat" checked><span></span></label>
      </div>
      <div class="field">
        <label>内置治愈 BGM</label>
        <div class="ctl"><select data-el="pSynthTrack">
          <option value="dreamy105" selected>手账温暖 · 105 BPM</option>
          <option value="chill96">胶片慢摇 · 96 BPM</option>
          <option value="retro120">复古律动 · 120 BPM</option>
          <option value="none">关闭内置音乐</option>
        </select></div>
      </div>
      <div class="bgm hidden" data-el="bgmBox">
        <span class="nm" data-el="bgmName">-</span>
        <button data-el="btnAudition" style="color:#9eb6ff">试听</button>
        <button data-el="bgmClear">移除</button>
      </div>
      <div class="waveWrap hidden" data-el="waveWrap" title="左右拖动对齐起播点"><canvas data-el="waveCv" width="310" height="54"></canvas></div>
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
            <option value="9:16" selected>9:16 抖音/小红书全屏</option>
            <option value="3:4">3:4 手账比例</option>
            <option value="3:2">3:2 横版纪念册</option>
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

function renderQuarterUI(){
  el('quarterTabs').querySelectorAll('.qTab').forEach((btn, i) => {
    btn.classList.toggle('active', i === activePage);
    btn.querySelector('.qDot').style.background = pages[i].color;
    const sub = btn.querySelector(`[data-qcnt="${i}"]`);
    if (sub) sub.textContent = `${pages[i].clips.length} 段`;
  });
  const q = pages[activePage];
  el('pQTab').value = q.tab;
  el('pQMonths').value = q.months;
  el('pQTitle').value = q.title;
  el('pQColor').value = q.color;
  el('vQColor').textContent = q.color.toUpperCase();

  const box = el('slots'); box.innerHTML = '';
  const total = Math.max(q.kind === 'intro' ? 2 : 3, q.clips.length + 1);
  for (let i = 0; i < total; i++){
    const s = q.clips[i];
    const d = document.createElement('div');
    d.className = 'slot' + (s ? ' filled' : '');
    const slotLabel = q.kind === 'intro'
      ? (i === 0 ? '上方画面' : (i === 1 ? '下方画面' : `备用 ${i+1}`))
      : ((q.monthNames && q.monthNames[i]) || `片段 ${i+1}`);
    if (s){
      d.innerHTML = `<div class="snum">${slotLabel}</div>${s.thumb ? `<img src="${s.thumb}" alt="">` : ''}<div class="sdel">×</div><div class="sdur">${s.type==='video'?'视频':'照片'}</div>`;
    } else {
      d.innerHTML = `<div class="snum">${slotLabel}</div><div class="plus">+</div><div class="emptyTip">${q.tab} 添加</div>`;
    }
    box.appendChild(d);
    d.addEventListener('click', e => {
      if (e.target.classList.contains('sdel')){
        e.stopPropagation(); C.disposeMediaItem(q.clips[i]); q.clips.splice(i, 1);
        renderQuarterUI(); updateTop(); drawStatic(); return;
      }
      if (!s) fileInput.click();
    });
  }
  el('slotCnt').textContent = `${totalClipCount()} 段`;
}

function updateTop(){
  const T = totalDur();
  if (root.classList.contains('active')){
    document.getElementById('topinfo').textContent = `四季书签 · 2 序页 + 12 月 · 总 ${C.fmt(T)}`;
  }
  el('tc').textContent = `${C.fmt(playTime)} / ${C.fmt(T)}`;
  el('statusRight').textContent = `${SIZE.W}×${SIZE.H}`;
  el('btnExport').disabled = !C.canRecordCanvas(cv);
  const ticks = el('ticks'); ticks.innerHTML = '';
  for (let i = 0; i < pages.length; i++){
    const sec = pageStartTime(i);
    const sp = document.createElement('span');
    sp.style.left = ((sec / T) * 100).toFixed(2) + '%';
    if (i === 2) sp.style.background = '#ffe600';
    ticks.appendChild(sp);
  }
  if (bgmBuffer) C.drawWaveform(el('waveCv'), bgmBuffer, P.bgmOffset, T, P.bpm);
}

function drawStatic(){
  applySize();
  drawBookmarkScene(ctx, pages, SIZE.W, SIZE.H, playTime, P);
}

function loadDemoAssets(silent){
  pages.forEach(q => { q.clips.forEach(C.disposeMediaItem); q.clips = []; });
  const scenes = window.DemoAssets.getScenes();
  // 序页1、序页2 各放上下 2 段实拍
  [0, 1].forEach(pi => {
    const sA = scenes[(pi * 2) % scenes.length], sB = scenes[(pi * 2 + 1) % scenes.length];
    pages[pi].clips.push({ id: ++seq, type: 'image', name: sA.name, el: sA.canvas, thumb: sA.thumb, dur: 0, inPoint: 0 });
    pages[pi].clips.push({ id: ++seq, type: 'image', name: sB.name, el: sB.canvas, thumb: sB.thumb, dur: 0, inPoint: 0 });
  });
  // Q1~Q4 每季度放 3 段对应 3 个月份
  for (let qi = 0; qi < 4; qi++){
    for (let mi = 0; mi < 3; mi++){
      const sc = scenes[(qi * 2 + mi) % scenes.length];
      pages[2 + qi].clips.push({ id: ++seq, type: 'image', name: sc.name, el: sc.canvas, thumb: sc.thumb, dur: 0, inPoint: 0 });
    }
  }
  activePage = 0;
  playTime = pageStartTime(0) + 0.5;
  renderQuarterUI(); applySize(); updateTop(); drawStatic();
  if (!silent){ setStatus('已载入 2 页开场双格 + 12 个月份演示素材，点「预览」体验', 'ok'); C.toast('已载入序页 + 四季月度书签素材', 'ok'); }
}

async function addFiles(fileList){
  const files = Array.from(fileList).filter(f => f.type.startsWith('video/') || f.type.startsWith('image/') || /\.(jpe?g|png|webp|mp4|mov|webm)$/i.test(f.name||''));
  if (!files.length) return;
  const q = pages[activePage];
  setStatus(`正在导入到 ${q.tab}…`, 'busy');
  for (const f of files){
    try { const m = await C.loadMediaFile(f); q.clips.push(Object.assign(m, { id: ++seq })); }
    catch(e){ C.toast('读取失败：' + f.name, 'err'); }
  }
  playTime = pageStartTime(activePage) + 0.6;
  renderQuarterUI(); updateTop(); drawStatic();
  setStatus(`已导入到 ${q.tab}（共 ${q.clips.length} 段）`, 'ok');
}

async function startPlayback(record){
  if (mode !== 'idle') return;
  C.stopAllAudio();
  mode = record ? 'recording' : 'playing';
  if (record) root.querySelector('.col.right').classList.add('locked');
  el('btnPlay').textContent = record ? '导出中' : '停止';
  el('btnPlay').disabled = record;
  el('btnExport').disabled = true;

  try {
    lastVideoKey = '';
    for (const q of pages){
      for (const s of q.clips){
        if (s.type === 'video'){ s.el.pause(); await C.seekTo(s.el, s.inPoint); await C.waitFrame(s.el); }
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
        if (blob.size){ C.showExportVideoModal(blob, mime, `四季书签_${P.yearText}`); setStatus('导出成功', 'ok'); }
      };
    }

    drawBookmarkScene(ctx, pages, SIZE.W, SIZE.H, 0, P);
    await new Promise(r => requestAnimationFrame(r));
    if (bgmBuffer) C.playBuffer(bgmBuffer, P.bgmOffset, null, true, recDest);
    else if (P.synthTrack !== 'none') C.startSynth(P.synthTrack, P.bpm, recDest);

    if (record){ recorder.start(1000); setStatus('正在导出四季书签视频…', 'busy'); }
    else setStatus('四季书签预览中…', 'busy');

    startTs = performance.now(); playTime = 0;
    rafId = requestAnimationFrame(loop);
  } catch(e){ setStatus('出错：' + e.message, 'err'); cleanup(); }
}

function loop(){
  if (mode === 'idle') return;
  const T = totalDur(), t = (performance.now() - startTs) / 1000;
  playTime = Math.min(t, T);
  const vInfo = drawBookmarkScene(ctx, pages, SIZE.W, SIZE.H, playTime, P);
  if (vInfo && vInfo.key !== lastVideoKey){
    lastVideoKey = vInfo.key;
    C.flashLamp(el('studioLamp'));
    const listToPlay = vInfo.clips || (vInfo.clip ? [vInfo.clip] : []);
    listToPlay.forEach(cl => {
      if (cl && cl.type === 'video'){
        try { cl.el.currentTime = cl.inPoint || 0; cl.el.loop = true; const pr = cl.el.play(); if (pr && pr.catch) pr.catch(()=>{}); } catch(e){}
      }
    });
  }
  const pct = T > 0 ? Math.min(100, (playTime / T) * 100) : 0;
  el('bar').style.width = pct.toFixed(2) + '%'; el('barThumb').style.left = pct.toFixed(2) + '%';
  el('tc').textContent = `${C.fmt(playTime)} / ${C.fmt(T)}`;
  if (t >= T){ stop(); return; }
  rafId = requestAnimationFrame(loop);
}

function stop(){
  if (mode === 'idle'){ C.stopAllAudio(); return; }
  if (rafId){ cancelAnimationFrame(rafId); rafId = null; }
  C.stopAllAudio();
  pages.forEach(q => q.clips.forEach(s => { if (s.type === 'video'){ try { s.el.pause(); } catch(e){} } }));
  if (mode === 'recording' && recorder && recorder.state !== 'inactive'){
    try { recorder.stop(); } catch(e){} setStatus('正在封装视频…', 'busy');
  } else { cleanup(); setStatus('就绪'); drawStatic(); }
}

function cleanup(){
  mode = 'idle';
  root.querySelector('.col.right').classList.remove('locked');
  el('btnPlay').textContent = '预览';
  el('btnPlay').disabled = false;
  el('btnExport').disabled = !C.canRecordCanvas(cv);
}

function mount(container){
  if (mounted) return;
  mounted = true; root = container;
  root.innerHTML = buildHTML();
  cv = el('cv'); ctx = cv.getContext('2d', { alpha: false });
  el('pCoverSub').value = P.coverSub;

  fileInput = document.createElement('input');
  fileInput.type = 'file'; fileInput.accept = 'video/*,image/*'; fileInput.multiple = true;
  fileInput.style.display = 'none'; root.appendChild(fileInput);
  fileInput.addEventListener('change', e => { addFiles(e.target.files); fileInput.value = ''; });

  const bgmInput = document.createElement('input');
  bgmInput.type = 'file'; bgmInput.accept = 'audio/*,video/*';
  bgmInput.style.display = 'none'; root.appendChild(bgmInput);
  async function loadBgmFile(f){
    if (!f) return;
    setStatus('正在解码背景音乐并自动卡点对齐乐句…', 'busy');
    try {
      bgmBuffer = await C.decodeAudioFile(f);
      const res = C.analyzeAudioBpmAndOffset(bgmBuffer);
      P.bgmOffset = res.startOffset; P.bpm = res.bpm;
      if (P.autoBeatSync){
        // 自动将每月时长对齐到 4~5s 区间内最接近的 4拍(小节)整数倍
        const barDur = (60 / res.bpm) * 4;
        const barsForMonth = Math.max(1, Math.round(4.5 / barDur));
        P.monthDur = C.clamp(Number((barsForMonth * barDur).toFixed(2)), 3.2, 5.8);
        const barsForIntro = Math.max(1, Math.round(3.6 / barDur));
        P.introPageDur = C.clamp(Number((barsForIntro * barDur).toFixed(2)), 2.2, 5.5);
        el('pMonthDur').value = P.monthDur; el('vMonthDur').textContent = P.monthDur.toFixed(2) + 's / 月';
        el('pIntroDur').value = P.introPageDur; el('vIntroDur').textContent = P.introPageDur.toFixed(2) + 's / 页';
      }
      bgmName = f.name; el('bgmName').textContent = f.name;
      el('bgmBox').classList.remove('hidden');
      el('waveWrap').classList.remove('hidden');
      el('bgmOffWrap').classList.remove('hidden');
      el('pBgmOff').max = Math.max(1, bgmBuffer.duration - 1).toFixed(2);
      el('pBgmOff').value = P.bgmOffset.toFixed(2);
      el('vBgmOff').textContent = P.bgmOffset.toFixed(2) + 's';
      updateTop();
      setStatus(`已自动卡点：${res.bpm} BPM · 每月 ${P.monthDur.toFixed(2)}s`, 'ok');
      C.toast(`已自动卡点对齐 ${res.bpm} BPM（每月 ${P.monthDur.toFixed(2)}s）`, 'ok');
    } catch(err){ C.toast('音频解析失败', 'err'); }
  }
  bgmInput.addEventListener('change', e => { const f = e.target.files[0]; bgmInput.value = ''; loadBgmFile(f); });

  el('quarterTabs').querySelectorAll('.qTab').forEach(btn => btn.addEventListener('click', () => {
    activePage = parseInt(btn.dataset.qi, 10);
    playTime = pageStartTime(activePage) + 0.5;
    renderQuarterUI(); drawStatic();
  }));

  el('btnJumpCover').addEventListener('click', () => { playTime = 0.2; drawStatic(); });
  [0,1,2,3,4,5].forEach(i => el('btnJumpP' + i).addEventListener('click', () => {
    activePage = i;
    playTime = pageStartTime(i) + (i >= 2 ? 1.2 : 0.5);
    renderQuarterUI(); drawStatic();
  }));

  el('btnAlbum').addEventListener('click', () => fileInput.click());
  el('dz').addEventListener('click', () => fileInput.click());
  el('btnBgm').addEventListener('click', () => bgmInput.click());
  el('btnBgmLeft').addEventListener('click', () => bgmInput.click());
  el('btnLoadDemo').addEventListener('click', () => loadDemoAssets(false));
  el('btnClearAll').addEventListener('click', () => {
    pages.forEach(q => { q.clips.forEach(C.disposeMediaItem); q.clips=[]; });
    renderQuarterUI(); updateTop(); drawStatic();
  });

  el('btnAudition').addEventListener('click', () => {
    if (!bgmBuffer) return;
    if (auditionObj){ C.stopAllAudio(); auditionObj=null; el('btnAudition').textContent='试听'; return; }
    auditionObj = C.playBuffer(bgmBuffer, P.bgmOffset, 4, false);
    el('btnAudition').textContent = '停止';
    auditionObj.src.onended = () => { auditionObj=null; el('btnAudition').textContent='试听'; };
  });
  el('bgmClear').addEventListener('click', () => {
    C.stopAllAudio(); bgmBuffer=null; P.bgmOffset=0;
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

  el('pQTab').addEventListener('input', e => { pages[activePage].tab = e.target.value; renderQuarterUI(); drawStatic(); });
  el('pQMonths').addEventListener('input', e => { pages[activePage].months = e.target.value; drawStatic(); });
  el('pQTitle').addEventListener('input', e => { pages[activePage].title = e.target.value; drawStatic(); });
  el('pQColor').addEventListener('input', e => { pages[activePage].color = e.target.value; el('vQColor').textContent = e.target.value.toUpperCase(); renderQuarterUI(); drawStatic(); });
  el('pYearText').addEventListener('input', e => { P.yearText = e.target.value || '2026'; drawStatic(); });
  el('pCoverSub').addEventListener('input', e => { P.coverSub = e.target.value; drawStatic(); });
  el('pMonthDur').addEventListener('input', e => { P.monthDur = parseFloat(e.target.value); el('vMonthDur').textContent = P.monthDur.toFixed(1)+'s / 月'; updateTop(); });
  el('pIntroDur').addEventListener('input', e => { P.introPageDur = parseFloat(e.target.value); el('vIntroDur').textContent = P.introPageDur.toFixed(1)+'s / 页'; updateTop(); });
  el('pAutoBeat').addEventListener('change', e => { P.autoBeatSync = e.target.checked; });
  el('pSynthTrack').addEventListener('change', e => { P.synthTrack = e.target.value; });
  el('pRatio').addEventListener('change', e => { P.ratio = e.target.value; applySize(); updateTop(); drawStatic(); });
  el('pBase').addEventListener('change', e => { P.base = parseInt(e.target.value,10); applySize(); updateTop(); drawStatic(); });

  const wrap = el('timelineWrap'); let scrubbing = false;
  function seekEv(e){
    if (mode === 'recording') return;
    if (mode === 'playing') stop();
    const r = wrap.getBoundingClientRect();
    const pct = C.clamp(((e.touches ? e.touches[0].clientX : e.clientX) - r.left) / r.width, 0, 1);
    const T = totalDur(); playTime = pct * T;
    el('bar').style.width = (pct*100).toFixed(2)+'%'; el('barThumb').style.left = (pct*100).toFixed(2)+'%';
    el('tc').textContent = `${C.fmt(playTime)} / ${C.fmt(T)}`;
    drawStatic();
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

  applySize(); renderQuarterUI(); updateTop(); drawStatic();
}

function renderHomePreview(g, W, H, t){
  const scenes = window.DemoAssets.getScenes();
  const demoPages = PAGES_DEFAULT.map((pg, idx) => Object.assign({}, pg, {
    clips: pg.kind === 'intro'
      ? [{ el: scenes[(idx*2)%scenes.length].canvas }, { el: scenes[(idx*2+1)%scenes.length].canvas }]
      : [{ el: scenes[(idx)%scenes.length].canvas }, { el: scenes[(idx+2)%scenes.length].canvas }, { el: scenes[(idx+4)%scenes.length].canvas }]
  }));
  const cycle = 2.0 + 2 * 2.4 + 4 * 4.5;
  drawBookmarkScene(g, demoPages, W, H, t % cycle, {
    yearText: '2026', coverSub: '2026 is coming to an end.\nThis is my summary.',
    coverColor: '#F4D5D8', coverDur: 2.0, introPageDur: 2.4, monthDur: 1.5
  });
}

window.TplBookmark = {
  mount,
  activate(){ applySize(); updateTop(); drawStatic(); },
  deactivate(){ stop(); },
  togglePlay(){ if (mode === 'playing') stop(); else if (mode === 'idle') startPlayback(false); },
  loadDemo(){ loadDemoAssets(false); },
  renderHomePreview
};
})();
