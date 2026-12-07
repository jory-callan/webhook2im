const express = require('express');
const metrics = require('./metrics');
const deliverer = require('./deliverer');
const { createRouter } = require('./router');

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

  // 运行指标（队列/丢弃/成功/重试等）
  app.get('/metrics', (_req, res) => {
    res.json(Object.assign(metrics.snapshot(), deliverer.stats()));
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

module.exports = { createApp, startServer };
