const https = require('https');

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

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate');

  const q = String((req.query && req.query.q) || '').trim();
  if (!q){ res.status(200).json({ results: [] }); return; }

  const enc = encodeURIComponent(q);
  const urls = [
    `https://itunes.apple.com/search?term=${enc}&entity=song&limit=8&country=CN`,
    `https://itunes.apple.com/search?term=${enc}&entity=song&limit=8&country=US`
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

  const results = items.map(r => {
    const rawArt = r.artworkUrl100 || r.artworkUrl60 || '';
    const hiArt = rawArt.replace(/\/\d+x\d+bb\./, '/600x600bb.');
    return {
      title: r.trackName || r.collectionName || q,
      artist: r.artistName || 'Unknown Artist',
      album: r.collectionName || r.trackName || '',
      coverUrl: hiArt,
      coverThumb: rawArt,
      releaseYear: r.releaseDate ? String(r.releaseDate).slice(0, 4) : ''
    };
  }).filter(x => x.coverUrl);

  res.status(200).json({ results });
};
