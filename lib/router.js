const express = require('express');
const { render } = require('./renderer');
const deliverer = require('./deliverer');
const metrics = require('./metrics');

/**
 * 动态路由：所有 POST 都由这里按当前（可热更新）的路由表分发。
 * 入口只做「渲染 + 入队」，投递异步进行，因此能快速返回 202。
 * @param {Function} getRegistry 返回当前路由表 { routes: Map }
 */
function createRouter(getRegistry) {
  const router = express.Router();

  router.post('*', (req, res) => {
    const registry = getRegistry();
    const route = registry.routes.get(req.path);

    if (!route) {
      res.status(404).json({ error: 'not found' });
      return;
    }

    metrics.inc('received');
    const payload = req.body || {};

    // 1. Transform：用预编译模板渲染
    const text = render(route.compiled, payload);
    if (!text) {
      res.json({ ok: true, skipped: 'empty transform' });
      return;
    }
    metrics.inc('rendered');

    // 2. Output：渲染 extra 模板字段后逐个入队（不阻塞）
    for (const out of route.outputs) {
      const extra = {};
      for (const [key, val] of out.extraEntries) {
        extra[key] = typeof val === 'function' ? render(val, payload) : val;
      }
      deliverer.enqueue(out, text, extra);
    }

    // 3. 立即返回，投递由后台 worker 完成
    res.status(202).json({ ok: true, queued: route.outputs.length });
  });

  return router;
}

module.exports = { createRouter };
