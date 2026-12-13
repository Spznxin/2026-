(function(){
'use strict';

const C = window.StudioCore;

const TEMPLATES = [
  {
    key: 'droste', num: '01', title: '无限套娃 · 定格顿挫卡点',
    tag: '8fps 离散定格 · 4 层递归 · 120 BPM 锁拍',
    desc: '严格 55% 抽帧拉远 + 45% 硬停顿，4 层世界空间递归画中画，画布直拖小窗避开人脸，上传音乐自动测 BPM 推荐 3 套卡点方案。',
    themeTop: 'rgba(68, 114, 255, 0.58)', themeMid: 'rgba(24, 42, 102, 0.72)', themeBot: '#090d1a',
    cvId: 'homeCvDroste', mod: () => window.TplDroste
  },
  {
    key: 'credits', num: '02', title: '2026 剧终剪辑 · 电影鸣谢片尾',
    tag: '2026 穿越开场 · 默认剧终原声 · 自由改鸣谢',
    desc: '超大 2021→2026 镂空数字滚动后直接放大穿越至底层画面，丝滑落位左侧 16:9 视窗 + 右侧电影级白色鸣谢名单匀速上滚。',
    themeTop: 'rgba(92, 106, 152, 0.44)', themeMid: 'rgba(26, 30, 44, 0.85)', themeBot: '#06070a',
    cvId: 'homeCvCredits', mod: () => window.TplCredits
  },
  {
    key: 'singlechar', num: '03', title: '单句时代 · 单字情绪卡点',
    tag: '智能配单字 · 思源 / 站酷 / 本机方正字库',
    desc: '上传照片或视频自动分析色调与留白匹配「逛。」「树。」「海。」等高质感单字，支持画布直拖定位与音乐自动卡点导出。',
    themeTop: 'rgba(52, 168, 112, 0.48)', themeMid: 'rgba(18, 52, 36, 0.82)', themeBot: '#08120d',
    cvId: 'homeCvSingleChar', mod: () => window.TplSingleChar
  },
  {
    key: 'bookmark', num: '04', title: '四季书签 · 手账翻页年鉴',
    tag: '2 页双格开场 · 12 月拼接 · 3D 铰链翻页',
    desc: '先用 2 页拍立得上下双格拉开序幕，再 3D 翻开春夏秋冬四季书签按 1–12 月拼接（每月 4.5s），上传音乐自动对齐乐句小节。',
    themeTop: 'rgba(196, 114, 134, 0.50)', themeMid: 'rgba(72, 34, 46, 0.84)', themeBot: '#160b0f',
    cvId: 'homeCvBookmark', mod: () => window.TplBookmark
  },
  {
    key: 'album', num: '05', title: '2026 专辑时刻 · 年度唱片架',
    tag: '搜歌配官方封面 · 3D 磁带 / CD / 黑胶',
    desc: '搜歌名或传本地歌曲自动联网匹配高清专辑封面与侧脊主题色，点击画布任意专辑弹出光盘播放回忆视频，支持导出高清海报与年度视频。',
    themeTop: 'rgba(128, 104, 240, 0.62)', themeMid: 'rgba(48, 34, 112, 0.84)', themeBot: '#110d24',
    cvId: 'homeCvAlbum', mod: () => window.TplAlbum
  },
  {
    key: 'collage', num: '06', title: '2026 碎片拼贴 · 抽帧定格动画',
    tag: '2×3 纯白极简 · 视频自动抽帧 · 原片配乐',
    desc: '纯白杂志风 bittersweet 2026 双月 2×3 网格，每组双月先放大定格快闪抽帧再干脆收进格子，自带原片 13.1s 同款原声。',
    themeTop: 'rgba(218, 116, 84, 0.54)', themeMid: 'rgba(84, 40, 28, 0.84)', themeBot: '#180c08',
    cvId: 'homeCvCollage', mod: () => window.TplCollage
  },
  {
    key: 'calendar', num: '07', title: 'IG 月度照片日历 · OCTOBER 卡点',
    tag: 'NEW · 4:3 空镜底图 · 19 格踩点 · LATELY 结尾',
    desc: '1:1 复刻 IG 爆款照片月度日历！全屏空镜铺满日期网格，照片随原片轻快鼓点陆续跳入格子，结尾定格 OCTOBER, LATELY. 落款。',
    themeTop: 'rgba(98, 152, 206, 0.54)', themeMid: 'rgba(28, 48, 76, 0.84)', themeBot: '#0a121d',
    cvId: 'homeCvCalendar', mod: () => window.TplCalendar
  }
];

const ROUTES = {
  home:       { viewId: 'viewHome',       mod: null },
  droste:     { viewId: 'viewDroste',     mod: () => window.TplDroste },
  credits:    { viewId: 'viewCredits',    mod: () => window.TplCredits },
  singlechar: { viewId: 'viewSingleChar', mod: () => window.TplSingleChar },
  bookmark:   { viewId: 'viewBookmark',   mod: () => window.TplBookmark },
  album:      { viewId: 'viewAlbum',      mod: () => window.TplAlbum },
  collage:    { viewId: 'viewCollage',    mod: () => window.TplCollage },
  calendar:   { viewId: 'viewCalendar',   mod: () => window.TplCalendar }
};

let currentRoute = 'home';
let homeRAF = null, homeStart = 0;

/* ========== Ponpon-Mania 3D 弧面弹簧轮播物理状态 ========== */
const N = TEMPLATES.length;
let arcTarget = N - 1; // 默认聚焦最新上架的 07 月度日历
let arcPos = N - 1;
let arcVel = 0;
let lastActiveIdx = -1;
let isDragging = false, dragStartX = 0, dragStartPos = 0, dragMoved = false;

const homeEl = document.getElementById('viewHome');
const arcStage = document.getElementById('arcStage');
const arcCards = Array.from(document.querySelectorAll('.arcCard'));
const arcDotsBox = document.getElementById('arcDots');

function modWrap(v, n){ return ((v % n) + n) % n; }
function shortestDiff(idx, pos, n){
  let d = modWrap(idx - pos, n);
  if (d > n / 2) d -= n;
  return d;
}

function syncActiveDock(idx){
  if (idx === lastActiveIdx) return;
  lastActiveIdx = idx;
  const tpl = TEMPLATES[idx];
  if (!tpl) return;

  // 整页主题色丝滑渐变
  homeEl.style.setProperty('--theme-top', tpl.themeTop);
  homeEl.style.setProperty('--theme-mid', tpl.themeMid);
  homeEl.style.setProperty('--theme-bot', tpl.themeBot);

  document.getElementById('arcDockIdx').textContent = `${tpl.num} / 0${N}`;
  document.getElementById('arcDockTag').textContent = tpl.tag;
  document.getElementById('arcDockTitle').textContent = tpl.title;
  document.getElementById('arcDockDesc').textContent = tpl.desc;

  arcDotsBox.querySelectorAll('.arcDot').forEach((d, i) => d.classList.toggle('active', i === idx));
  arcCards.forEach((c, i) => c.classList.toggle('isCenter', i === idx));
}

function updateArcLayout(){
  if (!isDragging){
    // 弹簧物理平滑趋近目标位置
    const force = (arcTarget - arcPos) * 0.13;
    arcVel = (arcVel + force) * 0.76;
    arcPos += arcVel;
    if (Math.abs(arcTarget - arcPos) < 0.0008 && Math.abs(arcVel) < 0.0008){
      arcPos = arcTarget; arcVel = 0;
    }
  }

  const stageW = arcStage ? arcStage.clientWidth : 1200;
  const radiusX = Math.min(440, Math.max(250, stageW * 0.34));
  const activeIdx = modWrap(Math.round(arcPos), N);
  syncActiveDock(activeIdx);

  arcCards.forEach((card, i) => {
    const d = shortestDiff(i, arcPos, N);
    const absD = Math.abs(d);
    const angle = d * 0.62; // 弧面展开弧度
    const tx = Math.sin(angle) * radiusX * 1.15;
    const tz = (Math.cos(angle) - 1) * 340 + (absD < 0.5 ? (1 - absD * 2) * 110 : 0);
    const ty = Math.pow(absD, 1.5) * 16;
    const ry = -d * 26;
    const sc = Math.max(0.68, 1.04 - absD * 0.15);
    const op = Math.max(0.18, 1 - absD * 0.28);

    card.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, ${tz.toFixed(1)}px) rotateY(${ry.toFixed(2)}deg) scale(${sc.toFixed(3)})`;
    card.style.opacity = op.toFixed(3);
    card.style.zIndex = String(Math.round(100 - absD * 20));
  });
}

function stopHomeLoop(){
  if (homeRAF){ cancelAnimationFrame(homeRAF); homeRAF = null; }
}

function startHomeLoop(){
  stopHomeLoop();
  const previews = TEMPLATES.map(tpl => {
    const cv = document.getElementById(tpl.cvId);
    return { cv, ctx: cv ? cv.getContext('2d', { alpha: false }) : null, tpl };
  });

  homeStart = performance.now();
  function frame(){
    if (currentRoute !== 'home') return;
    updateArcLayout();
    const t = (performance.now() - homeStart) / 1000;
    const activeIdx = modWrap(Math.round(arcPos), N);
    previews.forEach((p, idx) => {
      if (!p.cv || !p.ctx) return;
      // 仅对视觉可见的前 3 张卡高帧率重绘，其余低频刷新更省电流畅
      const dist = Math.abs(shortestDiff(idx, activeIdx, N));
      if (dist <= 2.1){
        try { p.tpl.mod().renderHomePreview(p.ctx, p.cv.width, p.cv.height, t); } catch(e){}
      }
    });
    homeRAF = requestAnimationFrame(frame);
  }
  frame();
}

/* 构建分页圆点与网格总览 */
function initHomeControls(){
  arcDotsBox.innerHTML = '';
  const gridList = document.getElementById('homeGridList');
  gridList.innerHTML = '';

  TEMPLATES.forEach((tpl, i) => {
    const dot = document.createElement('button');
    dot.className = 'arcDot';
    dot.title = tpl.title;
    dot.addEventListener('click', () => {
      const diff = shortestDiff(i, arcPos, N);
      arcTarget = Math.round(arcPos + diff);
    });
    arcDotsBox.appendChild(dot);

    const gc = document.createElement('div');
    gc.className = 'gridQuickCard';
    gc.innerHTML = `
      <div class="gqTop"><span class="arcDockIdx">${tpl.num}</span><span class="arcDockTag">${tpl.tag}</span></div>
      <h4>${tpl.title}</h4>
      <p>${tpl.desc}</p>
      <div class="gqActs">
        <button class="bigbtn sm" data-open="${tpl.key}">进入创作台</button>
        <button class="secbtn sm" data-demo="${tpl.key}">载入演示</button>
      </div>`;
    gridList.appendChild(gc);
  });

  gridList.querySelectorAll('[data-open]').forEach(b => b.addEventListener('click', () => navigate(b.dataset.open, false)));
  gridList.querySelectorAll('[data-demo]').forEach(b => b.addEventListener('click', () => navigate(b.dataset.demo, true)));

  // 滚轮切换（带防抖步进）
  let wheelAcc = 0, wheelTimer = null;
  arcStage.addEventListener('wheel', e => {
    if (currentRoute !== 'home') return;
    e.preventDefault();
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    wheelAcc += delta;
    if (Math.abs(wheelAcc) > 48){
      arcTarget += wheelAcc > 0 ? 1 : -1;
      wheelAcc = 0;
    }
    clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => { wheelAcc = 0; }, 160);
  }, { passive: false });

  // 鼠标 / 触屏左右拖拽旋转
  arcStage.addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    isDragging = true; dragMoved = false;
    dragStartX = e.clientX; dragStartPos = arcPos; arcVel = 0;
    arcStage.classList.add('dragging');
  });
  window.addEventListener('pointermove', e => {
    if (!isDragging) return;
    const dx = e.clientX - dragStartX;
    if (Math.abs(dx) > 6) dragMoved = true;
    const stepPx = Math.max(220, arcStage.clientWidth * 0.24);
    const nextPos = dragStartPos - dx / stepPx;
    arcVel = (nextPos - arcPos) * 0.6;
    arcPos = nextPos;
    arcTarget = Math.round(arcPos);
  });
  window.addEventListener('pointerup', () => {
    if (!isDragging) return;
    isDragging = false;
    arcStage.classList.remove('dragging');
    arcTarget = Math.round(arcPos + arcVel * 2.4);
  });

  // 点击侧卡居中，点击居中卡直接载入演示体验
  arcCards.forEach((card, i) => {
    card.addEventListener('click', () => {
      if (dragMoved) return;
      const diff = shortestDiff(i, arcPos, N);
      if (Math.abs(diff) < 0.25){
        navigate(TEMPLATES[i].key, true);
      } else {
        arcTarget = Math.round(arcPos + diff);
      }
    });
  });

  document.getElementById('btnArcPrev').addEventListener('click', () => { arcTarget -= 1; });
  document.getElementById('btnArcNext').addEventListener('click', () => { arcTarget += 1; });
  document.getElementById('btnArcEnter').addEventListener('click', () => {
    const idx = modWrap(Math.round(arcTarget), N);
    navigate(TEMPLATES[idx].key, false);
  });
  document.getElementById('btnArcDemo').addEventListener('click', () => {
    const idx = modWrap(Math.round(arcTarget), N);
    navigate(TEMPLATES[idx].key, true);
  });

  const gridOverlay = document.getElementById('homeGridOverlay');
  const btnGrid = document.getElementById('btnToggleGrid');
  btnGrid.addEventListener('click', () => {
    const show = gridOverlay.classList.toggle('hidden');
    btnGrid.textContent = show ? '网格总览' : '返回 3D 轮播';
  });
}

function navigate(route, autoLoadDemo){
  if (!ROUTES[route]) route = 'home';
  const prev = ROUTES[currentRoute];
  if (prev && prev.mod && prev.mod().deactivate) prev.mod().deactivate();
  C.stopAllAudio();
  stopHomeLoop();

  // 关闭网格总览层
  const gridOverlay = document.getElementById('homeGridOverlay');
  if (gridOverlay) gridOverlay.classList.add('hidden');
  const btnGrid = document.getElementById('btnToggleGrid');
  if (btnGrid) btnGrid.textContent = '网格总览';

  currentRoute = route;
  Object.keys(ROUTES).forEach(k => {
    const el = document.getElementById(ROUTES[k].viewId);
    if (el) el.classList.toggle('active', k === route);
  });

  document.querySelectorAll('#navPills .navPill').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.route === route);
  });
  document.getElementById('btnBack').classList.toggle('hidden', route === 'home');

  if (route === 'home'){
    document.getElementById('topinfo').textContent = '7 套 2026 年终爆款模板 · 3D 弧面轮播';
    startHomeLoop();
  } else {
    const viewEl = document.getElementById(ROUTES[route].viewId);
    const mod = ROUTES[route].mod();
    mod.mount(viewEl);
    mod.activate();
    if (autoLoadDemo && mod.loadDemo) mod.loadDemo();
  }
}

document.getElementById('btnBack').addEventListener('click', () => navigate('home'));
document.getElementById('brandHome').addEventListener('click', () => navigate('home'));
document.querySelectorAll('#navPills .navPill').forEach(btn => {
  btn.addEventListener('click', () => navigate(btn.dataset.route, false));
});

document.getElementById('btnCopyShare').addEventListener('click', () => C.copyTextSafe(window.location.href));
document.getElementById('btnIbCopy').addEventListener('click', () => C.copyTextSafe(window.location.href));
document.getElementById('btnIbClose').addEventListener('click', () => document.getElementById('inappBanner').classList.add('hidden'));

document.getElementById('resClose').addEventListener('click', () => {
  const v = document.getElementById('resV');
  v.pause(); v.removeAttribute('src'); v.load();
  document.getElementById('resMask').classList.add('hidden');
});
document.getElementById('resMask').addEventListener('click', e => {
  if (e.target === document.getElementById('resMask')) document.getElementById('resClose').click();
});

document.addEventListener('keydown', e => {
  if (e.target.matches('input,select,textarea,summary')) return;
  if (currentRoute === 'home'){
    if (e.code === 'ArrowLeft'){ e.preventDefault(); arcTarget -= 1; }
    else if (e.code === 'ArrowRight'){ e.preventDefault(); arcTarget += 1; }
    return;
  }
  if (e.code === 'Space'){
    e.preventDefault();
    const mod = ROUTES[currentRoute].mod();
    if (mod && mod.togglePlay) mod.togglePlay();
  }
});

if (C.detectedInApp){
  document.getElementById('ibAppTag').textContent = C.detectedInApp.name + '内置浏览器';
  document.getElementById('inappBanner').classList.remove('hidden');
}

if (window.DemoAssets && window.DemoAssets.onPhotoLoaded){
  let refreshTimer = null;
  window.DemoAssets.onPhotoLoaded(() => {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      if (currentRoute !== 'home'){
        const mod = ROUTES[currentRoute] && ROUTES[currentRoute].mod();
        if (mod && mod.activate) mod.activate();
      }
    }, 80);
  });
}

initHomeControls();
navigate('home');
})();
