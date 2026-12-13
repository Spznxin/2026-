const https = require('https');
const http = require('http');

const ALLOWED_HOSTS = ['mzstatic.com', 'apple.com', 'music.126.net', 'gtimg.cn'];

function fetchBuffer(imgUrl, depth = 0){
  return new Promise((resolve, reject) => {
    if (depth > 3) return reject(new Error('Too many redirects'));
    const parsed = new URL(imgUrl);
    if (!ALLOWED_HOSTS.some(h => parsed.hostname === h || parsed.hostname.endsWith('.' + h))){
      return reject(new Error('Host not allowed'));
    }
    const client = parsed.protocol === 'https:' ? https : http;
    const req = client.get(imgUrl, { timeout: 9000 }, upstream => {
      if (upstream.statusCode >= 300 && upstream.statusCode < 400 && upstream.headers.location){
        fetchBuffer(upstream.headers.location, depth + 1).then(resolve, reject);
        return;
      }
      const chunks = [];
      upstream.on('data', c => chunks.push(c));
      upstream.on('end', () => resolve({
        status: upstream.statusCode || 200,
        contentType: upstream.headers['content-type'] || 'image/jpeg',
        body: Buffer.concat(chunks)
      }));
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
  });
}

module.exports = async (req, res) => {
  const target = String((req.query && req.query.url) || '').trim();
  if (!target){ res.status(400).send('Missing url'); return; }
  try {
    const out = await fetchBuffer(target);
    res.setHeader('Content-Type', out.contentType);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, s-maxage=86400, max-age=86400');
    res.status(out.status).send(out.body);
  } catch(e){
    res.status(e.message === 'Host not allowed' ? 403 : 502).send(e.message);
  }
};
