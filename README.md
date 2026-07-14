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

# 修改配置
vim config.yaml

# 启动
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
curl http://localhost:3000/health
```
