#!/usr/bin/env node

const path = require('path');
const cluster = require('cluster');
const os = require('os');
const { loadConfig, buildRegistry, watchConfig } = require('./lib/config');
const { startServer, startMetricsServer } = require('./lib/server');
const { createAggregator } = require('./lib/aggregator');
const metrics = require('./lib/metrics');
const deliverer = require('./lib/deliverer');

const configPath = process.env.CONFIG_PATH || path.resolve(__dirname, 'config.yaml');

function loadPrimaryConfig() {
  try {
    return loadConfig(configPath);
  } catch (err) {
    console.error('❌ 配置加载失败:', err.message);
    process.exit(1);
  }
}

// 主进程：按 CPU 核心数 fork workers，充分利用多核
function resolveWorkerCount(cfg) {
  const fromEnv = process.env.WORKERS ? parseInt(process.env.WORKERS, 10) : 0;
  const wanted = fromEnv > 0 ? fromEnv : (cfg.workers || 0);
  return wanted > 0 ? wanted : os.cpus().length;
}

// 汇总指标端口：默认 9090，0 表示关闭
function resolveMetricsPort(cfg) {
  const raw = process.env.METRICS_PORT ?? cfg.metrics_port;
  if (raw === undefined || raw === null || raw === '') return 9090;
  const port = parseInt(raw, 10);
  return Number.isFinite(port) && port > 0 ? port : 0;
}

const baseConfig = cluster.isPrimary ? loadPrimaryConfig() : null;
const workerCount = cluster.isPrimary ? resolveWorkerCount(baseConfig) : 0;
const isCluster = cluster.isPrimary && workerCount > 1;

if (cluster.isPrimary) {
  const aggregator = createAggregator();

  // 单进程模式没有子 worker，直接读取本进程的统计
  if (!isCluster) {
    aggregator.setLocal(() => ({ counters: metrics.snapshot(), stats: deliverer.stats() }));
  }

  startMetricsServer(aggregator, resolveMetricsPort(baseConfig));

  if (isCluster) runPrimary(workerCount, aggregator);
  else startWorker();
} else {
  startWorker();
  startMetricsPush();
}

// ── 主进程：fork / 重启 / 信号转发 ──────────────────────
function runPrimary(count, aggregator) {
  console.log(`🚀 webhook2im 主进程启动，workers=${count}`);
  let shuttingDown = false;

  cluster.on('message', (worker, msg) => {
    if (msg && msg.type === 'metrics') aggregator.update(worker.process.pid, msg);
  });

  cluster.on('exit', (worker, code, signal) => {
    aggregator.remove(worker.process.pid);
    if (shuttingDown) return;
    console.warn(`⚠️  worker ${worker.process.pid} 退出 (code=${code}, signal=${signal})，重启中`);
    cluster.fork();
  });

  for (let i = 0; i < count; i++) cluster.fork();

  // 主进程收到 SIGHUP 时转发给所有 worker 触发配置重载
  process.on('SIGHUP', () => {
    for (const id in cluster.workers) cluster.workers[id].process.kill('SIGHUP');
  });

  const shutdown = () => {
    shuttingDown = true;
    for (const id in cluster.workers) cluster.workers[id].kill();
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

// ── Worker：加载配置、监听、热加载 ──────────────────────
function startWorker() {
  let registry;
  const getRegistry = () => registry;

  const reload = (initial) => {
    const cfg = loadConfig(configPath);
    const next = buildRegistry(cfg);
    registry = next; // 原子替换引用，后续请求立即使用新配置
    if (initial) {
      console.log(`📡 worker ${process.pid} 注册路由:`);
      for (const r of next.routes.values()) {
        console.log(`  POST ${r.path}  →  ${r.outputs.map((o) => o.type).join(', ')}`);
      }
    } else {
      console.log(`🔄 worker ${process.pid} 配置已热加载 (${next.routes.size} 条路由)`);
    }
  };

  try {
    reload(true);
  } catch (err) {
    console.error('❌ 配置加载失败:', err.message);
    process.exit(1);
  }

  const server = startServer(getRegistry, registry.port);

  watchConfig(configPath, () => reload(false));
  process.on('SIGHUP', () => {
    console.log(`🔄 worker ${process.pid} 收到 SIGHUP，重载配置`);
    try {
      reload(false);
    } catch (err) {
      console.error('❌ 配置重载失败，保留旧配置:', err.message);
    }
  });

  const close = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', close);
  process.on('SIGINT', close);
}

// ── Worker：定期把本进程的统计推给主进程做汇总 ──────────
function startMetricsPush() {
  if (!process.send) return;

  const push = () => {
    try {
      process.send({ type: 'metrics', counters: metrics.snapshot(), stats: deliverer.stats() });
    } catch (err) {
      // 主进程已退出，忽略
    }
  };

  push();
  setInterval(push, 1000).unref();
}
