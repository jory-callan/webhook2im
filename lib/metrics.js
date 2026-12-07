// 轻量计数器，供 /metrics 暴露
const counters = Object.create(null);

function inc(name, n = 1) {
  counters[name] = (counters[name] || 0) + n;
}

function snapshot() {
  return Object.assign({}, counters);
}

module.exports = { inc, snapshot };
