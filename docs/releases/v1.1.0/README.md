# v1.1.0

2026-12-08

## 概要

异步投递 + 多核处理，新增限流、合并、重试、热加载和汇总指标；部署迁移到 helm-charts。

## 新增

- 异步投递：入口立即返回 `202`，有界队列、失败重试、出站连接池
- 多 worker：`workers`（`0` 用满 CPU）
- 消息合并与令牌桶限流
- 配置热加载：目录监听 / `SIGHUP`
- `/metrics`：主进程汇总所有 worker，Prometheus 文本，默认 `9090`（`metrics_port`）

## 变更

- `config.yaml.example` → `config.yaml.default`
- 移除 `deploy/`，改用 Helm：https://github.com/jory-callan/helm-charts

## 升级

1. `cp config.yaml.default config.yaml`，修改 `webhook_url`
2. `helm install webhook2im ./charts/generic-app -f apps/webhook2im/values.yaml`
3. 验证：`curl http://<host>:9090/metrics`
