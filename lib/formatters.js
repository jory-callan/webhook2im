/**
 * IM 平台消息格式包装器
 *
 * 每个 formatter 接收 (text, extra)
 *   - text:   transform 渲染后的纯文本
 *   - extra:  output 中除 type/webhook_url 外的额外字段（如 title）
 * 返回: 待发送的 HTTP body (object)
 */

const formatters = {
  // ── 飞书 ──────────────────────────────────────────
  'feishu-text'(text) {
    return { msg_type: 'text', content: { text } };
  },

  'feishu-card'(text) {
    return {
      msg_type: 'interactive',
      card: {
        header: { title: { tag: 'plain_text', content: '告警通知' } },
        elements: [{ tag: 'div', text: { tag: 'lark_md', content: text } }],
      },
    };
  },

  // ── 钉钉 ──────────────────────────────────────────
  'dingtalk-text'(text) {
    return { msgtype: 'text', text: { content: text } };
  },

  'dingtalk-markdown'(text, extra) {
    return {
      msgtype: 'markdown',
      markdown: {
        title: extra?.title || '通知',
        text,
      },
    };
  },

  // ── 企业微信 ──────────────────────────────────────
  'wework-text'(text) {
    return { msgtype: 'text', text: { content: text } };
  },

  'wework-markdown'(text) {
    return { msgtype: 'markdown', markdown: { content: text } };
  },
};

/**
 * 根据 type 获取对应的 formatter
 * @param {string} type
 * @returns {Function|undefined}
 */
function getFormatter(type) {
  return formatters[type];
}

/**
 * 获取所有已注册的 type 列表
 */
function listTypes() {
  return Object.keys(formatters);
}

module.exports = { getFormatter, listTypes };
