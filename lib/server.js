const http = require('http');
const express = require('express');
const deliverer = require('./deliverer');
const { createRouter } = require('./router');
const { renderPrometheus } = require('./aggregator');

/**
 * 创建 Express 应用（路由表通过 getRegistry 动态获取，支持热加载）
 * @param {Function} getRegistry 返回当前路由表
 */
function createApp(getRegistry) {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  // 健康检查
  app.get('/health', (_req, res) => {
    const registry = getRegistry();
    const s = deliverer.stats();
    res.json({
      status: 'ok',
      pid: process.pid,
      routes: registry.routes.size,
      queue_depth: s.queue_depth,
      inflight: s.inflight,
    });
  });

  // 业务路由（动态分发）
  app.use('/', createRouter(getRegistry));

  // 404
  app.use((_req, res) => res.status(404).json({ error: 'not found' }));

  // 请求体解析错误等统一返回 JSON
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    res.status(err.status || 400).json({ error: 'bad request', detail: err.message });
  });

  return app;
}

/**
 * 启动 HTTP 服务
 */
function startServer(getRegistry, port) {
  const app = createApp(getRegistry);
  return app.listen(port, () => {
    console.log(`🚀 worker ${process.pid} 监听 :${port}`);
  });
}

/**
 * 主进程指标服务：在独立端口暴露汇总后的 /metrics（Prometheus 文本）与 /health。
 * 端口为 0 时不启动。
 */
function startMetricsServer(aggregator, port) {
  if (!port) return null;

  const server = http.createServer((req, res) => {
    const url = (req.url || '').split('?')[0];

    if (url === '/metrics') {
      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8' });
      res.end(renderPrometheus(aggregator.snapshot()));
      return;
    }

    if (url === '/health') {
      const s = aggregator.snapshot();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        status: 'ok',
        workers: s.workers,
        queue_depth: s.stats.queue_depth,
        inflight: s.stats.inflight,
      }));
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });

  server.on('error', (err) => {
    console.error(`⚠️  metrics server 启动失败 (:${port}):`, err.message);
  });
  server.listen(port, () => {
    console.log(`📊 metrics 监听 :${port}`);
  });

  return server;
}

module.exports = { createApp, startServer, startMetricsServer };
