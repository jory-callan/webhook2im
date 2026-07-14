const express = require('express');
const { registerRoutes } = require('./router');

/**
 * 创建并启动 Express 服务
 * @param {object} config  解析后的配置对象
 * @returns {object}        { app, server }
 */
function createServer(config) {
  const app = express();

  // 解析 JSON body（最大 1MB）
  app.use(express.json({ limit: '1mb' }));

  // 健康检查
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', routes: config.routes.length });
  });

  // 注册路由
  console.log('📡 注册路由:');
  registerRoutes(app, config.routes);

  // 404
  app.use((_req, res) => {
    res.status(404).json({ error: 'not found' });
  });

  const server = app.listen(config.port, () => {
    console.log(`\n🚀 webhook2im 启动成功  :${config.port}`);
    console.log(`  健康检查: http://localhost:${config.port}/health`);
  });

  return { app, server };
}

module.exports = { createServer };
