// 主进程侧：汇总各 worker 通过 IPC 推送的计数器与当前 gauge。
// worker 退出时把其最后一次累计值并入 retired，避免汇总后的 counter 出现倒退。

function createAggregator() {
  const workers = new Map();
  const retired = Object.create(null);
  let localProvider = null;

  function update(pid, payload) {
    if (!payload) return;
    workers.set(pid, {
      counters: Object.assign({}, payload.counters || {}),
      stats: Object.assign({ destinations: 0, queue_depth: 0, inflight: 0 }, payload.stats || {}),
    });
  }

  function remove(pid) {
    const w = workers.get(pid);
    if (!w) return;
    for (const [name, value] of Object.entries(w.counters)) {
      retired[name] = (retired[name] || 0) + value;
    }
    workers.delete(pid);
  }

  function setLocal(fn) {
    localProvider = fn;
  }

  function snapshot() {
    const counters = Object.assign(Object.create(null), retired);
    const stats = { destinations: 0, queue_depth: 0, inflight: 0 };
    let count = 0;

    const add = (c, s) => {
      for (const [name, value] of Object.entries(c || {})) {
        counters[name] = (counters[name] || 0) + value;
      }
      stats.destinations += s?.destinations || 0;
      stats.queue_depth += s?.queue_depth || 0;
      stats.inflight += s?.inflight || 0;
      count++;
    };

    for (const w of workers.values()) add(w.counters, w.stats);
    if (localProvider) {
      const local = localProvider();
      add(local.counters, local.stats);
    }
    return { counters, stats, workers: count };
  }

  return { update, remove, setLocal, snapshot };
}

// Prometheus 文本格式（text/plain; version=0.0.4）
function renderPrometheus(snap) {
  const lines = [];

  const counters = Object.entries(snap.counters).sort(([a], [b]) => a.localeCompare(b));
  for (const [name, value] of counters) {
    const metric = `webhook2im_${name}_total`;
    lines.push(`# TYPE ${metric} counter`);
    lines.push(`${metric} ${value}`);
  }

  const gauges = {
    workers: snap.workers,
    destinations: snap.stats.destinations,
    queue_depth: snap.stats.queue_depth,
    inflight: snap.stats.inflight,
  };
  for (const [name, value] of Object.entries(gauges)) {
    const metric = `webhook2im_${name}`;
    lines.push(`# TYPE ${metric} gauge`);
    lines.push(`${metric} ${value}`);
  }

  return `${lines.join('\n')}\n`;
}

module.exports = { createAggregator, renderPrometheus };
