export async function onRequest(context){
  const url = new URL(context.request.url);
  const q = (url.searchParams.get('q') || '').trim();
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Cache-Control': 'public, max-age=3600'
  };
  if (!q) return new Response(JSON.stringify({ results: [] }), { status: 200, headers });

  const enc = encodeURIComponent(q);
  const endpoints = [
    `https://itunes.apple.com/search?term=${enc}&entity=song&limit=8&country=CN`,
    `https://itunes.apple.com/search?term=${enc}&entity=song&limit=8&country=US`
  ];
  let items = [];
  for (const ep of endpoints){
    try {
      const resp = await fetch(ep, { headers: { 'User-Agent': 'YearEnd2026Studio/1.0' } });
      if (resp.ok){
        const json = await resp.json();
        if (json && Array.isArray(json.results) && json.results.length){
          items = json.results;
          break;
        }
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

  return new Response(JSON.stringify({ results }), { status: 200, headers });
}
