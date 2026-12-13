(function(){
'use strict';

let cachedScenes = null;
const readyListeners = [];

const PHOTO_DEFS = [
  {
    src: 'assets/photos/photo_07.jpg',
    name: '01_大阪街头_逛.jpg', char: '逛。', color: '#FFE853', cx: 0.28, cy: 0.34,
    location: '大阪心斋桥', sub: 'SHINSAIBASHI · OSAKA', album: 'LUX', artist: 'ROSALÍA',
    spineColor: '#F2EFE9', spineText: '#1A1A1A', fallbackBg: ['#2d3544','#1a1f28']
  },
  {
    src: 'assets/photos/photo_02.jpg',
    name: '02_京都古寺松影_树.jpg', char: '树。', color: '#2BFF4D', cx: 0.50, cy: 0.44,
    location: '京都古寺松影', sub: 'TEMPLE · KYOTO', album: 'Oh yeah?', artist: 'Steve Lacy',
    spineColor: '#1B2D24', spineText: '#F0F6F2', fallbackBg: ['#243d2b','#152218']
  },
  {
    src: 'assets/photos/photo_05.jpg',
    name: '03_京都鸭川_夏.jpg', char: '夏。', color: '#FFE853', cx: 0.50, cy: 0.36,
    location: '京都鸭川日落', sub: 'KAMOGAWA · KYOTO', album: 'Gabriel', artist: 'keshi',
    spineColor: '#2B3646', spineText: '#EFF4FA', fallbackBg: ['#44607c','#1e2c3a']
  },
  {
    src: 'assets/photos/photo_09.jpg',
    name: '04_临空城海岸_海.jpg', char: '海。', color: '#5BF2FF', cx: 0.50, cy: 0.32,
    location: '临空城海岸', sub: 'RINKU BEACH · OSAKA', album: 'Blonde', artist: 'Frank Ocean',
    spineColor: '#223B4B', spineText: '#F0F7FA', fallbackBg: ['#4e7285','#273a45']
  },
  {
    src: 'assets/photos/photo_12.jpg',
    name: '05_八坂之塔夜景_夜.jpg', char: '夜。', color: '#FF5E9C', cx: 0.26, cy: 0.26,
    location: '京都八坂之塔', sub: 'YASAKA PAGODA · KYOTO', album: 'Bully', artist: 'Kanye West',
    spineColor: '#1E1D24', spineText: '#FFFFFF', fallbackBg: ['#1a1720','#0b0a0e']
  },
  {
    src: 'assets/photos/photo_10.jpg',
    name: '06_云端出发_行.jpg', char: '行。', color: '#FFAE38', cx: 0.44, cy: 0.52,
    location: '云端出发', sub: 'ABOVE CLOUDS · FLIGHT', album: 'OCTANE', artist: 'Don Toliver',
    spineColor: '#4F282C', spineText: '#FFF3E6', fallbackBg: ['#5b7fa6','#283a4d']
  },
  {
    src: 'assets/photos/photo_03.jpg',
    name: '07_银阁寺远眺_风.jpg', char: '风。', color: '#FFFFFF', cx: 0.52, cy: 0.34,
    location: '京都银阁寺', sub: 'GINKAKU-JI · KYOTO', album: 'Son Of Spergy', artist: 'Daniel Caesar',
    spineColor: '#2C3D2E', spineText: '#F4F7F2', fallbackBg: ['#3d5c42','#1c291e']
  },
  {
    src: 'assets/photos/photo_11.jpg',
    name: '08_大阪城晴日_晴.jpg', char: '晴。', color: '#FFE853', cx: 0.28, cy: 0.30,
    location: '大阪城天守阁', sub: 'OSAKA CASTLE · JAPAN', album: 'Love All Serve All', artist: 'Fujii Kaze',
    spineColor: '#233A4F', spineText: '#F1F7FC', fallbackBg: ['#5a8fc4','#28425e']
  }
];

function makePlaceholderCanvas(def){
  const c = document.createElement('canvas');
  c.width = 900; c.height = 600;
  const g = c.getContext('2d');
  const grd = g.createLinearGradient(0, 0, 900, 600);
  grd.addColorStop(0, def.fallbackBg[0]);
  grd.addColorStop(1, def.fallbackBg[1]);
  g.fillStyle = grd;
  g.fillRect(0, 0, 900, 600);
  return c;
}

function initScenes(){
  if (cachedScenes) return cachedScenes;

  cachedScenes = PHOTO_DEFS.map(def => {
    const canvas = makePlaceholderCanvas(def);
    const scene = {
      src: def.src,
      name: def.name,
      canvas,
      thumb: window.StudioCore.grabThumb(canvas, 180),
      loaded: false,
      char: def.char,
      color: def.color,
      cx: def.cx,
      cy: def.cy,
      location: def.location,
      sub: def.sub,
      album: def.album,
      artist: def.artist,
      spineColor: def.spineColor,
      spineText: def.spineText
    };

    const img = new Image();
    img.onload = () => {
      // 将真实实拍照片渲染进 scene.canvas（保持 1200px 宽高质量，同时所有已引用 scene.canvas 的模板自动实时变成真照片！）
      const maxW = 1280;
      const scale = Math.min(1, maxW / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(2, Math.round(img.naturalWidth * scale));
      const h = Math.max(2, Math.round(img.naturalHeight * scale));
      canvas.width = w;
      canvas.height = h;
      const g = canvas.getContext('2d');
      g.drawImage(img, 0, 0, w, h);
      scene.thumb = window.StudioCore.grabThumb(canvas, 200);
      scene.loaded = true;
      readyListeners.forEach(fn => { try { fn(scene); } catch(e){} });
    };
    img.src = def.src;
    return scene;
  });

  return cachedScenes;
}

window.DemoAssets = {
  getScenes: initScenes,
  onPhotoLoaded(fn){
    if (typeof fn === 'function') readyListeners.push(fn);
  }
};
})();
