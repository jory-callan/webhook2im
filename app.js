#!/usr/bin/env node

const path = require('path');
const cluster = require('cluster');
const os = require('os');
const { loadConfig, buildRegistry, watchConfig } = require('./lib/config');
const { startServer } = require('./lib/server');

const configPath = process.env.CONFIG_PATH || path.resolve(__dirname, 'config.yaml');

// ── 主进程：按 CPU 核心数 fork workers，充分利用多核 ──────────
function resolveWorkerCount() {
  try {
    const cfg = loadConfig(configPath);
    const fromEnv = process.env.WORKERS ? parseInt(process.env.WORKERS, 10) : 0;
    const wanted = fromEnv > 0 ? fromEnv : (cfg.workers || 0);
    return wanted > 0 ? wanted : os.cpus().length;
  } catch (err) {
    console.error('❌ 配置加载失败:', err.message);
    process.exit(1);
  }
}

const workerCount = cluster.isPrimary ? resolveWorkerCount() : 0;

if (cluster.isPrimary && workerCount > 1) {
  const workers = workerCount;
  console.log(`🚀 webhook2im 主进程启动，workers=${workers}`);
  let shuttingDown = false;

  for (let i = 0; i < workers; i++) cluster.fork();

  cluster.on('exit', (worker, code, signal) => {
    if (shuttingDown) return;
    console.warn(`⚠️  worker ${worker.process.pid} 退出 (code=${code}, signal=${signal})，重启中`);
    cluster.fork();
  });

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
} else {
  // ── Worker（或单进程模式）：加载配置、监听、热加载 ──────────
  startWorker();
}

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
