(function(){
'use strict';

const C = window.StudioCore;

const SLOTS_DEFAULT = [
  { id: 's0', label: 'january - february', short: 'jan - feb', frames: [] },
  { id: 's1', label: 'march - april',      short: 'mar - apr', frames: [] },
  { id: 's2', label: 'may - june',         short: 'may - june', frames: [] },
  { id: 's3', label: 'july - august',      short: 'july - aug', frames: [] },
  { id: 's4', label: 'september - october',short: 'sept - oct', frames: [] },
  { id: 's5', label: 'november - december',short: 'nov - dec', frames: [] }
];

const THEMES = {
  white: { bg: '#FFFFFF', ink: '#262626', sub: '#3A3A3A', overlay: '#FFFFFF' },
  cream: { bg: '#F7F3EB', ink: '#2C251E', sub: '#52463A', overlay: '#FFFFFF' },
  dark:  { bg: '#0E1015', ink: '#F0F2F7', sub: '#9DA6B8', overlay: '#FFFFFF' }
};

const P = {
  headerLeft: 'bittersweet',
  yearText: '2026',
  headerRight: 'memories of',
  theme: 'white',
  framesPerVideo: 5,     // 每段上传视频自动抽取 5 帧用于定格快闪
  slotDur: 2.0,          // 每个双月章节时长（6 * 2.0 + 1.14 = 13.14s 贴合原片原声！）
  endHoldDur: 1.14,      // 末尾 6 格完整展示停顿
  flashCount: 6,         // 每个双月放大弹出时快闪定格次数
  ratio: '9:16',
  base: 1080,
  bitrate: 14,
  synthTrack: 'retro120',
  bgmOffset: 0,
  bpm: 120
};

let slots = SLOTS_DEFAULT.map(s => Object.assign({}, s, { frames: [] }));
let activeSlotIdx = 0; // 0..5
let root, cv, ctx, fileInput;
let SIZE = { W: 1080, H: 1920 };
let mode = 'idle', rafId = null, startTs = 0, playTime = 0, lastFlashKey = '';
let recorder = null, chunks = [], recMime = '';
let bgmBuffer = null, bgmName = '', auditionObj = null;
let defaultBgmRaw = null, userClearedDefaultBgm = false;
let mounted = false, seq = 0;

function el(name){ return root.querySelector(`[data-el="${name}"]`); }
function setStatus(msg, kind){ el('statusText').textContent = msg; el('status').className = 'statusbar' + (kind ? ' ' + kind : ''); }
function totalFrameCount(){ return slots.reduce((acc, s) => acc + s.frames.length, 0); }
function totalDur(){ return slots.length * P.slotDur + P.endHoldDur; }
function applySize(){
  SIZE = C.calcSize(P.ratio, P.base);
  if (cv.width !== SIZE.W || cv.height !== SIZE.H){ cv.width = SIZE.W; cv.height = SIZE.H; }
}

/* 从上传视频自动抽取 N 帧静态画布用于定格闪切 */
async function extractVideoFrames(file, count){
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.src = url; v.muted = true; v.playsInline = true; v.preload = 'auto';
  v.style.cssText = 'position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0';
  document.getElementById('mediahost').appendChild(v);
  try {
    if (v.readyState < 1) await C.once(v, 'loadedmetadata');
    if (!v.duration || !isFinite(v.duration)) await C.once(v, 'loadeddata').catch(()=>{});
    const dur = isFinite(v.duration) ? v.duration : 0;
    if (!dur) throw new Error('无法读取视频时长');
    const n = Math.max(2, Math.min(8, count || 5));
    const sw = v.videoWidth || 1080, sh = v.videoHeight || 1920;
    const sc = Math.min(1, 1080 / Math.max(sw, sh));
    const fw = Math.max(2, Math.round(sw * sc)), fh = Math.max(2, Math.round(sh * sc));
    const out = [];
    for (let i = 0; i < n; i++){
      const t = dur * (0.06 + (i / Math.max(1, n - 1)) * 0.86);
      await C.seekTo(v, Math.min(dur - 0.05, t));
      await C.waitFrame(v);
      const fc = document.createElement('canvas');
      fc.width = fw; fc.height = fh;
      fc.getContext('2d').drawImage(v, 0, 0, fw, fh);
      out.push({ id: ++seq, type: 'video-frame', name: `${file.name} #${i+1}`, el: fc, thumb: C.grabThumb(fc, 160) });
    }
    return out;
  } finally {
    try { v.pause(); v.remove(); URL.revokeObjectURL(url); } catch(e){}
  }
}

/* 计算 2×3 极简网格每个双月格子的精确坐标（1:1 复刻原视频留白比例） */
function getGridRects(W, H){
  const isPortrait = H >= W;
  const padX = W * 0.075;
  const colGap = W * 0.068;
  const cellW = (W - padX * 2 - colGap) / 2;
  const cellH = isPortrait ? cellW * 0.78 : Math.min(H * 0.21, cellW * 0.65);
  const startY = isPortrait ? H * 0.218 : H * 0.20;
  const rowGap = isPortrait ? H * 0.088 : H * 0.065;
  const rects = [];
  for (let r = 0; r < 3; r++){
    for (let c = 0; c < 2; c++){
      rects.push({
        x: padX + c * (cellW + colGap),
        y: startY + r * (cellH + rowGap),
        w: cellW,
        h: cellH,
        row: r,
        col: c
      });
    }
  }
  return rects;
}

/* 计算每个双月放大弹出时的超大定格画面位置（还原原片左右错落遮盖构图） */
function getPopRect(slotIdx, W, H, gridRect){
  const popW = Math.min(W * 0.78, W - W * 0.08);
  const popH = Math.min(H * 0.34, popW * 0.80);
  // 左侧格子偏左弹出，右侧格子偏右弹出（复刻 frame_01 / frame_03 / frame_05 / frame_09 / frame_11）
  let px;
  if (slotIdx === 0) px = W * 0.03;
  else if (slotIdx % 2 === 1) px = W - popW - W * 0.04;
  else px = W * 0.05;
  const py = C.clamp(gridRect.y + gridRect.h * 0.5 - popH * 0.42, H * 0.20, H - popH - H * 0.12);
  return { x: px, y: py, w: popW, h: popH };
}

/* 核心渲染：1:1 复刻「bittersweet / 2026 / memories of」纯白 2×3 网格定格弹出拼贴 */
function drawEditorialCollage(g, slotList, W, H, t, opts){
  const th = THEMES[opts.theme] || THEMES.white;
  g.fillStyle = th.bg;
  g.fillRect(0, 0, W, H);

  const rects = getGridRects(W, H);
  const monoFont = `${Math.round(Math.min(W, H) * 0.0255)}px "Courier New", "SF Mono", Consolas, "PingFang SC", monospace`;
  const smallMono = `${Math.round(Math.min(W, H) * 0.0215)}px "Courier New", "SF Mono", Consolas, "PingFang SC", monospace`;

  // 1. 顶部错落打字机风格标题：bittersweet / 2026 / memories of
  g.save();
  g.fillStyle = th.ink;
  g.font = monoFont;
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillText(opts.headerLeft || 'bittersweet', W * 0.075, H * 0.135);
  g.textAlign = 'center';
  g.fillText(opts.yearText || '2026', W * 0.415, H * 0.168);
  g.textAlign = 'right';
  g.fillText(opts.headerRight || 'memories of', W * 0.875, H * 0.148);
  g.restore();

  // 2. 先画出全部 6 个双月的打字机小标题（原片一开始 6 组月份标题都在白纸上）
  g.save();
  g.fillStyle = th.sub;
  g.font = smallMono;
  g.textAlign = 'left';
  g.textBaseline = 'bottom';
  slotList.forEach((sl, i) => {
    const r = rects[i];
    if (r) g.fillText(sl.label, r.x, r.y - Math.max(8, H * 0.007));
  });
  g.restore();

  // 计算当前处于第几个双月章节（0..5，或 6 = 末尾全部 6 格完整展示）
  const slotDur = Math.max(0.8, opts.slotDur || 2.0);
  const totalSlotsT = slotList.length * slotDur;
  const activeIdx = t < totalSlotsT ? Math.floor(t / slotDur) : slotList.length;
  const localT = t < totalSlotsT ? (t - activeIdx * slotDur) : 0;
  const localP = C.clamp(localT / slotDur, 0, 1);

  // 3. 绘制所有已经“收进格子”的双月照片（索引 < activeIdx）
  for (let i = 0; i < Math.min(activeIdx, slotList.length); i++){
    const sl = slotList[i];
    const r = rects[i];
    if (sl.frames.length > 0){
      // 定格落位后展示该双月的最后一张代表帧（与原片一致）
      const coverFrame = sl.frames[sl.frames.length - 1];
      C.drawCoverIn(g, coverFrame.el, r.x, r.y, r.w, r.h, 1.0);
    }
  }

  // 4. 绘制当前正在“放大定格快闪”的活跃双月（activeIdx）
  let flashKey = '';
  if (activeIdx >= 0 && activeIdx < slotList.length){
    const sl = slotList[activeIdx];
    const gridR = rects[activeIdx];
    const popR = getPopRect(activeIdx, W, H, gridR);

    if (sl.frames.length > 0){
      // 前 88%：大幅弹出 + 按节拍离散抽帧快闪；后 12%：干脆收进 2×3 格子！
      const shrinkStart = 0.88;
      const shrinkP = localP > shrinkStart ? C.easeInOutCubic((localP - shrinkStart) / (1 - shrinkStart)) : 0;
      const dx = C.lerp(popR.x, gridR.x, shrinkP);
      const dy = C.lerp(popR.y, gridR.y, shrinkP);
      const dw = C.lerp(popR.w, gridR.w, shrinkP);
      const dh = C.lerp(popR.h, gridR.h, shrinkP);

      const nFlash = Math.max(2, opts.flashCount || 6);
      const fStep = Math.min(nFlash - 1, Math.floor((localP / shrinkStart) * nFlash));
      const frameObj = shrinkP > 0.1
        ? sl.frames[sl.frames.length - 1]
        : sl.frames[fStep % sl.frames.length];
      flashKey = `${activeIdx}-${fStep}`;

      C.drawCoverIn(g, frameObj.el, dx, dy, dw, dh, 1.0);

      // 居中极简白色短月份文字（如 jan - feb / mar - apr / may - june），随收缩淡出
      if (shrinkP < 0.55){
        const txtAlpha = 1 - shrinkP / 0.55;
        g.save();
        g.globalAlpha = txtAlpha * 0.96;
        g.fillStyle = th.overlay;
        g.shadowColor = 'rgba(0,0,0,0.35)';
        g.shadowBlur = 10;
        g.font = `400 ${Math.round(Math.min(W, H) * 0.048)}px -apple-system, BlinkMacSystemFont, "Helvetica Neue", "Noto Sans SC", sans-serif`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(sl.short || sl.label, dx + dw / 2, dy + dh / 2);
        g.restore();
      }
    } else {
      // 当前槽位无素材时的轻微虚线框提示
      g.save();
      g.strokeStyle = 'rgba(120,128,140,0.35)';
      g.setLineDash([8, 6]);
      g.lineWidth = 2;
      g.strokeRect(gridR.x, gridR.y, gridR.w, gridR.h);
      g.restore();
    }
  }

  return flashKey;
}

function buildHTML(){
  return `
  <aside class="col left">
    <div class="colhead">
      <span>双月定格拼贴（6 组） <span class="cnt" data-el="slotCnt">0 帧</span></span>
      <div class="headActs">
        <button class="mini accentMini" data-el="btnLoadDemo">演示素材</button>
        <button class="mini danger" data-el="btnClearAll">清空</button>
      </div>
    </div>
    <div class="quarterTabs" data-el="slotTabs">
      ${slots.map((s, i) => `
        <button class="qTab ${i===0?'active':''}" data-si="${i}">
          <span>${s.short}</span>
          <span class="qSub" data-scnt="${i}">0 帧</span>
        </button>`).join('')}
    </div>
    <div class="slots" data-el="slots"></div>
    <div class="leftFoot">
      <div style="display:flex;gap:6px">
        <button class="pickbtn" style="flex:1" data-el="btnAlbum">＋ 传本双月视频(抽帧)/照片</button>
        <button class="mini goldMini" style="padding:0 11px;border-radius:9px" data-el="btnBgmLeft">🎵 换音乐</button>
      </div>
      <div class="dz" data-el="dz">
        <b>拖入视频、照片或音频</b>
        <span>视频自动抽取多帧做定格闪切，默认已内置参考原片原声！</span>
      </div>
    </div>
  </aside>

  <section class="col mid">
    <div class="stage" data-el="stage">
      <div class="stageToolbar">
        <button class="stagePillBtn" data-el="btnJump0">1-2月</button>
        <button class="stagePillBtn" data-el="btnJump1">3-4月</button>
        <button class="stagePillBtn" data-el="btnJump2">5-6月</button>
        <button class="stagePillBtn" data-el="btnJump3">7-8月</button>
        <button class="stagePillBtn" data-el="btnJump4">9-10月</button>
        <button class="stagePillBtn" data-el="btnJump5">11-12月</button>
        <button class="stagePillBtn gold" data-el="btnJumpEnd">完整6格</button>
      </div>
      <canvas class="stageCv" data-el="cv" width="1080" height="1920"></canvas>
      <div class="stageBeat" data-el="stageBeat"><span class="beatLamp" data-el="studioLamp"></span><span data-el="stageBeatTxt">原片同款 · 13.1s</span></div>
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
      <span class="tc" data-el="tc">0.0s / 13.1s</span>
      <button class="accent" data-el="btnExport">导出拼贴视频</button>
    </div>
    <div class="statusbar" data-el="status">
      <span data-el="statusText">就绪 · 默认已内置原片同款配乐，点「演示素材」+「预览」即可体验</span>
      <span data-el="statusRight" style="font-variant-numeric:tabular-nums">1080×1920</span>
    </div>
  </section>

  <aside class="col right">
    <div class="sect">
      <h2><span>顶部杂志文案与底色（原片同款）</span></h2>
      <div class="field">
        <label>左上文字</label>
        <div class="ctl"><input class="txtInput" data-el="pHeaderLeft" value="bittersweet"></div>
      </div>
      <div class="field">
        <label>中间年份</label>
        <div class="ctl"><input class="txtInput" data-el="pYearText" value="2026"></div>
      </div>
      <div class="field">
        <label>右上文字</label>
        <div class="ctl"><input class="txtInput" data-el="pHeaderRight" value="memories of"></div>
      </div>
      <div class="field">
        <label>页面底色</label>
        <div class="ctl"><select data-el="pTheme">
          <option value="white" selected>纯白极简杂志（原片默认）</option>
          <option value="cream">奶白手账纸</option>
          <option value="dark">暗调胶片底</option>
        </select></div>
      </div>
    </div>

    <div class="sect">
      <h2><span>当前双月标签与抽帧节奏</span></h2>
      <div class="field">
        <label>网格小标题</label>
        <div class="ctl"><input class="txtInput" data-el="pSlotLabel" value="january - february"></div>
      </div>
      <div class="field">
        <label>放大居中短标</label>
        <div class="ctl"><input class="txtInput" data-el="pSlotShort" value="jan - feb"></div>
      </div>
      <div class="slider-field" style="margin-top:8px">
        <div class="top"><label>每段视频自动抽取帧数</label><span class="val" data-el="vExtractN">5 帧 / 视频</span></div>
        <input type="range" data-el="pExtractN" min="2" max="8" step="1" value="5">
      </div>
      <div class="slider-field">
        <div class="top"><label>每组双月闪切次数</label><span class="val" data-el="vFlashN">6 次定格</span></div>
        <input type="range" data-el="pFlashN" min="2" max="10" step="1" value="6">
      </div>
      <div class="slider-field">
        <div class="top"><label>每组双月时长（默认对齐原声）</label><span class="val" data-el="vSlotDur">2.00s / 组</span></div>
        <input type="range" data-el="pSlotDur" min="1.2" max="3.5" step="0.05" value="2.0">
      </div>
    </div>

    <div class="sect">
      <h2>
        <span>默认原声与音乐卡点</span>
        <button class="mini goldMini" data-el="btnBgm">🎵 替换音乐 / 视频</button>
      </h2>
      <div class="bgm hidden" data-el="bgmBox">
        <span class="nm" data-el="bgmName">默认拼贴原声.mp3</span>
        <button data-el="btnAudition" style="color:#9eb6ff">试听</button>
        <button data-el="bgmClear">移除</button>
      </div>
      <div class="waveWrap hidden" data-el="waveWrap" title="左右拖动对齐重拍"><canvas data-el="waveCv" width="310" height="54"></canvas></div>
      <div class="slider-field hidden" data-el="bgmOffWrap" style="margin-top:7px">
        <div class="top"><label>起播点（对齐重拍）</label><span class="val" data-el="vBgmOff">0.00s</span></div>
        <input type="range" data-el="pBgmOff" min="0" max="60" step="0.05" value="0">
      </div>
      <div class="field" style="margin-top:8px">
        <label>备用内置合成乐</label>
        <div class="ctl"><select data-el="pSynthTrack">
          <option value="retro120" selected>复古律动 · 120 BPM</option>
          <option value="dreamy105">手账温暖 · 105 BPM</option>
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
            <option value="9:16" selected>9:16 原片竖屏</option>
            <option value="3:4">3:4 小红书画报</option>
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

function renderSlotUI(){
  el('slotTabs').querySelectorAll('.qTab').forEach((btn, i) => {
    btn.classList.toggle('active', i === activeSlotIdx);
    const sub = btn.querySelector(`[data-scnt="${i}"]`);
    if (sub) sub.textContent = `${slots[i].frames.length} 帧`;
  });
  const sl = slots[activeSlotIdx];
  el('pSlotLabel').value = sl.label;
  el('pSlotShort').value = sl.short;

  const box = el('slots'); box.innerHTML = '';
  const total = Math.max(4, sl.frames.length + 1);
  for (let i = 0; i < total; i++){
    const f = sl.frames[i];
    const d = document.createElement('div');
    d.className = 'slot' + (f ? ' filled' : '');
    if (f){
      d.innerHTML = `<div class="snum">${C.pad2(i+1)}</div>${f.thumb ? `<img src="${f.thumb}" alt="">` : ''}<div class="sdel">×</div><div class="sdur">${f.type==='video-frame'?'抽帧':'照片'}</div>`;
    } else {
      d.innerHTML = `<div class="snum">${C.pad2(i+1)}</div><div class="plus">+</div><div class="emptyTip">${sl.short} 添加</div>`;
    }
    box.appendChild(d);
    d.addEventListener('click', e => {
      if (e.target.classList.contains('sdel')){ e.stopPropagation(); sl.frames.splice(i,1); renderSlotUI(); updateTop(); drawStatic(); return; }
      if (!f) fileInput.click();
    });
  }
  el('slotCnt').textContent = `${totalFrameCount()} 帧`;
}

function updateTop(){
  const T = totalDur();
  if (root.classList.contains('active')){
    document.getElementById('topinfo').textContent = `2026 碎片拼贴 · ${totalFrameCount()} 帧 · 总 ${C.fmt(T)}`;
  }
  el('tc').textContent = `${C.fmt(playTime)} / ${C.fmt(T)}`;
  el('statusRight').textContent = `${SIZE.W}×${SIZE.H}`;
  el('stageBeatTxt').textContent = `原片同款 · ${P.flashCount}帧快闪 · ${C.fmt(T)}`;
  el('btnExport').disabled = !C.canRecordCanvas(cv);
  const ticks = el('ticks'); ticks.innerHTML = '';
  for (let i = 1; i <= slots.length; i++){
    const sp = document.createElement('span');
    sp.style.left = (((i * P.slotDur) / T) * 100).toFixed(2) + '%';
    if (i === slots.length) sp.style.background = '#ffe600';
    ticks.appendChild(sp);
  }
  if (bgmBuffer) C.drawWaveform(el('waveCv'), bgmBuffer, P.bgmOffset, T, P.bpm);
}

function drawStatic(){
  applySize();
  drawEditorialCollage(ctx, slots, SIZE.W, SIZE.H, playTime, P);
}

function loadDemoAssets(silent){
  const scenes = window.DemoAssets.getScenes();
  slots.forEach((sl, si) => {
    sl.frames = [];
    // 每个双月塞入 4 张轮换演示帧，模拟视频抽帧 + 照片快闪，最后一张为该格封面
    for (let k = 0; k < 4; k++){
      const sc = scenes[(si + k * 2) % scenes.length];
      sl.frames.push({ id: ++seq, type: k < 3 ? 'video-frame' : 'image', name: sc.name, el: sc.canvas, thumb: sc.thumb });
    }
  });
  activeSlotIdx = 0;
  playTime = 0.6;
  renderSlotUI(); applySize(); updateTop(); drawStatic();
  if (!silent){ setStatus('已载入 6 组双月演示帧 + 原片默认原声，点「预览」体验', 'ok'); C.toast('已载入 2026 拼贴演示素材', 'ok'); }
}

async function addFiles(fileList){
  const files = Array.from(fileList).filter(f => f.type.startsWith('video/') || f.type.startsWith('image/') || /\.(jpe?g|png|webp|mp4|mov|webm)$/i.test(f.name||''));
  if (!files.length) return;
  const sl = slots[activeSlotIdx];
  setStatus(`正在导入到「${sl.short}」（视频将自动抽取 ${P.framesPerVideo} 帧）…`, 'busy');
  for (const f of files){
    const isVid = f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(f.name||'');
    try {
      if (isVid){
        const extracted = await extractVideoFrames(f, P.framesPerVideo);
        extracted.forEach(item => sl.frames.push(item));
      } else {
        const m = await C.loadMediaFile(f);
        sl.frames.push({ id: ++seq, type: 'image', name: f.name, el: m.el, thumb: m.thumb });
      }
    } catch(e){ C.toast('读取失败：' + f.name, 'err'); }
  }
  playTime = activeSlotIdx * P.slotDur + 0.5;
  renderSlotUI(); updateTop(); drawStatic();
  setStatus(`「${sl.short}」已有 ${sl.frames.length} 帧定格素材`, 'ok');
}

async function ensureDefaultBgmDecoded(){
  if (bgmBuffer || userClearedDefaultBgm) return;
  try {
    if (!defaultBgmRaw){
      const resp = await fetch('assets/audio/collage-default.mp3');
      if (!resp.ok) return;
      defaultBgmRaw = await resp.arrayBuffer();
    }
    const ac = C.ensureAudioCtx();
    bgmBuffer = await ac.decodeAudioData(defaultBgmRaw.slice(0));
    const res = C.analyzeAudioBpmAndOffset(bgmBuffer);
    P.bgmOffset = 0;
    P.bpm = res.bpm;
    if (mounted){
      bgmName = '原片默认拼贴原声.mp3（已对齐 13.1s）';
      el('bgmName').textContent = bgmName;
      el('bgmBox').classList.remove('hidden');
      el('waveWrap').classList.remove('hidden');
      el('bgmOffWrap').classList.remove('hidden');
      el('pBgmOff').max = Math.max(1, bgmBuffer.duration - 0.5).toFixed(2);
      el('pBgmOff').value = '0.00';
      el('vBgmOff').textContent = '0.00s';
      updateTop();
    }
  } catch(e){}
}

async function startPlayback(record){
  if (mode !== 'idle') return;
  if (totalFrameCount() === 0) loadDemoAssets(true);
  C.stopAllAudio();
  mode = record ? 'recording' : 'playing';
  if (record) root.querySelector('.col.right').classList.add('locked');
  el('btnPlay').textContent = record ? '导出中' : '停止';
  el('btnPlay').disabled = record;
  el('btnExport').disabled = true;

  try {
    await ensureDefaultBgmDecoded();
    applySize(); lastFlashKey = '';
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
        if (blob.size){ C.showExportVideoModal(blob, mime, `2026碎片拼贴_${P.yearText}`); setStatus('导出成功', 'ok'); }
      };
    }

    drawEditorialCollage(ctx, slots, SIZE.W, SIZE.H, 0, P);
    await new Promise(r => requestAnimationFrame(r));
    if (bgmBuffer) C.playBuffer(bgmBuffer, P.bgmOffset, null, true, recDest);
    else if (P.synthTrack !== 'none') C.startSynth(P.synthTrack, P.bpm, recDest);

    if (record){ recorder.start(1000); setStatus('正在导出 2026 碎片拼贴定格视频（含原声）…', 'busy'); }
    else setStatus('定格拼贴预览中…', 'busy');

    startTs = performance.now(); playTime = 0;
    rafId = requestAnimationFrame(loop);
  } catch(e){ setStatus('出错：' + e.message, 'err'); cleanup(); }
}

function loop(){
  if (mode === 'idle') return;
  const T = totalDur(), t = (performance.now() - startTs) / 1000;
  playTime = Math.min(t, T);
  const fk = drawEditorialCollage(ctx, slots, SIZE.W, SIZE.H, playTime, P);
  if (fk && fk !== lastFlashKey){ lastFlashKey = fk; C.flashLamp(el('studioLamp')); }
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

  fileInput = document.createElement('input');
  fileInput.type = 'file'; fileInput.accept = 'video/*,image/*'; fileInput.multiple = true;
  fileInput.style.display = 'none'; root.appendChild(fileInput);
  fileInput.addEventListener('change', e => { addFiles(e.target.files); fileInput.value = ''; });

  const bgmInput = document.createElement('input');
  bgmInput.type = 'file'; bgmInput.accept = 'audio/*,video/*';
  bgmInput.style.display = 'none'; root.appendChild(bgmInput);
  async function loadBgmFile(f){
    if (!f) return;
    setStatus('正在解码音乐并自动识拍卡点…', 'busy');
    try {
      bgmBuffer = await C.decodeAudioFile(f);
      const res = C.analyzeAudioBpmAndOffset(bgmBuffer);
      P.bpm = res.bpm; P.bgmOffset = res.startOffset;
      // 自动对齐每组双月时长为 4 拍的整数倍
      const bar = (60 / res.bpm) * 4;
      P.slotDur = C.clamp(Number(bar.toFixed(2)), 1.4, 3.2);
      el('pSlotDur').value = P.slotDur; el('vSlotDur').textContent = P.slotDur.toFixed(2) + 's / 组';
      bgmName = f.name; el('bgmName').textContent = f.name;
      el('bgmBox').classList.remove('hidden');
      el('waveWrap').classList.remove('hidden');
      el('bgmOffWrap').classList.remove('hidden');
      el('pBgmOff').max = Math.max(1, bgmBuffer.duration - 1).toFixed(2);
      el('pBgmOff').value = P.bgmOffset.toFixed(2);
      el('vBgmOff').textContent = P.bgmOffset.toFixed(2) + 's';
      updateTop();
      setStatus(`已自动卡点：${res.bpm} BPM · 每组 ${P.slotDur.toFixed(2)}s`, 'ok');
      C.toast(`已自动同步 ${res.bpm} BPM 节拍`, 'ok');
    } catch(err){ C.toast('音频解析失败', 'err'); }
  }
  bgmInput.addEventListener('change', e => { const f = e.target.files[0]; bgmInput.value = ''; loadBgmFile(f); });

  el('slotTabs').querySelectorAll('.qTab').forEach(btn => btn.addEventListener('click', () => {
    activeSlotIdx = parseInt(btn.dataset.si, 10);
    playTime = activeSlotIdx * P.slotDur + 0.5;
    renderSlotUI(); drawStatic();
  }));
  [0,1,2,3,4,5].forEach(i => el('btnJump' + i).addEventListener('click', () => {
    activeSlotIdx = i; playTime = i * P.slotDur + 0.5; renderSlotUI(); drawStatic();
  }));
  el('btnJumpEnd').addEventListener('click', () => { playTime = slots.length * P.slotDur + 0.3; drawStatic(); });

  el('btnAlbum').addEventListener('click', () => fileInput.click());
  el('dz').addEventListener('click', () => fileInput.click());
  el('btnBgm').addEventListener('click', () => bgmInput.click());
  el('btnBgmLeft').addEventListener('click', () => bgmInput.click());
  el('btnLoadDemo').addEventListener('click', () => loadDemoAssets(false));
  el('btnClearAll').addEventListener('click', () => { slots.forEach(s => { s.frames = []; }); renderSlotUI(); updateTop(); drawStatic(); });

  el('btnAudition').addEventListener('click', async () => {
    await ensureDefaultBgmDecoded();
    if (!bgmBuffer) return;
    if (auditionObj){ C.stopAllAudio(); auditionObj=null; el('btnAudition').textContent='试听'; return; }
    auditionObj = C.playBuffer(bgmBuffer, P.bgmOffset, 4.5, false);
    el('btnAudition').textContent = '停止';
    auditionObj.src.onended = () => { auditionObj=null; el('btnAudition').textContent='试听'; };
  });
  el('bgmClear').addEventListener('click', () => {
    C.stopAllAudio(); bgmBuffer=null; P.bgmOffset=0; userClearedDefaultBgm = true;
    el('bgmBox').classList.add('hidden'); el('waveWrap').classList.add('hidden'); el('bgmOffWrap').classList.add('hidden');
  });
  el('pBgmOff').addEventListener('input', e => { P.bgmOffset = parseFloat(e.target.value); el('vBgmOff').textContent = P.bgmOffset.toFixed(2)+'s'; updateTop(); });
  const waveWrap = el('waveWrap'); let wDrag = false, wStartX = 0, wStartOff = 0;
  waveWrap.addEventListener('mousedown', e => { if (!bgmBuffer) return; wDrag=true; wStartX=e.clientX; wStartOff=P.bgmOffset; });
  window.addEventListener('mousemove', e => {
    if (!wDrag || !bgmBuffer) return;
    P.bgmOffset = C.clamp(wStartOff - (e.clientX - wStartX) * 0.03, 0, Math.max(0, bgmBuffer.duration - 1));
    el('pBgmOff').value = P.bgmOffset.toFixed(2); el('vBgmOff').textContent = P.bgmOffset.toFixed(2)+'s'; updateTop();
  });
  window.addEventListener('mouseup', () => { wDrag=false; });

  el('pHeaderLeft').addEventListener('input', e => { P.headerLeft = e.target.value; drawStatic(); });
  el('pYearText').addEventListener('input', e => { P.yearText = e.target.value || '2026'; drawStatic(); });
  el('pHeaderRight').addEventListener('input', e => { P.headerRight = e.target.value; drawStatic(); });
  el('pTheme').addEventListener('change', e => { P.theme = e.target.value; drawStatic(); });
  el('pSlotLabel').addEventListener('input', e => { slots[activeSlotIdx].label = e.target.value; drawStatic(); });
  el('pSlotShort').addEventListener('input', e => { slots[activeSlotIdx].short = e.target.value; renderSlotUI(); drawStatic(); });
  el('pExtractN').addEventListener('input', e => { P.framesPerVideo = parseInt(e.target.value,10); el('vExtractN').textContent = `${P.framesPerVideo} 帧 / 视频`; });
  el('pFlashN').addEventListener('input', e => { P.flashCount = parseInt(e.target.value,10); el('vFlashN').textContent = `${P.flashCount} 次定格`; updateTop(); });
  el('pSlotDur').addEventListener('input', e => { P.slotDur = parseFloat(e.target.value); el('vSlotDur').textContent = P.slotDur.toFixed(2) + 's / 组'; updateTop(); });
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

  // 预拉取默认原片原声（点击预览/试听/导出时自动解码并混流）
  fetch('assets/audio/collage-default.mp3').then(r => r.ok ? r.arrayBuffer() : null).then(ab => {
    if (ab && !defaultBgmRaw){
      defaultBgmRaw = ab;
      if (!bgmBuffer && !userClearedDefaultBgm){
        el('bgmName').textContent = '原片默认拼贴原声.mp3（点预览/导出自动生效）';
        el('bgmBox').classList.remove('hidden');
      }
    }
  }).catch(() => {});

  // 首次进入自动加载 6 组双月演示帧，所见即所得
  loadDemoAssets(true);
}

function renderHomePreview(g, W, H, t){
  const scenes = window.DemoAssets.getScenes();
  const demoSlots = SLOTS_DEFAULT.map((sl, si) => Object.assign({}, sl, {
    frames: [0,1,2,3].map(k => ({ el: scenes[(si + k * 2) % scenes.length].canvas }))
  }));
  const cycle = 6 * 1.8 + 1.4;
  drawEditorialCollage(g, demoSlots, W, H, t % cycle, {
    headerLeft: 'bittersweet', yearText: '2026', headerRight: 'memories of',
    theme: 'white', slotDur: 1.8, flashCount: 5
  });
}

window.TplCollage = {
  mount,
  activate(){ applySize(); updateTop(); drawStatic(); },
  deactivate(){ stop(); },
  togglePlay(){ if (mode === 'playing') stop(); else if (mode === 'idle') startPlayback(false); },
  loadDemo(){ loadDemoAssets(false); },
  renderHomePreview
};
})();
