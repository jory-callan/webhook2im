#!/usr/bin/env bash
# 冒烟测试：启动 mock 后端 + 服务，验证 /health、转发、热加载。
# 用法：bash scripts/smoke.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
APP_PID=""
MOCK_PID=""
APP_PORT=3999
MOCK_PORT=9989

cleanup() {
  [ -n "$APP_PID" ] && kill "$APP_PID" 2>/dev/null || true
  [ -n "$MOCK_PID" ] && kill "$MOCK_PID" 2>/dev/null || true
  rm -rf "$TMP"
}
trap cleanup EXIT

fail() { echo "❌ $1"; echo "--- app.log ---"; cat "$TMP/app.log" 2>/dev/null || true; exit 1; }

# ── mock 后端（记录收到的次数和最后一条 body）──────────────
cat > "$TMP/mock.js" <<'JS'
const http = require('http');
let count = 0, last = null;
http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.url === '/count') { res.end(JSON.stringify({ count, last })); return; }
    count++; last = body;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
  });
}).listen(Number(process.env.MOCK_PORT || 9989), () => console.log('mock ready'));
JS

# ── 临时配置 ────────────────────────────────────────────
cat > "$TMP/config.yaml" <<YAML
port: $APP_PORT
workers: 1
timeout_ms: 5000
coalesce:
  enabled: false
routes:
  - path: /test
    transform: |
      [{{upper status}}] {{message}}
    outputs:
      - type: feishu-text
        webhook_url: "http://127.0.0.1:$MOCK_PORT/hook"
YAML

MOCK_PORT=$MOCK_PORT node "$TMP/mock.js" > "$TMP/mock.log" 2>&1 & MOCK_PID=$!
CONFIG_PATH="$TMP/config.yaml" WORKERS=1 node "$ROOT/app.js" > "$TMP/app.log" 2>&1 & APP_PID=$!
sleep 1.2

# ── 1. 健康检查 ─────────────────────────────────────────
echo "1) /health"
HEALTH="$(curl -sf "http://127.0.0.1:$APP_PORT/health")" || fail "服务未启动"
echo "   $HEALTH"
echo "$HEALTH" | grep -q '"routes":1' || fail "初始路由数应为 1"

# ── 2. 转发 ─────────────────────────────────────────────
echo "2) 转发 /test"
RESP="$(curl -sf -X POST "http://127.0.0.1:$APP_PORT/test" -H 'Content-Type: application/json' -d '{"status":"firing","message":"hello"}')" || fail "POST 失败"
echo "   response: $RESP"
sleep 0.4
COUNT="$(curl -sf "http://127.0.0.1:$MOCK_PORT/count")"
echo "   mock: $COUNT"
echo "$COUNT" | grep -q '"count":1' || fail "mock 未收到 1 条"
echo "$COUNT" | grep -q '\[FIRING\] hello' || fail "渲染结果不正确（upper helper 未生效？）"

# ── 3. 热加载（新增路由，无需重启）──────────────────────
echo "3) 热加载新路由 /hot"
cat >> "$TMP/config.yaml" <<YAML
  - path: /hot
    transform: |
      hot: {{message}}
    outputs:
      - type: feishu-text
        webhook_url: "http://127.0.0.1:$MOCK_PORT/hook"
YAML
sleep 1.5
HEALTH2="$(curl -sf "http://127.0.0.1:$APP_PORT/health")"
echo "   $HEALTH2"
echo "$HEALTH2" | grep -q '"routes":2' || fail "热加载后路由数应为 2"
curl -sf -X POST "http://127.0.0.1:$APP_PORT/hot" -H 'Content-Type: application/json' -d '{"message":"reloaded"}' >/dev/null || fail "/hot 不可用"

# ── 4. metrics ──────────────────────────────────────────
echo "4) /metrics"
curl -sf "http://127.0.0.1:$APP_PORT/metrics" || fail "metrics 不可用"
echo

echo "✅ 冒烟测试全部通过"
