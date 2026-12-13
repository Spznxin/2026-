(function(){
'use strict';

const C = window.StudioCore;

const SWATCHES = ['#FFE853','#2BFF4D','#FFFFFF','#FF5E9C','#5BF2FF','#FF8A2B','#B9FF3B','#FF3B30'];
const CHAR_PRESETS = ['逛。','树。','海。','晚。','夜。','光。','行。','夏。','风。','慢。','见。','山。','猫。','暖。','雪。','晴。'];
const FONT_MAP = {
  // 免费可商用开源字体（思源 / 站酷 / 马善政，在线 + 本机思源双兜底）
  noto_hei:   '900 ${S}px "Noto Sans SC","Source Han Sans SC","PingFang SC","Microsoft YaHei",sans-serif',
  noto_thin:  '500 ${S}px "Noto Sans SC","Source Han Sans SC","PingFang SC",sans-serif',
  noto_serif: '900 ${S}px "Source Han Serif SC Heavy","Noto Serif SC","Songti SC",serif',
  zcool_hy:   '400 ${S}px "ZCOOL QingKe HuangYou","Noto Sans SC",sans-serif',
  zcool_xw:   '400 ${S}px "ZCOOL XiaoWei","Noto Serif SC",serif',
  mashanzheng:'400 ${S}px "Ma Shan Zheng","STKaiti","KaiTi",cursive',
  // 用户本机已安装方正设计师字体（Canvas 直接调用本地字体）
  fz_ruizheng:'700 ${S}px "FZRuiZhengHeiS-EB-GB","方正锐正黑简体_粗","方正锐正黑简体","Noto Sans SC",sans-serif',
  fz_shangku: '700 ${S}px "FZShangKuS-R-GB","方正尚酷简体","Noto Sans SC",sans-serif',
  fz_ruiyuan: '800 ${S}px "FZRuiZYJW_Da","方正锐正圆 简 ExtraBold","方正锐正圆","Noto Sans SC",sans-serif',
  fz_lanting: '700 ${S}px "FZLanTingHei-DB-GBK","方正兰亭中黑简体","方正兰亭黑简体","Noto Sans SC",sans-serif',
  fz_shuti:   '400 ${S}px "FZShuTi","方正舒体","STKaiti",cursive',
  fz_yaoti:   '400 ${S}px "FZYaoti","方正姚体","Noto Serif SC",serif'
};

const P = {
  bpm: 116,
  beatsPerSeg: 1,
  ratio: '3:4',
  base: 1080,
  bitrate: 14,
  synthTrack: 'retro120',
  bgmOffset: 0,
  punchZoom: true,
  shadowOn: true,
  fontKey: 'noto_hei'
};

let root, cv, ctx, fileInput;
let segs = [], SIZE = { W: 1080, H: 1440 };
let mode = 'idle', rafId = null, startTs = 0, playTime = 0, lastIdx = -1;
let recorder = null, chunks = [], recMime = '';
let bgmBuffer = null, bgmName = '', auditionObj = null;
let mounted = false, seq = 0, curIdx = -1;

function el(name){ return root.querySelector(`[data-el="${name}"]`); }
function setStatus(msg, kind){ el('statusText').textContent = msg; el('status').className = 'statusbar' + (kind ? ' ' + kind : ''); }
function segDur(){ return (60 / P.bpm) * P.beatsPerSeg; }
function totalDur(){ return segs.length * segDur(); }
function applySize(){
  SIZE = C.calcSize(P.ratio, P.base);
  if (cv.width !== SIZE.W || cv.height !== SIZE.H){ cv.width = SIZE.W; cv.height = SIZE.H; }
}

/* 智能单字匹配：结合文件名关键词 + 画布像素色相/明暗/低纹理留白区域分析 */
function smartMatchChar(sourceEl, filename, indexFallback){
  const name = (filename || '').toLowerCase();
  const kwRules = [
    { re: /逛|店|街|巷|咖啡|面包|cafe|shop|street/, ch: '逛。', color: '#FFE853' },
    { re: /树|林|森|叶|绿|tree|forest|park/, ch: '树。', color: '#2BFF4D' },
    { re: /海|湖|水|浪|岸|sea|ocean|beach|lake/, ch: '海。', color: '#5BF2FF' },
    { re: /晚|落日|夕阳|黄昏|日落|sunset|dusk/, ch: '晚。', color: '#FFE853' },
    { re: /夜|霓虹|灯|晚安|night|neon/, ch: '夜。', color: '#FF5E9C' },
    { re: /光|影|晴|太阳|sun|light/, ch: '光。', color: '#FFE853' },
    { re: /路|车|行|旅|铁|road|trip|train/, ch: '行。', color: '#FF8A2B' },
    { re: /山|峰|云|高原|mountain|hill/, ch: '山。', color: '#FFFFFF' },
    { re: /雪|冬|冰|snow|winter/, ch: '雪。', color: '#5BF2FF' },
    { re: /花|春|草|flower|spring/, ch: '春。', color: '#FF5E9C' },
    { re: /猫|狗|宠|cat|dog/, ch: '伴。', color: '#FFE853' },
    { re: /吃|食|面|餐|酒|food/, ch: '味。', color: '#FF8A2B' }
  ];

  // 像素色彩分析 & 找最干净的留白区域
  let avgR = 128, avgG = 128, avgB = 128, greenRatio = 0, blueRatio = 0, warmRatio = 0, darkRatio = 0;
  let bestX = 0.50, bestY = 0.50;
  try {
    const sc = document.createElement('canvas'); sc.width = 48; sc.height = 48;
    const sg = sc.getContext('2d');
    C.drawCoverIn(sg, sourceEl, 0, 0, 48, 48);
    const data = sg.getImageData(0, 0, 48, 48).data;
    const n = 48 * 48;
    let sumR = 0, sumG = 0, sumB = 0;
    for (let i = 0; i < data.length; i += 4){
      const r = data[i], g = data[i+1], b = data[i+2];
      sumR += r; sumG += g; sumB += b;
      const lum = 0.299*r + 0.587*g + 0.114*b;
      if (lum < 68) darkRatio++;
      if (g > r * 1.08 && g > b * 1.08 && g > 55) greenRatio++;
      if (b > r * 1.15 && b > g * 1.02 && b > 80) blueRatio++;
      if (r > b * 1.25 && r > 120) warmRatio++;
    }
    avgR = sumR / n; avgG = sumG / n; avgB = sumB / n;
    greenRatio /= n; blueRatio /= n; warmRatio /= n; darkRatio /= n;

    // 3x3 网格寻找视觉方差最小（最干净适合放字）的区域，优先中上/中央
    let bestScore = 1e9;
    const candidates = [
      [0.50, 0.48], [0.46, 0.54], [0.50, 0.36], [0.34, 0.50], [0.66, 0.50], [0.50, 0.66]
    ];
    candidates.forEach(([cx, cy]) => {
      const x0 = Math.max(0, Math.floor(cx * 48) - 6);
      const y0 = Math.max(0, Math.floor(cy * 48) - 6);
      let mean = 0, cnt = 0;
      const lums = [];
      for (let yy = y0; yy < Math.min(48, y0 + 12); yy++){
        for (let xx = x0; xx < Math.min(48, x0 + 12); xx++){
          const idx = (yy * 48 + xx) * 4;
          const lum = 0.299*data[idx] + 0.587*data[idx+1] + 0.114*data[idx+2];
          lums.push(lum); mean += lum; cnt++;
        }
      }
      mean /= Math.max(1, cnt);
      let variance = 0;
      lums.forEach(l => { variance += (l - mean) * (l - mean); });
      variance /= Math.max(1, cnt);
      if (variance < bestScore){ bestScore = variance; bestX = cx; bestY = cy; }
    });
  } catch(e){}

  for (const r of kwRules){
    if (r.re.test(name)) return { text: r.ch, color: r.color, x: bestX, y: bestY, size: 1.0 };
  }
  if (greenRatio > 0.14 && blueRatio > 0.12) return { text: '树。', color: '#2BFF4D', x: bestX, y: bestY, size: 1.0 };
  if (darkRatio > 0.52) return { text: '夜。', color: '#FFE853', x: bestX, y: bestY, size: 1.0 };
  if (warmRatio > 0.32 && darkRatio > 0.2) return { text: '晚。', color: '#FFE853', x: bestX, y: bestY, size: 1.0 };
  if (blueRatio > 0.28) return { text: '海。', color: '#5BF2FF', x: bestX, y: bestY, size: 1.0 };
  if (avgR + avgG + avgB > 450) return { text: '逛。', color: '#FFE853', x: bestX, y: bestY, size: 1.0 };

  const fallbackPool = [
    { text: '逛。', color: '#FFE853' }, { text: '风。', color: '#FFFFFF' },
    { text: '慢。', color: '#B9FF3B' }, { text: '光。', color: '#FFE853' },
    { text: '见。', color: '#FF8A2B' }, { text: '夏。', color: '#5BF2FF' }
  ];
  const pick = fallbackPool[(indexFallback || 0) % fallbackPool.length];
  return { text: pick.text, color: pick.color, x: bestX, y: bestY, size: 1.0 };
}

function drawSingleCharFrame(g, item, W, H, localProgress, opts, showHandles){
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
  if (!item) return;

  // 轻微卡点缩放呼吸（参考单句时代爆款节奏）
  let imgScale = 1.0;
  let txtScale = 1.0;
  if (opts.punchZoom && localProgress !== null){
    const punch = Math.exp(-localProgress * 7.5);
    imgScale = 1.0 + punch * 0.045 + localProgress * 0.025;
    txtScale = 1.0 + punch * 0.14;
  }
  C.drawCoverIn(g, item.el, 0, 0, W, H, imgScale);

  const tx = item.x * W;
  const ty = item.y * H;
  const basePx = Math.round(Math.min(W, H) * 0.145 * (item.size || 1.0));
  const text = item.text || '逛。';
  const fontTpl = FONT_MAP[item.fontKey || opts.fontKey] || FONT_MAP.noto_hei;

  g.save();
  g.translate(tx, ty);
  g.scale(txtScale, txtScale);
  g.font = fontTpl.replace('${S}', String(basePx));
  g.textAlign = 'center';
  g.textBaseline = 'middle';

  if (opts.shadowOn){
    g.shadowColor = 'rgba(0,0,0,0.45)';
    g.shadowBlur = Math.max(8, basePx * 0.16);
    g.shadowOffsetX = 0;
    g.shadowOffsetY = Math.max(2, basePx * 0.03);
  }
  g.fillStyle = item.color || '#FFE853';

  if (item.vertical){
    const chars = Array.from(text);
    const step = basePx * 1.05;
    const startY = -((chars.length - 1) * step) / 2;
    chars.forEach((ch, idx) => g.fillText(ch, 0, startY + idx * step));
  } else {
    g.fillText(text, 0, 0);
  }
  g.restore();

  if (showHandles){
    const bw = Math.max(basePx * (item.vertical ? 1.2 : Math.max(1.3, text.length * 0.85)), basePx * 1.1);
    const bh = Math.max(basePx * (item.vertical ? Math.max(1.3, text.length * 1.05) : 1.2), basePx * 1.1);
    g.save();
    g.strokeStyle = 'rgba(118,155,255,0.9)';
    g.lineWidth = Math.max(2, W * 0.0028);
    g.setLineDash([8, 6]);
    g.strokeRect(tx - bw/2, ty - bh/2, bw, bh);
    g.restore();
  }
}

function buildHTML(){
  return `
  <aside class="col left">
    <div class="colhead">
      <span>单字照片 / 视频 <span class="cnt" data-el="slotCnt">0 张</span></span>
      <div class="headActs">
        <button class="mini accentMini" data-el="btnLoadDemo">演示素材</button>
        <button class="mini danger" data-el="btnClearAll">清空</button>
      </div>
    </div>
    <div class="slots" data-el="slots"></div>
    <div class="leftFoot">
      <div style="display:flex;gap:6px">
        <button class="pickbtn" style="flex:1" data-el="btnAlbum">＋ 上传照片 / 视频</button>
        <button class="mini goldMini" style="padding:0 11px;border-radius:9px" data-el="btnBgmLeft">🎵 传音乐</button>
      </div>
      <div class="dz" data-el="dz">
        <b>拖入照片、视频或背景音乐</b>
        <span>自动配单字 + 配色，拖入 MP3/WAV 自动对齐卡点</span>
      </div>
    </div>
  </aside>

  <section class="col mid">
    <div class="stage empty" data-el="stage">
      <canvas class="stageCv" data-el="cv" width="1080" height="1440"></canvas>
      <div class="stageEmpty" data-el="stageEmpty">
        <b>单句时代 · 单字情绪卡点</b>
        上传照片自动匹配「逛。」「树。」「海。」等高质感单字，支持画布直拖调位与音乐自动卡点导出<br>
        <button class="mini accentMini" data-el="btnStageDemo">🎬 加载演示素材体验</button>
      </div>
      <div class="stageBeat hidden" data-el="stageBeat"><span class="beatLamp" data-el="studioLamp"></span><span data-el="stageBeatTxt">116 BPM</span></div>
      <div class="dragHint hidden" data-el="dragHint">提示：在画布上直接拖动单字到理想留白处</div>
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
      <span class="tc" data-el="tc">0.0s / 0.0s</span>
      <button class="accent" data-el="btnExport">导出卡点视频</button>
    </div>
    <div class="statusbar" data-el="status">
      <span data-el="statusText">就绪</span>
      <span data-el="statusRight" style="font-variant-numeric:tabular-nums">1080×1440</span>
    </div>
  </section>

  <aside class="col right">
    <div class="sect cur" data-el="curBox">
      <h2>
        <span>当前单字编辑</span>
        <button class="mini accentMini" data-el="btnRematch">✨ 智能重配单字</button>
      </h2>
      <div class="field">
        <label>展示文字</label>
        <div class="ctl"><input class="txtInput" data-el="pCharText" value="逛。" maxlength="10"></div>
      </div>
      <div class="charPalette" data-el="charPalette">
        ${CHAR_PRESETS.map(c => `<button class="charBtn" data-ch="${c}">${c}</button>`).join('')}
      </div>
      <div class="field" style="margin-top:9px">
        <label>文字配色</label>
        <div class="ctl" style="align-items:center">
          <input type="color" data-el="pColorPicker" value="#FFE853">
          <span style="font-size:11px;color:var(--dim)" data-el="vColorHex">#FFE853</span>
        </div>
      </div>
      <div class="swatchRow" data-el="swatchRow">
        ${SWATCHES.map(c => `<button class="swatch" data-c="${c}" style="background:${c}"></button>`).join('')}
      </div>
      <div class="slider-field" style="margin-top:10px">
        <div class="top"><label>文字大小</label><span class="val" data-el="vCharSize">100%</span></div>
        <input type="range" data-el="pCharSize" min="0.5" max="2.0" step="0.05" value="1.0">
      </div>
      <div class="field">
        <label>字体风格（免费商用 + 本机方正）</label>
        <div class="ctl"><select data-el="pFontKey">
          <optgroup label="免费可商用开源字体">
            <option value="noto_hei">思源黑体 Heavy（免费商用）</option>
            <option value="noto_thin">思源细黑 Medium（免费商用）</option>
            <option value="noto_serif">思源宋体 Heavy（免费商用）</option>
            <option value="zcool_hy">站酷庆科黄油体（窄高潮酷）</option>
            <option value="zcool_xw">站酷小薇体（文艺细衬线）</option>
            <option value="mashanzheng">马善政毛笔楷书（国风手写）</option>
          </optgroup>
          <optgroup label="本机已装方正设计师字体">
            <option value="fz_ruizheng">方正锐正黑简体_粗（杂志感）</option>
            <option value="fz_shangku">方正尚酷简体（海报潮酷）</option>
            <option value="fz_ruiyuan">方正锐正圆 ExtraBold</option>
            <option value="fz_lanting">方正兰亭中黑简体</option>
            <option value="fz_shuti">方正舒体（行楷）</option>
            <option value="fz_yaoti">方正姚体（复古刊物）</option>
          </optgroup>
        </select></div>
      </div>
      <div class="slider-field hidden" data-el="inPointWrap" style="margin-top:8px">
        <div class="top"><label>视频入点</label><span class="val" data-el="vIn">0.00s</span></div>
        <input type="range" data-el="pIn" min="0" max="1" step="0.02" value="0">
      </div>
      <div class="field">
        <label>竖排显示</label>
        <label class="switch"><input type="checkbox" data-el="pVertical"><span></span></label>
      </div>
      <div style="margin-top:8px">
        <div style="font-size:11px;color:var(--dim);margin-bottom:5px">快捷九宫格定位（或在画布直拖）</div>
        <div class="posgrid9" data-el="posGrid9">
          <button class="chip" data-xy="0.24,0.22">左上</button>
          <button class="chip" data-xy="0.50,0.22">中上</button>
          <button class="chip" data-xy="0.76,0.22">右上</button>
          <button class="chip" data-xy="0.24,0.50">中左</button>
          <button class="chip" data-xy="0.50,0.50">正中</button>
          <button class="chip" data-xy="0.76,0.50">中右</button>
          <button class="chip" data-xy="0.24,0.78">左下</button>
          <button class="chip" data-xy="0.50,0.78">中下</button>
          <button class="chip" data-xy="0.76,0.78">右下</button>
        </div>
      </div>
    </div>

    <div class="sect">
      <h2>
        <span>背景音乐与卡点对齐</span>
        <button class="mini goldMini" data-el="btnBgm">🎵 上传音乐 / 视频</button>
      </h2>
      <div class="field">
        <label>内置卡点音乐</label>
        <div class="ctl"><select data-el="pSynthTrack">
          <option value="retro120" selected>复古律动 · 120 BPM</option>
          <option value="vlog128">轻快电子 · 128 BPM</option>
          <option value="dreamy105">手账温暖 · 105 BPM</option>
          <option value="none">关闭内置音乐</option>
        </select></div>
      </div>
      <div class="bgm hidden" data-el="bgmBox">
        <span class="nm" data-el="bgmName">-</span>
        <button data-el="btnAudition" style="color:#9eb6ff">试听</button>
        <button data-el="bgmClear">移除</button>
      </div>
      <div class="waveWrap hidden" data-el="waveWrap" title="左右拖动对齐重拍"><canvas data-el="waveCv" width="310" height="54"></canvas></div>
      <div class="slider-field hidden" data-el="bgmOffWrap" style="margin-top:7px">
        <div class="top"><label>起播点（对齐重拍/副歌）</label><span class="val" data-el="vBgmOff">0.00s</span></div>
        <input type="range" data-el="pBgmOff" min="0" max="60" step="0.05" value="0">
      </div>
      <div class="slider-field" style="margin-top:8px">
        <div class="top"><label>卡点速度 (BPM)</label><span class="val" data-el="vBpm">116 BPM · 0.52s/张</span></div>
        <input type="range" data-el="pBpm" min="70" max="175" step="1" value="116">
      </div>
      <div class="field">
        <label>每张占几拍</label>
        <div class="ctl"><select data-el="pBeats">
          <option value="1" selected>1 拍（高燃快闪）</option>
          <option value="2">2 拍（舒适情绪）</option>
          <option value="4">4 拍（慢节奏画报）</option>
        </select></div>
      </div>
      <div class="field" style="margin-top:6px">
        <label>卡点微缩放冲击</label>
        <label class="switch"><input type="checkbox" data-el="pPunch" checked><span></span></label>
      </div>
      <div class="field">
        <label>文字微投影增强可读</label>
        <label class="switch"><input type="checkbox" data-el="pShadow" checked><span></span></label>
      </div>
    </div>

    <details class="adv">
      <summary>画幅与导出设置</summary>
      <div class="advbody">
        <div class="field">
          <label>画幅比例</label>
          <div class="ctl"><select data-el="pRatio">
            <option value="3:4" selected>3:4 小红书单字画报</option>
            <option value="9:16">9:16 抖音竖屏</option>
            <option value="3:2">3:2 横版摄影</option>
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

function renderSlots(){
  const box = el('slots'); box.innerHTML = '';
  const total = Math.max(8, segs.length + 1);
  for (let i = 0; i < total; i++){
    const s = segs[i];
    const d = document.createElement('div');
    d.className = 'slot' + (s ? ' filled' : '') + (s && i === curIdx ? ' sel' : '');
    if (s){
      d.innerHTML = `<div class="snum">${C.pad2(i+1)}</div>${s.thumb ? `<img src="${s.thumb}" alt="">` : ''}<div class="sdel">×</div><div class="scharBadge" style="color:${s.color}">${C.escapeHtml(s.text)}</div><div class="sdur">${s.type==='video'?'视频':'照片'}</div>`;
    } else {
      d.innerHTML = `<div class="snum">${C.pad2(i+1)}</div><div class="plus">+</div><div class="emptyTip">照片 / 视频</div>`;
    }
    box.appendChild(d);
    d.addEventListener('click', e => {
      if (e.target.classList.contains('sdel')){ e.stopPropagation(); C.disposeMediaItem(segs[i]); segs.splice(i,1); if(curIdx>=segs.length) curIdx=segs.length-1; renderSlots(); updateCur(); updateTop(); drawStatic(); return; }
      if (s){ curIdx = i; renderSlots(); updateCur(); drawStatic(); }
      else fileInput.click();
    });
  }
  el('slotCnt').textContent = `${segs.length} 张`;
}

function updateCur(){
  const s = segs[curIdx], box = el('curBox');
  if (!s){ box.classList.remove('on'); return; }
  box.classList.add('on');
  el('pCharText').value = s.text;
  el('pColorPicker').value = s.color;
  el('vColorHex').textContent = s.color.toUpperCase();
  el('pCharSize').value = s.size;
  el('vCharSize').textContent = Math.round(s.size * 100) + '%';
  el('pFontKey').value = s.fontKey || P.fontKey;
  el('pVertical').checked = !!s.vertical;
  const inWrap = el('inPointWrap'), inp = el('pIn');
  if (s.type === 'video' && s.dur > 0.4){
    inWrap.classList.remove('hidden');
    const maxIn = Math.max(0, s.dur - Math.min(segDur(), s.dur) - 0.02);
    inp.max = maxIn; inp.value = Math.min(s.inPoint || 0, maxIn);
    el('vIn').textContent = parseFloat(inp.value).toFixed(2) + 's';
  } else inWrap.classList.add('hidden');
  el('swatchRow').querySelectorAll('.swatch').forEach(b => b.classList.toggle('on', b.dataset.c.toLowerCase() === s.color.toLowerCase()));
}

function updateTop(){
  const T = totalDur(), D = segDur();
  if (root.classList.contains('active')){
    document.getElementById('topinfo').textContent = segs.length ? `单句时代 · ${segs.length} 张 · ${D.toFixed(2)}s/张 · 总 ${C.fmt(T)}` : '单句时代 · 待上传照片';
  }
  el('vBpm').textContent = `${P.bpm} BPM · ${D.toFixed(2)}s/张`;
  el('tc').textContent = `${C.fmt(playTime)} / ${C.fmt(T)}`;
  el('statusRight').textContent = `${SIZE.W}×${SIZE.H}`;
  el('stageBeatTxt').textContent = `${P.bpm} BPM · 单字卡点`;
  el('btnPlay').disabled = segs.length === 0;
  el('btnExport').disabled = segs.length === 0 || !C.canRecordCanvas(cv);
  el('stageEmpty').classList.toggle('hidden', segs.length > 0);
  el('stage').classList.toggle('empty', segs.length === 0);
  el('stageBeat').classList.toggle('hidden', segs.length === 0);
  el('dragHint').classList.toggle('hidden', segs.length === 0 || mode !== 'idle');
  cv.classList.toggle('draggable', segs.length > 0 && mode === 'idle');
  const ticks = el('ticks'); ticks.innerHTML = '';
  for (let i = 1; i < segs.length; i++){
    const sp = document.createElement('span');
    sp.style.left = ((i / segs.length) * 100).toFixed(2) + '%';
    ticks.appendChild(sp);
  }
  if (bgmBuffer) C.drawWaveform(el('waveCv'), bgmBuffer, P.bgmOffset, T, P.bpm);
}

function drawStatic(){
  applySize();
  if (!segs.length) return;
  const idx = curIdx >= 0 ? curIdx : 0;
  drawSingleCharFrame(ctx, segs[idx], SIZE.W, SIZE.H, null, P, mode === 'idle');
}

function loadDemoAssets(silent){
  segs.forEach(C.disposeMediaItem); segs = [];
  window.DemoAssets.getScenes().forEach((item, idx) => {
    segs.push({
      id: ++seq, type: 'image', name: item.name, el: item.canvas, thumb: item.thumb, dur: 0, inPoint: 0,
      text: item.char, color: item.color, x: item.cx, y: item.cy, size: 1.0,
      fontKey: idx % 3 === 1 ? 'zcool_hy' : (idx % 3 === 2 ? 'noto_serif' : 'noto_hei'), vertical: false
    });
  });
  curIdx = 0; playTime = 0;
  renderSlots(); applySize(); updateCur(); updateTop(); drawStatic();
  if (!silent){ setStatus('已载入 8 张单句时代演示图（逛。/ 树。/ 晚。/ 海。…），可画布拖动文字', 'ok'); C.toast('已载入单句时代演示素材', 'ok'); }
}

async function addFiles(fileList){
  const files = Array.from(fileList).filter(f => f.type.startsWith('video/') || f.type.startsWith('image/') || /\.(jpe?g|png|webp|mp4|mov|webm)$/i.test(f.name||''));
  if (!files.length) return;
  setStatus('正在导入并智能匹配单字…', 'busy');
  for (const f of files){
    try {
      const m = await C.loadMediaFile(f);
      const matched = smartMatchChar(m.el, f.name, segs.length);
      segs.push(Object.assign(m, { id: ++seq, text: matched.text, color: matched.color, x: matched.x, y: matched.y, size: 1.0, fontKey: P.fontKey, vertical: false }));
    } catch(e){ C.toast('读取失败：' + f.name, 'err'); }
  }
  if (curIdx < 0 && segs.length) curIdx = 0;
  renderSlots(); applySize(); updateCur(); updateTop(); drawStatic();
  setStatus(`已智能匹配 ${segs.length} 张单字画面，点击任意照片微调文字与位置`, 'ok');
  C.toast('已自动匹配单字与配色', 'ok');
}

async function startPlayback(record){
  if (mode !== 'idle' || !segs.length) return;
  C.stopAllAudio();
  mode = record ? 'recording' : 'playing';
  if (record) root.querySelector('.col.right').classList.add('locked');
  el('btnPlay').textContent = record ? '导出中' : '停止';
  el('btnPlay').disabled = record;
  el('btnExport').disabled = true;
  el('dragHint').classList.add('hidden');
  cv.classList.remove('draggable');

  try {
    lastIdx = -1;
    for (const s of segs){ if (s.type === 'video'){ s.el.pause(); await C.seekTo(s.el, s.inPoint); await C.waitFrame(s.el); } }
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
        if (blob.size){ C.showExportVideoModal(blob, mime, '单句时代_2026'); setStatus('导出成功', 'ok'); }
      };
    }

    drawSingleCharFrame(ctx, segs[0], SIZE.W, SIZE.H, 0, P, false);
    await new Promise(r => requestAnimationFrame(r));
    if (bgmBuffer) C.playBuffer(bgmBuffer, P.bgmOffset, null, true, recDest);
    else if (P.synthTrack !== 'none') C.startSynth(P.synthTrack, P.bpm, recDest);

    if (record){ recorder.start(1000); setStatus('正在导出单句时代卡点视频…', 'busy'); }
    else setStatus('卡点预览中…', 'busy');

    startTs = performance.now(); playTime = 0;
    rafId = requestAnimationFrame(loop);
  } catch(e){ setStatus('出错：' + e.message, 'err'); cleanup(); }
}

function loop(){
  if (mode === 'idle') return;
  const T = totalDur(), D = segDur(), t = (performance.now() - startTs) / 1000;
  playTime = Math.min(t, T);
  const idx = Math.min(segs.length - 1, Math.floor(playTime / D));
  const localP = C.clamp((playTime - idx * D) / D, 0, 1);
  if (idx !== lastIdx){
    lastIdx = idx;
    C.flashLamp(el('studioLamp'));
    const s = segs[idx];
    if (s && s.type === 'video'){
      try { s.el.currentTime = s.inPoint; const pr = s.el.play(); if (pr && pr.catch) pr.catch(()=>{}); } catch(e){}
    }
  }
  drawSingleCharFrame(ctx, segs[idx], SIZE.W, SIZE.H, localP, P, false);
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
  segs.forEach(s => { if (s.type === 'video'){ try { s.el.pause(); } catch(e){} } });
  if (mode === 'recording' && recorder && recorder.state !== 'inactive'){
    try { recorder.stop(); } catch(e){} setStatus('正在封装视频…', 'busy');
  } else { cleanup(); setStatus('就绪'); drawStatic(); }
}

function cleanup(){
  mode = 'idle';
  root.querySelector('.col.right').classList.remove('locked');
  el('btnPlay').textContent = '预览';
  el('btnPlay').disabled = segs.length === 0;
  el('btnExport').disabled = segs.length === 0 || !C.canRecordCanvas(cv);
  el('dragHint').classList.toggle('hidden', segs.length === 0);
  cv.classList.toggle('draggable', segs.length > 0);
}

function mount(container){
  if (mounted) return;
  mounted = true; root = container;
  root.innerHTML = buildHTML();
  cv = el('cv'); ctx = cv.getContext('2d', { alpha: false });

  fileInput = document.createElement('input');
  fileInput.type = 'file'; fileInput.accept = 'image/*,video/*'; fileInput.multiple = true;
  fileInput.style.display = 'none'; root.appendChild(fileInput);
  fileInput.addEventListener('change', e => { addFiles(e.target.files); fileInput.value = ''; });

  const bgmInput = document.createElement('input');
  bgmInput.type = 'file'; bgmInput.accept = 'audio/*,video/*';
  bgmInput.style.display = 'none'; root.appendChild(bgmInput);
  async function loadBgmFile(f){
    if (!f) return;
    setStatus('正在自动导入音轨并识别 BPM…', 'busy');
    try {
      bgmBuffer = await C.decodeAudioFile(f);
      const res = C.analyzeAudioBpmAndOffset(bgmBuffer);
      P.bpm = res.bpm; P.bgmOffset = res.startOffset;
      el('pBpm').value = P.bpm;
      bgmName = f.name; el('bgmName').textContent = f.name;
      el('bgmBox').classList.remove('hidden');
      el('waveWrap').classList.remove('hidden');
      el('bgmOffWrap').classList.remove('hidden');
      el('pBgmOff').max = Math.max(1, bgmBuffer.duration - 1).toFixed(2);
      el('pBgmOff').value = P.bgmOffset.toFixed(2);
      el('vBgmOff').textContent = P.bgmOffset.toFixed(2) + 's';
      updateTop();
      setStatus(`音乐自动导入完成：${res.bpm} BPM，已对齐首个重拍`, 'ok');
      C.toast(`已自动同步 ${res.bpm} BPM 卡点`, 'ok');
    } catch(err){ C.toast('音频解析失败', 'err'); }
  }
  bgmInput.addEventListener('change', e => { const f = e.target.files[0]; bgmInput.value = ''; loadBgmFile(f); });

  el('btnAlbum').addEventListener('click', () => fileInput.click());
  el('dz').addEventListener('click', () => fileInput.click());
  el('btnBgm').addEventListener('click', () => bgmInput.click());
  el('btnBgmLeft').addEventListener('click', () => bgmInput.click());
  el('btnLoadDemo').addEventListener('click', () => loadDemoAssets(false));
  el('btnStageDemo').addEventListener('click', () => loadDemoAssets(false));
  el('btnClearAll').addEventListener('click', () => { segs.forEach(C.disposeMediaItem); segs=[]; curIdx=-1; renderSlots(); updateCur(); updateTop(); });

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

  el('pCharText').addEventListener('input', e => { const s=segs[curIdx]; if(!s) return; s.text=e.target.value; renderSlots(); drawStatic(); });
  el('charPalette').querySelectorAll('.charBtn').forEach(b => b.addEventListener('click', () => {
    const s = segs[curIdx]; if (!s) return;
    s.text = b.dataset.ch; el('pCharText').value = s.text; renderSlots(); drawStatic();
  }));
  el('pColorPicker').addEventListener('input', e => {
    const s = segs[curIdx]; if (!s) return;
    s.color = e.target.value; el('vColorHex').textContent = s.color.toUpperCase(); renderSlots(); updateCur(); drawStatic();
  });
  el('swatchRow').querySelectorAll('.swatch').forEach(b => b.addEventListener('click', () => {
    const s = segs[curIdx]; if (!s) return;
    s.color = b.dataset.c; renderSlots(); updateCur(); drawStatic();
  }));
  el('pCharSize').addEventListener('input', e => {
    const s = segs[curIdx]; if (!s) return;
    s.size = parseFloat(e.target.value); el('vCharSize').textContent = Math.round(s.size*100)+'%'; drawStatic();
  });
  el('pFontKey').addEventListener('change', e => {
    const s = segs[curIdx]; if (!s) return;
    s.fontKey = e.target.value; drawStatic();
  });
  el('pIn').addEventListener('input', e => {
    const s = segs[curIdx]; if (!s || s.type !== 'video') return;
    s.inPoint = parseFloat(e.target.value); el('vIn').textContent = s.inPoint.toFixed(2) + 's';
    C.seekTo(s.el, s.inPoint).then(() => { if (mode === 'idle') drawStatic(); });
  });
  // 支持直接拖入图片与视频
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
  el('pVertical').addEventListener('change', e => {
    const s = segs[curIdx]; if (!s) return;
    s.vertical = e.target.checked; drawStatic();
  });
  el('posGrid9').querySelectorAll('.chip').forEach(b => b.addEventListener('click', () => {
    const s = segs[curIdx]; if (!s) return;
    const [x, y] = b.dataset.xy.split(',').map(Number);
    s.x = x; s.y = y; drawStatic();
  }));
  el('btnRematch').addEventListener('click', () => {
    const s = segs[curIdx]; if (!s) return;
    const pick = CHAR_PRESETS[Math.floor(Math.random() * CHAR_PRESETS.length)];
    const col = SWATCHES[Math.floor(Math.random() * SWATCHES.length)];
    s.text = pick; s.color = col; renderSlots(); updateCur(); drawStatic();
    C.toast(`已切换单字：${pick}`, 'ok');
  });

  el('pBpm').addEventListener('input', e => { P.bpm = parseInt(e.target.value,10); updateTop(); });
  el('pBeats').addEventListener('change', e => { P.beatsPerSeg = parseInt(e.target.value,10); updateTop(); });
  el('pSynthTrack').addEventListener('change', e => {
    P.synthTrack = e.target.value;
    const cfg = C.SYNTH_TRACKS[P.synthTrack];
    if (cfg && !bgmBuffer){ P.bpm = cfg.bpm; el('pBpm').value = P.bpm; updateTop(); }
  });
  el('pPunch').addEventListener('change', e => { P.punchZoom = e.target.checked; });
  el('pShadow').addEventListener('change', e => { P.shadowOn = e.target.checked; drawStatic(); });
  el('pRatio').addEventListener('change', e => { P.ratio = e.target.value; applySize(); updateTop(); drawStatic(); });
  el('pBase').addEventListener('change', e => { P.base = parseInt(e.target.value,10); applySize(); updateTop(); drawStatic(); });

  // 画布直接拖动单字位置
  let dragging = false;
  function moveChar(e){
    const s = segs[curIdx]; if (!s || mode !== 'idle') return;
    const r = cv.getBoundingClientRect();
    const cx = e.touches ? e.touches[0].clientX : e.clientX;
    const cy = e.touches ? e.touches[0].clientY : e.clientY;
    s.x = C.clamp((cx - r.left) / r.width, 0.08, 0.92);
    s.y = C.clamp((cy - r.top) / r.height, 0.08, 0.92);
    drawStatic();
  }
  cv.addEventListener('mousedown', e => { if (mode==='idle' && segs[curIdx]){ dragging=true; cv.classList.add('dragging'); moveChar(e); } });
  window.addEventListener('mousemove', e => { if (dragging) moveChar(e); });
  window.addEventListener('mouseup', () => { dragging=false; cv.classList.remove('dragging'); });
  cv.addEventListener('touchstart', e => { if (mode==='idle' && segs[curIdx]){ dragging=true; e.preventDefault(); moveChar(e); } }, { passive: false });
  window.addEventListener('touchmove', e => { if (dragging){ e.preventDefault(); moveChar(e); } }, { passive: false });
  window.addEventListener('touchend', () => { dragging=false; });

  const wrap = el('timelineWrap'); let scrubbing = false;
  function seekEv(e){
    if (!segs.length || mode === 'recording') return;
    if (mode === 'playing') stop();
    const r = wrap.getBoundingClientRect();
    const pct = C.clamp(((e.touches ? e.touches[0].clientX : e.clientX) - r.left) / r.width, 0, 1);
    const T = totalDur(), D = segDur();
    playTime = pct * T;
    const idx = Math.min(segs.length - 1, Math.floor(playTime / D));
    curIdx = idx; renderSlots(); updateCur();
    el('bar').style.width = (pct*100).toFixed(2)+'%'; el('barThumb').style.left = (pct*100).toFixed(2)+'%';
    el('tc').textContent = `${C.fmt(playTime)} / ${C.fmt(T)}`;
    drawSingleCharFrame(ctx, segs[idx], SIZE.W, SIZE.H, (playTime - idx*D)/D, P, false);
  }
  wrap.addEventListener('mousedown', e => { scrubbing=true; seekEv(e); });
  window.addEventListener('mousemove', e => { if (scrubbing) seekEv(e); });
  window.addEventListener('mouseup', () => { scrubbing=false; });

  el('btnPlay').addEventListener('click', () => { if (mode === 'playing') stop(); else if (mode === 'idle') startPlayback(false); });
  el('btnExport').addEventListener('click', () => { if (mode === 'idle') startPlayback(true); });

  applySize(); renderSlots(); updateTop();
}

function renderHomePreview(g, W, H, t){
  const scenes = window.DemoAssets.getScenes();
  const D = 0.78;
  const idx = Math.floor(t / D) % scenes.length;
  const localP = (t % D) / D;
  const sc = scenes[idx];
  drawSingleCharFrame(g, {
    el: sc.canvas, text: sc.char, color: sc.color, x: sc.cx, y: sc.cy, size: 1.05, fontKey: idx % 2 === 1 ? 'zcool_hy' : 'noto_hei'
  }, W, H, localP, { punchZoom: true, shadowOn: true, fontKey: 'noto_hei' }, false);
}

window.TplSingleChar = {
  mount,
  activate(){ applySize(); updateTop(); drawStatic(); },
  deactivate(){ stop(); },
  togglePlay(){ if (mode === 'playing') stop(); else if (mode === 'idle') startPlayback(false); },
  loadDemo(){ loadDemoAssets(false); },
  renderHomePreview
};
})();
