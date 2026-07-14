const { render } = require('./renderer');
const { getFormatter } = require('./formatters');
const { post } = require('./forwarder');

/**
 * 注册路由到 Express 实例
 * @param {object} app    Express 实例
 * @param {Array}  routes  config.yaml 中的 routes 数组
 */
function registerRoutes(app, routes) {
  for (const route of routes) {
    const { path, transform, outputs } = route;

    if (!path || !transform || !outputs?.length) {
      console.warn(`⚠️  跳过无效路由: ${JSON.stringify({ path, hasTransform: !!transform, outputsCount: outputs?.length })}`);
      continue;
    }

    app.post(path, async (req, res) => {
      const payload = req.body || {};
      const results = [];

      // 1. Transform: 渲染纯文本
      const text = render(transform, payload);

      if (!text) {
        console.warn(`[${path}] transform 渲染结果为空`);
        res.json({ ok: true, skipped: 'empty transform' });
        return;
      }

      // 2. Output: 遍历所有目标发送
      for (const output of outputs) {
        const { type, webhook_url, ...extra } = output;
        const formatter = getFormatter(type);

        if (!formatter) {
          results.push({ type, error: `unknown formatter type: ${type}` });
          continue;
        }

        // 2a. 渲染 extra 中的模板字段（如 title）
        const renderedExtra = {};
        for (const [key, val] of Object.entries(extra)) {
          if (key === 'webhook_url') continue;
          renderedExtra[key] = typeof val === 'string' ? render(val, payload) : val;
        }

        // 2b. 格式化消息体
        const body = formatter(text, renderedExtra);

        // 2c. 发送
        const result = await post(webhook_url, body);
        results.push({ type, webhook_url, ...result });
      }

      // 3. 返回结果
      res.json({ ok: true, results });
    });

    console.log(`  POST ${path}  →  ${outputs.map(o => o.type).join(', ')}`);
  }
}

module.exports = { registerRoutes };
