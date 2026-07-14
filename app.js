#!/usr/bin/env node

const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');
const { createServer } = require('./lib/server');

// ── 加载配置 ──────────────────────────────────────────
const configPath = path.resolve(__dirname, 'config.yaml');

if (!fs.existsSync(configPath)) {
  console.error(`❌ 配置文件不存在: ${configPath}`);
  process.exit(1);
}

let config;
try {
  config = yaml.load(fs.readFileSync(configPath, 'utf8'));
} catch (err) {
  console.error('❌ 配置文件解析失败:', err.message);
  process.exit(1);
}

if (!config.routes?.length) {
  console.warn('⚠️  配置中没有任何路由');
}

// ── 启动服务 ──────────────────────────────────────────
createServer(config);
