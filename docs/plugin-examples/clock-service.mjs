// Local, read-only service shared by the two external plugin examples.
import http from 'node:http';

const token = process.env.CLOCK_TOKEN;
if (!token || !/^[a-f0-9]{64}$/.test(token)) throw new Error('Set CLOCK_TOKEN to 32 random bytes in lowercase hex');
http.createServer(async (req, res) => {
  if (req.headers.origin || req.headers.authorization !== `Bearer ${token}`) return res.writeHead(401).end();
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'GET' && req.url === '/health') return res.end('{}');
  if (req.method !== 'POST' || req.url !== '/invoke') return res.writeHead(404).end();
  try {
    let text = '';
    for await (const chunk of req.setEncoding('utf8')) {
      text += chunk;
      if (text.length > 65536) return res.writeHead(413).end();
    }
    if (JSON.parse(text).tool === 'now') return res.end(JSON.stringify({utc:new Date().toISOString()}));
  } catch { /* Invalid requests have no effect. */ }
  res.writeHead(400).end();
}).listen(Number(process.env.CLOCK_PORT ?? 4795), '127.0.0.1', function () {
  console.log(`Clock: http://127.0.0.1:${this.address().port}`);
});
