#!/usr/bin/env bash
# 端到端压测：mock 后端（多进程）+ 服务（多 worker）+ 压测客户端。
# 不使用真实 IM，仅测量本服务吞吐。
# 用法: WORKERS=2 bash scripts/bench.sh [时长秒=5] [并发=200]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
APP_PORT=3999
MOCK_PORT=9989
DURATION="${1:-5}"
CONCURRENCY="${2:-200}"
WORKERS="${WORKERS:-2}"
MOCK_WORKERS="${MOCK_WORKERS:-4}"

APP_PID=""
cleanup() {
  [ -n "$APP_PID" ] && kill "$APP_PID" 2>/dev/null || true
  pkill -f "$TMP/bench-mock.js" 2>/dev/null || true
  rm -rf "$TMP"
}
trap cleanup EXIT

# ── mock 后端（cluster，避免 mock 成为瓶颈）──────────────
cat > "$TMP/bench-mock.js" <<'JS'
const cluster = require('cluster');
const http = require('http');
if (cluster.isPrimary) {
  const n = Number(process.env.MOCK_WORKERS || 4);
  for (let i = 0; i < n; i++) cluster.fork();
} else {
  http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  }).listen(Number(process.env.MOCK_PORT || 9989));
}
JS

# ── 压测配置：关闭合并、放开限流与并发，测真实吞吐 ─────────
cat > "$TMP/config.yaml" <<YAML
port: $APP_PORT
workers: $WORKERS
timeout_ms: 10000
concurrency: 64
max_pending: 200000
rate_limit: { per_minute: 0 }
coalesce: { enabled: false }
routes:
  - path: /bench
    transform: |
      {{message}}
    outputs:
      - type: feishu-text
        webhook_url: "http://127.0.0.1:$MOCK_PORT/hook"
YAML

MOCK_PORT=$MOCK_PORT MOCK_WORKERS=$MOCK_WORKERS node "$TMP/bench-mock.js" > "$TMP/mock.log" 2>&1 &
CONFIG_PATH="$TMP/config.yaml" WORKERS="$WORKERS" node "$ROOT/app.js" > "$TMP/app.log" 2>&1 & APP_PID=$!
sleep 1.5

echo ">> WORKERS=$WORKERS, mock=$MOCK_WORKERS, duration=${DURATION}s, concurrency=$CONCURRENCY"
curl -sf "http://127.0.0.1:$APP_PORT/health" >/dev/null || { echo "❌ 服务未启动"; cat "$TMP/app.log"; exit 1; }

node "$ROOT/scripts/bench.js" "http://127.0.0.1:$APP_PORT/bench" "$DURATION" "$CONCURRENCY" '{"message":"hello","status":"firing"}'

echo ">> /metrics"
curl -sf "http://127.0.0.1:$APP_PORT/metrics"
echo
