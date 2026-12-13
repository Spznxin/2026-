const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = 4173;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8'
};

function httpsGetJson(url){
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) YearEnd2026Studio/1.0' },
      timeout: 8000
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location){
        httpsGetJson(res.headers.location).then(resolve, reject);
        return;
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', c => data += c);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); } catch(e){ reject(e); }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

async function searchSongs(query){
  const q = encodeURIComponent(query.trim());
  const urls = [
    `https://itunes.apple.com/search?term=${q}&entity=song&limit=8&country=CN`,
    `https://itunes.apple.com/search?term=${q}&entity=song&limit=8&country=US`
  ];
  let items = [];
  for (const u of urls){
    try {
      const json = await httpsGetJson(u);
      if (json && Array.isArray(json.results) && json.results.length){
        items = json.results;
        break;
      }
    } catch(e){}
  }
  return items.map(r => {
    const rawArt = r.artworkUrl100 || r.artworkUrl60 || '';
    const hiArt = rawArt.replace(/\/\d+x\d+bb\./, '/600x600bb.');
    return {
      title: r.trackName || r.collectionName || query,
      artist: r.artistName || 'Unknown Artist',
      album: r.collectionName || r.trackName || '',
      coverUrl: hiArt,
      coverThumb: rawArt,
      releaseYear: r.releaseDate ? String(r.releaseDate).slice(0, 4) : ''
    };
  }).filter(x => x.coverUrl);
}

function proxyImage(imgUrl, res){
  try {
    const parsed = new URL(imgUrl);
    const allowedHosts = ['mzstatic.com', 'apple.com', 'music.126.net', 'gtimg.cn'];
    if (!allowedHosts.some(h => parsed.hostname === h || parsed.hostname.endsWith('.' + h))){
      res.writeHead(403); res.end('Host not allowed'); return;
    }
    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.get(imgUrl, { timeout: 9000 }, upstream => {
      if (upstream.statusCode >= 300 && upstream.statusCode < 400 && upstream.headers.location){
        proxyImage(upstream.headers.location, res); return;
      }
      res.writeHead(upstream.statusCode || 200, {
        'Content-Type': upstream.headers['content-type'] || 'image/jpeg',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=86400'
      });
      upstream.pipe(res);
    });
    req.on('error', () => { res.writeHead(502); res.end('Proxy error'); });
    req.on('timeout', () => { req.destroy(); res.writeHead(504); res.end('Timeout'); });
  } catch(e){
    res.writeHead(400); res.end('Invalid URL');
  }
}

http.createServer(async (req, res) => {
  const fullUrl = new URL(req.url || '/', `http://127.0.0.1:${PORT}`);
  const urlPath = fullUrl.pathname;

  if (urlPath === '/api/music-search'){
    const q = fullUrl.searchParams.get('q') || '';
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (!q.trim()){ res.end(JSON.stringify({ results: [] })); return; }
    try {
      const results = await searchSongs(q);
      res.end(JSON.stringify({ results }));
    } catch(e){
      res.writeHead(500);
      res.end(JSON.stringify({ error: e.message, results: [] }));
    }
    return;
  }

  if (urlPath === '/api/img'){
    const target = fullUrl.searchParams.get('url') || '';
    proxyImage(target, res);
    return;
  }

  let filePath = path.join(ROOT, urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath));
  if (!filePath.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  fs.readFile(filePath, (err, data) => {
    if (err) { res.writeHead(404); res.end('Not found'); return; }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    res.end(data);
  });
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Year-End 2026 Studio running at http://127.0.0.1:${PORT}`);
});
