const http = require('http');
const https = require('https');

// 出站连接池：复用 TCP/TLS 连接，避免高 QPS 下反复握手和端口耗尽
const httpAgent = new http.Agent({
  keepAlive: true,
  maxSockets: 1024,
  maxFreeSockets: 128,
  scheduling: 'lifo',
});
const httpsAgent = new https.Agent({
  keepAlive: true,
  maxSockets: 1024,
  maxFreeSockets: 128,
  scheduling: 'lifo',
});

/**
 * 发送单次 HTTP POST（不做重试，重试由 deliverer 负责）
 * @returns {Promise<{ok:boolean,status:number,data:string,error?:string,retryAfterMs?:number}>}
 */
function post(url, body, timeoutMs = 10000) {
  return new Promise((resolve) => {
    let urlObj;
    try {
      urlObj = new URL(url);
    } catch (_e) {
      resolve({ ok: false, status: 0, data: '', error: 'invalid url' });
      return;
    }

    const isHttps = urlObj.protocol === 'https:';
    const client = isHttps ? https : http;
    const agent = isHttps ? httpsAgent : httpAgent;
    const payload = JSON.stringify(body);

    const options = {
      hostname: urlObj.hostname,
      port: urlObj.port || (isHttps ? 443 : 80),
      path: urlObj.pathname + urlObj.search,
      method: 'POST',
      agent,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
      },
      timeout: timeoutMs,
    };

    const req = client.request(options, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const data = Buffer.concat(chunks).toString();
        let retryAfterMs = 0;
        if (res.statusCode === 429 && res.headers['retry-after']) {
          const secs = parseInt(res.headers['retry-after'], 10);
          if (!isNaN(secs)) retryAfterMs = secs * 1000;
        }
        resolve({ ok: res.statusCode < 400, status: res.statusCode, data, retryAfterMs });
      });
    });

    req.on('error', (err) => resolve({ ok: false, status: 0, data: '', error: err.message }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, status: 0, data: '', error: 'timeout' });
    });

    req.write(payload);
    req.end();
  });
}

module.exports = { post };
