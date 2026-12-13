const ALLOWED_HOSTS = ['mzstatic.com', 'apple.com', 'music.126.net', 'gtimg.cn'];

export async function onRequest(context){
  const url = new URL(context.request.url);
  const target = (url.searchParams.get('url') || '').trim();
  if (!target) return new Response('Missing url', { status: 400 });

  try {
    const parsed = new URL(target);
    if (!ALLOWED_HOSTS.some(h => parsed.hostname === h || parsed.hostname.endsWith('.' + h))){
      return new Response('Host not allowed', { status: 403 });
    }
    const resp = await fetch(target);
    const body = await resp.arrayBuffer();
    return new Response(body, {
      status: resp.status,
      headers: {
        'Content-Type': resp.headers.get('content-type') || 'image/jpeg',
        'Access-Control-Allow-Origin': '*',
        'Cache-Control': 'public, max-age=86400'
      }
    });
  } catch(e){
    return new Response('Proxy error', { status: 502 });
  }
}
