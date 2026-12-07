# webhook2im

Webhook → IM（飞书/钉钉/企业微信）转发服务。纯配置驱动，无需写代码。

## 架构

```
外部系统 (AlertManager / 任意)
    │ POST /<route-path>
    ▼
┌─────────────────────────────────────┐
│  webhook2im                         │
│                                     │
│  Transform (Handlebars 模板渲染)     │
│      ↓                              │
│  Formatter (按 type 包装 IM 格式)    │
│      ↓                              │
│  Forwarder (HTTP POST 到目标 URL)   │
└─────────────────────────────────────┘
```

## 快速开始

```bash
# 安装依赖
npm install

# 复制默认配置（含全部配置项及默认值）并修改 webhook_url
cp config.yaml.default config.yaml
vim config.yaml

# 启动（workers=0 时自动用满 CPU 核心）
npm start
```

## 配置

编辑 `config.yaml`：

```yaml
port: 3000

routes:
  - path: /alertmanager
    transform: |
      {{#if (eq status "resolved")}}✅ 告警已恢复 ({{len alerts}}条){{else}}🚨 告警触发 ({{len alerts}}条){{/if}}
      ━━━━━━━━━━━━━━━━━━━━━━━━━
      {{#each alerts}}
      {{severity_icon labels.severity}} [{{upper status}}] {{labels.alertname}}
      命名空间: {{default labels.namespace "-"}}
      实例: {{truncate (default labels.instance "-") 60}}
      描述: {{default annotations.description "-"}}
      当前值: {{default annotations.value "-"}}
      开始: {{datetime startsAt}}
      ───────────────────────────
      {{/each}}
    outputs:
      - type: feishu-text
        webhook_url: "https://open.feishu.cn/open-apis/bot/v2/hook/xxx"
```

### transform

Handlebars 模板，将原始 webhook JSON 渲染为纯文本。支持内置 helper：

| helper | 说明 | 示例 |
|--------|------|------|
| `upper` | 转大写 | `{{upper status}}` -> `FIRING` |
| `lower` | 转小写 | `{{lower status}}` |
| `eq` | 等于 | `{{#if (eq severity "critical")}}` |
| `ne` | 不等于 | `{{#if (ne severity "info")}}` |
| `default` | 默认值 | `{{default description "无描述"}}` |
| `json` | JSON 格式化 | `{{json alerts}}` |
| `len` | 数组长度 | `{{len alerts}}` |
| `datetime` | ISO 转可读时间 | `{{datetime startsAt}}` -> `2026-07-13 16:20:00` |
| `severity_icon` | 按 severity 返回图标 | `{{severity_icon labels.severity}}` -> `🔴` |
| `truncate` | 截断字符串 | `{{truncate instance 60}}` |

### outputs

| type | 平台 | 格式 | 额外字段 |
|------|------|------|---------|
| `feishu-text` | 飞书 | 纯文本 | — |
| `feishu-card` | 飞书 | 卡片 | — |
| `dingtalk-text` | 钉钉 | 纯文本 | — |
| `dingtalk-markdown` | 钉钉 | Markdown | `title` |
| `wework-text` | 企业微信 | 纯文本 | — |
| `wework-markdown` | 企业微信 | Markdown | — |

output 中的额外字段（如 `title`）也支持 Handlebars 模板渲染。

## 性能 / 限流 / 热加载

- **多核**：`workers`（或环境变量 `WORKERS`）控制 worker 数，`0` 表示用满所有 CPU 核心。
- **异步投递**：入口只做「渲染 + 入队」，立即返回 `202 { ok: true, queued }`；实际发送由后台并发 worker 完成。
- **有界队列**：每个目标 `max_pending` 上限，超限丢弃最旧消息，防止内存无限增长（计入 `dropped` 指标）。
- **合并（coalesce）**：窗口内的多条消息合并成一条发送，削峰并降低告警噪音；`enabled: false` 可关闭。
- **限流**：`rate_limit.per_minute`（`0` 为不限流，可按单个 output 覆盖），对 IM 平台限流做保护。
- **重试**：仅对网络错误 / `429` / `5xx` 做指数退避重试，`4xx` 不重试；总尝试次数受 `retry.max_attempts` 限制。
- **连接池**：出站使用 keep-alive 连接复用 + 超时，高 QPS 下避免反复握手和端口耗尽。
- **热加载**：修改配置文件无需重启。程序监听配置**目录**（兼容 k8s Secret 软链替换），也可发送 `SIGHUP` 触发；重载失败会保留旧配置。
- **可观测**：`GET /health` 返回本进程的路由数/队列深度/并发数；`GET /metrics` 由主进程在 `metrics_port`（默认 `9090`）暴露**所有 worker 汇总后**的 Prometheus 文本指标，`workers > 1` 时数据依然完整。

> k8s 中请将 Secret 以**目录**方式挂载（不要用 `subPath`），否则配置更新不会反映到容器内，热加载无法生效。

## 测试

```bash
# 启动服务
npm start

# 模拟 AlertManager 告警
curl -X POST http://localhost:3000/alertmanager \
  -H "Content-Type: application/json" \
  -d '{
    "status": "firing",
    "alerts": [{
      "labels": {"alertname": "CPU高", "severity": "critical"},
      "annotations": {"description": "CPU 使用率超过 90%"},
      "startsAt": "2025-01-01T00:00:00Z"
    }]
  }'
```

## 健康检查

```bash
# 业务端口：本进程健康状态
curl http://localhost:3000/health

# 指标端口：所有 worker 汇总后的 Prometheus 指标
curl http://localhost:9090/metrics
```

`metrics_port` 可用配置或环境变量 `METRICS_PORT` 覆盖，设为 `0` 关闭指标服务。
