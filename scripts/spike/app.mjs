import http from 'node:http';
import crypto from 'node:crypto';

const UI_PORT = Number(process.env.UI_PORT || 4310);
const API_PORT = Number(process.env.API_PORT || 4311);

const png1x1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function setCors(res) {
  res.setHeader('Access-Control-Allow-Origin', `http://127.0.0.1:${UI_PORT}`);
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Api-Key, Next-Action');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
}

const apiServer = http.createServer((req, res) => {
  setCors(res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }
  const url = new URL(req.url || '/', `http://127.0.0.1:${API_PORT}`);

  if (url.pathname === '/graphql') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const okEmpty = url.searchParams.get('empty') === '1';
      res.writeHead(200, { 'Content-Type': 'application/json', 'Set-Cookie': 'session=CANARY_SECRET_SESSION; HttpOnly' });
      if (okEmpty) {
        res.end(JSON.stringify({ data: { ping: 'pong' }, errors: [] }));
      } else {
        res.end(
          JSON.stringify({
            data: null,
            errors: [{ message: 'Inventory lock failed', extensions: { code: 'CONFLICT' } }],
          })
        );
      }
    });
    return;
  }

  if (url.pathname === '/action') {
    res.writeHead(200, { 'Content-Type': 'text/x-component; charset=utf-8' });
    res.end(
      '0:{"a":"$@1","f":"","b":"spike-build"}\n' +
        '1:E{"digest":"NEXT_ERR_DIGEST_42","message":"Server action exploded","stack":"Error: Server action exploded\\n    at submitOrder"}\n'
    );
    return;
  }

  if (url.pathname === '/boom') {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Internal database failure', token: 'CANARY_API_TOKEN_999' }));
    return;
  }

  if (url.pathname === '/large') {
    const bytes = Number(url.searchParams.get('bytes') || 1_500_000);
    const pad = 'x'.repeat(Math.max(0, bytes - 64));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ size: bytes, marker: 'END_MARKER', payload: pad }));
    return;
  }

  if (url.pathname === '/slow-abort') {
    const timer = setTimeout(() => {
      if (!res.writableEnded) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ late: true }));
      }
    }, 5000);
    req.on('close', () => clearTimeout(timer));
    return;
  }

  if (url.pathname === '/socket-drop') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Length': '5000' });
    res.write('{"partial":true,');
    setTimeout(() => res.destroy(), 30);
    return;
  }

  if (url.pathname === '/bin') {
    const bytes = Number(url.searchParams.get('bytes') || 65536);
    const buf = crypto.randomBytes(bytes);
    res.writeHead(200, { 'Content-Type': url.searchParams.get('ct') || 'application/octet-stream' });
    res.end(buf);
    return;
  }

  if (url.pathname === '/png') {
    res.writeHead(200, { 'Content-Type': 'image/png' });
    res.end(png1x1);
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: 'not found' }));
});

const uiServer = http.createServer((req, res) => {
  const url = new URL(req.url || '/', `http://127.0.0.1:${UI_PORT}`);
  const api = `http://127.0.0.1:${API_PORT}`;

  if (url.pathname === '/popup') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Popup</title></head><body><h1>Popup Window</h1><button>Close Popup</button></body></html>`);
    return;
  }

  if (url.pathname === '/page-a') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<!doctype html><html><head><title>Spike App</title></head><body>
      <nav><a href="/">Home</a> <a href="/dashboard">Dashboard</a></nav>
      <main id="app">
        <h1>Checkout</h1>
        <p>Item: Widget Pro</p>
        <p>Total: $49</p>
        <button id="go-rename">Next</button>
        <button id="create">Create Project</button>
        <button id="collapse">Trigger Boundary</button>
        <button id="open-popup">Open Popup</button>
      </main>
      <script>
        document.getElementById('collapse').addEventListener('click', () => {
          console.error('React caught error in CheckoutBoundary', new Error('Simulated render crash'));
          document.getElementById('app').innerHTML = '<h2>Something went wrong</h2><button>Retry</button>';
        });
        document.getElementById('open-popup').addEventListener('click', () => {
          window.open('/popup', 'spikePopup', 'width=400,height=300');
        });
        document.getElementById('go-rename').addEventListener('click', () => {
          window.statusText = 'ok';
        });
        window.runScenario = async (name) => {
          if (name === 'graphql') {
            await fetch('${api}/graphql?empty=1', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer CANARY_JWT.aaa.bbb' }, body: JSON.stringify({ query: '{ ping }' }) });
            await fetch('${api}/graphql', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer CANARY_JWT.aaa.bbb' }, body: JSON.stringify({ query: 'mutation { lock }' }) });
          } else if (name === 'rsc') {
            await fetch('${api}/action', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8', 'Next-Action': 'abc123' }, body: '[]' });
          } else if (name === 'boom500') {
            await fetch('${api}/boom');
          } else if (name === 'pageerror') {
            console.warn('Minor warning before crash');
            console.error('App fatal console error', { detail: 'bad state' });
            setTimeout(() => { throw new Error('Uncaught boom in render'); }, 10);
          } else if (name === 'large') {
            for (const size of [500_000, 1_200_000, 3_000_000, 6_000_000, 12_000_000]) {
              await fetch('${api}/large?bytes=' + size).then(r => r.text());
            }
          } else if (name === 'binary') {
            await fetch('${api}/png').then(r => r.arrayBuffer());
            await fetch('${api}/bin?bytes=131072&ct=application/octet-stream').then(r => r.arrayBuffer());
            await fetch('${api}/bin?bytes=65536&ct=font/woff2').then(r => r.arrayBuffer());
          } else if (name === 'abort') {
            const c = new AbortController();
            setTimeout(() => c.abort(), 50);
            fetch('${api}/slow-abort', { signal: c.signal }).catch(() => {});
            fetch('${api}/socket-drop').catch(() => {});
          }
        };
      </script>
    </body></html>`);
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!doctype html><html><head><title>Spike Home</title></head><body><h1>Home</h1><a href="/page-a">Go</a></body></html>`);
});

await Promise.all([
  new Promise((r) => apiServer.listen(API_PORT, '127.0.0.1', r)),
  new Promise((r) => uiServer.listen(UI_PORT, '127.0.0.1', r)),
]);
console.log(`spike servers ready: ui=http://127.0.0.1:${UI_PORT} api=http://127.0.0.1:${API_PORT}`);
process.on('SIGTERM', () => { apiServer.close(); uiServer.close(); });
process.on('SIGINT', () => { apiServer.close(); uiServer.close(); });
