const http = require('http');
const https = require('https');

/**
 * 发送 HTTP POST 请求
 * @param {string} url     目标 URL
 * @param {object} body    JSON body
 * @param {object} [headers]  额外请求头
 * @returns {Promise<{ok:boolean, status:number, data:string}>}
 */
function post(url, body, headers = {}) {
  return new Promise((resolve) => {
    const isHttps = url.startsWith('https://');
    const client = isHttps ? https : http;

    const payload = JSON.stringify(body);
    const urlObj = new URL(url);

    const options = {
      hostname: urlObj.hostname,
      port: urlObj.port || (isHttps ? 443 : 80),
      path: urlObj.pathname + urlObj.search,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        ...headers,
      },
      timeout: 10000,
    };

    const req = client.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => { data += chunk; });
      res.on('end', () => {
        resolve({ ok: res.statusCode < 400, status: res.statusCode, data });
      });
    });

    req.on('error', (err) => {
      resolve({ ok: false, status: 0, data: err.message });
    });

    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, status: 0, data: 'timeout' });
    });

    req.write(payload);
    req.end();
  });
}

module.exports = { post };
