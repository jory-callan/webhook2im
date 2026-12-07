# scripts

- `smoke.sh` — 冒烟测试（mock 后端）：`bash scripts/smoke.sh`
- `bench.sh` — 端到端压测：`WORKERS=2 bash scripts/bench.sh [秒=5] [并发=200]`

`bench.js` 是 `bench.sh` 使用的负载生成器，一般无需直接调用。
