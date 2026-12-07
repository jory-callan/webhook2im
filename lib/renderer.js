const Handlebars = require('handlebars');

// ── 注册内置 helper ────────────────────────────────────
Handlebars.registerHelper('upper', (v) => (v || '').toString().toUpperCase());
Handlebars.registerHelper('lower', (v) => (v || '').toString().toLowerCase());
Handlebars.registerHelper('eq', (a, b) => a === b);
Handlebars.registerHelper('ne', (a, b) => a !== b);
Handlebars.registerHelper('default', (v, def) => v ?? def);
Handlebars.registerHelper('json', (v) => JSON.stringify(v, null, 2));

// 数组长度
Handlebars.registerHelper('len', (v) => (Array.isArray(v) ? v.length : 0));

// ISO 时间 -> 可读格式 (2026-07-13 16:20:00)
Handlebars.registerHelper('datetime', (v) => {
  if (!v) return '-';
  const d = new Date(v);
  if (isNaN(d.getTime())) return v;
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
});

// 按 severity 返回图标
Handlebars.registerHelper('severity_icon', (v) => {
  switch ((v || '').toLowerCase()) {
    case 'critical': return '🔴';
    case 'warning':  return '🟡';
    case 'info':     return '🔵';
    default:         return '⚪';
  }
});

// 截取字符串 (用于过长的 instance/pod 名)
Handlebars.registerHelper('truncate', (v, max) => {
  if (!v) return '-';
  max = parseInt(max, 10) || 80;
  return v.length > max ? v.slice(0, max) + '...' : v;
});

/**
 * 预编译模板（启动 / 热加载时调用一次）
 * @param {string} template Handlebars 模板字符串
 * @returns {Function|null} 编译后的渲染函数
 */
function compile(template) {
  if (!template) return null;
  return Handlebars.compile(template, { noEscape: true });
}

/**
 * 用预编译的模板函数渲染文本
 * @param {Function|null} compiled 预编译模板
 * @param {object} data 模板数据（原始 webhook payload）
 * @returns {string}
 */
function render(compiled, data) {
  if (!compiled) return '';
  return compiled(data || {});
}

module.exports = { compile, render };
