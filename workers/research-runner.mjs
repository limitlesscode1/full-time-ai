// Full Time AI research queue runner for a Render Background Worker.
// Polls only the internal research queue every 10 seconds. It does NOT poll external sites.
import { createServer } from 'node:http';

const endpoint = process.env.RESEARCH_WORKER_URL;
const secret = process.env.RESEARCH_WORKER_SECRET;
const intervalMs = Math.max(10000, Number(process.env.RESEARCH_POLL_INTERVAL_MS || 10000));
const batchSize = Math.max(1, Math.min(5, Number(process.env.RESEARCH_BATCH_SIZE || 3)));
if (!endpoint || !secret) {
  console.error('Missing RESEARCH_WORKER_URL or RESEARCH_WORKER_SECRET.');
  process.exit(1);
}
let lastRun = null;
let lastError = null;
let running = false;
let processed = 0;

const server = createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(lastError ? 503 : 200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: !lastError, running, lastRun, processed, lastError }));
    return;
  }
  res.writeHead(404); res.end('Not found');
});
server.listen(Number(process.env.PORT || 10000), '0.0.0.0');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function tick() {
  if (running) return;
  running = true;
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let response;
    try {
      response = await fetch(endpoint.replace(/\/$/, '') + '/functions/v1/research-worker?action=run', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-research-worker-secret': secret },
        body: JSON.stringify({ batch_size: batchSize }),
        signal: controller.signal,
      });
    } finally { clearTimeout(timeout); }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error || `Research worker returned HTTP ${response.status}`);
    processed += (body.results || []).filter(x => x.processed).length;
    lastError = null;
    lastRun = new Date().toISOString();
  } catch (error) {
    lastError = String(error?.message || error).slice(0, 500);
    console.error('Research queue cycle failed:', lastError);
  } finally { running = false; }
}
console.log(`Full Time AI research runner started; queue interval=${intervalMs}ms, batch=${batchSize}`);
while (true) {
  await tick();
  await sleep(intervalMs);
}
