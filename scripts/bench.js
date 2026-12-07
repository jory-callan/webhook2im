#!/usr/bin/env node
// 简单 HTTP 压测客户端（keep-alive 复用连接）
// 用法: node bench.js <url> <durationSec> <concurrency> [jsonBody]
const http = require('http');

const url = process.argv[2];
const durationSec = Number(process.argv[3] || 5);
const concurrency = Number(process.argv[4] || 200);
const bodyStr = process.argv[5] || '{"status":"firing","message":"bench","alerts":[]}';
const body = Buffer.from(bodyStr);

if (!url) {
  console.error('usage: node bench.js <url> <durationSec> <concurrency> [jsonBody]');
  process.exit(1);
}

const target = new URL(url);
const agent = new http.Agent({ keepAlive: true, maxSockets: concurrency });
const options = {
  hostname: target.hostname,
  port: target.port || 80,
  path: target.pathname + target.search,
  method: 'POST',
  agent,
  headers: { 'Content-Type': 'application/json', 'Content-Length': body.length },
};

let done = 0;
let errors = 0;
const statuses = {};
const lat = [];

function oneRequest() {
  return new Promise((resolve) => {
    const t0 = process.hrtime.bigint();
    const req = http.request(options, (res) => {
      res.resume();
      res.on('end', () => {
        lat.push(Number(process.hrtime.bigint() - t0) / 1e6);
        statuses[res.statusCode] = (statuses[res.statusCode] || 0) + 1;
        done++;
        resolve();
      });
    });
    req.on('error', () => {
      errors++;
      done++;
      resolve();
    });
    req.end(body);
  });
}

async function worker(endTs) {
  while (Date.now() < endTs) {
    await oneRequest();
  }
}

function pct(sorted, p) {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[i];
}

(async () => {
  const start = Date.now();
  const endTs = start + durationSec * 1000;
  await Promise.all(Array.from({ length: concurrency }, () => worker(endTs)));
  const elapsed = (Date.now() - start) / 1000;

  lat.sort((a, b) => a - b);
  const result = {
    concurrency,
    elapsed_s: Number(elapsed.toFixed(2)),
    total: done,
    errors,
    qps: Math.round(done / elapsed),
    statuses,
    latency_ms: {
      p50: Number(pct(lat, 50).toFixed(2)),
      p90: Number(pct(lat, 90).toFixed(2)),
      p99: Number(pct(lat, 99).toFixed(2)),
      max: Number((lat[lat.length - 1] || 0).toFixed(2)),
    },
  };
  console.log(JSON.stringify(result, null, 2));
})();
