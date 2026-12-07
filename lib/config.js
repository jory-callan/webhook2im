const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { compile } = require('./renderer');
const { getFormatter } = require('./formatters');

// output 里这些字段是「控制字段」，不应作为模板 extra 渲染
const CONTROL_KEYS = new Set([
  'type', 'webhook_url',
  'rate_limit', 'coalesce', 'retry',
  'timeout_ms', 'concurrency', 'max_pending',
]);

function normalizeCoalesce(c) {
  if (c === false || c == null) return { enabled: false, windowMs: 0, max: 1 };
  if (c === true) return { enabled: true, windowMs: 100, max: 20 };
  return {
    enabled: c.enabled !== false,
    windowMs: c.window_ms ?? 100,
    max: c.max ?? 20,
  };
}

/**
 * 把原始配置编译成运行时路由表（模板只编译一次）
 */
function buildRegistry(config) {
  const routes = new Map();

  const defaults = {
    rate: Object.assign({ per_minute: 0, burst: 5 }, config.rate_limit || {}),
    coalesceRaw: config.coalesce ?? { enabled: true, window_ms: 100, max: 20 },
    retry: Object.assign({ max_attempts: 3, base_delay_ms: 200, max_delay_ms: 2000 }, config.retry || {}),
    timeout: config.timeout_ms || 10000,
    concurrency: config.concurrency || 16,
    maxPending: config.max_pending || 10000,
  };

  for (const route of config.routes || []) {
    const { path: routePath, transform, outputs } = route;

    if (!routePath || !transform || !outputs?.length) {
      console.warn(`⚠️  跳过无效路由: ${JSON.stringify({ path: routePath, hasTransform: !!transform, outputsCount: outputs?.length })}`);
      continue;
    }

    const compiled = compile(transform);
    const outs = [];

    for (const output of outputs) {
      const { type, webhook_url, ...extra } = output;
      const formatter = getFormatter(type);
      if (!formatter) {
        console.warn(`⚠️  未知 formatter type: ${type} (route ${routePath})`);
        continue;
      }
      if (!webhook_url) {
        console.warn(`⚠️  output 缺少 webhook_url: ${type} (route ${routePath})`);
        continue;
      }

      // 预编译 extra 中的模板字段（如 title）
      const extraEntries = [];
      for (const [key, val] of Object.entries(extra)) {
        if (CONTROL_KEYS.has(key)) continue;
        extraEntries.push([key, typeof val === 'string' ? compile(val) : val]);
      }

      const rate = Object.assign({}, defaults.rate, output.rate_limit || {});
      const coalesce = normalizeCoalesce(output.coalesce ?? defaults.coalesceRaw);
      const retry = Object.assign({}, defaults.retry, output.retry || {});

      outs.push({
        key: `${type}|${webhook_url}`,
        type,
        webhook_url,
        formatter,
        extraEntries,
        routePath,
        rate,
        coalesce,
        retry,
        timeout: output.timeout_ms || defaults.timeout,
        concurrency: output.concurrency || defaults.concurrency,
        maxPending: output.max_pending || defaults.maxPending,
      });
    }

    routes.set(routePath, { path: routePath, compiled, outputs: outs });
  }

  return {
    routes,
    raw: config,
    port: config.port || 3000,
    workers: config.workers || 0,
  };
}

/**
 * 从磁盘读取并解析配置
 */
function loadConfig(configPath) {
  const text = fs.readFileSync(configPath, 'utf8');
  const cfg = yaml.load(text);
  if (!cfg || typeof cfg !== 'object') throw new Error('配置为空或格式错误');
  return cfg;
}

/**
 * 监听配置文件所在目录（而非文件本身），以兼容 k8s Secret 卷的软链原子替换
 * @returns {fs.FSWatcher|null}
 */
function watchConfig(configPath, onChange, log = console) {
  const dir = path.dirname(configPath);
  const base = path.basename(configPath);
  let timer = null;

  const trigger = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      try {
        onChange();
      } catch (err) {
        log.error('❌ 配置热加载失败，保留旧配置:', err.message);
      }
    }, 300);
  };

  try {
    const watcher = fs.watch(dir, (_event, filename) => {
      const name = filename ? String(filename) : '';
      // 目标文件本身，或 k8s 的 ..data 软链（../..data/config.yaml）
      if (!name || name === base || name.startsWith('..') || name.endsWith(base)) {
        trigger();
      }
    });
    watcher.on('error', (err) => log.warn('⚠️  配置文件监听出错:', err.message));
    return watcher;
  } catch (err) {
    log.warn('⚠️  无法监听配置文件变更（热加载不可用）:', err.message);
    return null;
  }
}

module.exports = { buildRegistry, loadConfig, watchConfig };
