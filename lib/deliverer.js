const { post } = require('./forwarder');
const { TokenBucket, sleep } = require('./ratelimit');
const metrics = require('./metrics');

// 目标（type + webhook_url）-> Destination
const destinations = new Map();

class Destination {
  constructor(key) {
    this.key = key;
    this.pending = [];      // 待发送项 { text, extra }
    this.inFlight = 0;      // 当前并发中的批次
    this.timer = null;      // 合并窗口定时器
    this.bucket = new TokenBucket(0, 1);
    this.out = null;
  }

  // 每次 enqueue 都会用最新配置刷新（支持热加载改限流/合并参数）
  configure(out) {
    this.out = out;
    this.bucket.configure(out.rate?.per_minute || 0, out.rate?.burst || 1);
    this.concurrency = out.concurrency || 16;
    this.maxPending = out.maxPending || 10000;
    this.retry = out.retry || { max_attempts: 3, base_delay_ms: 200, max_delay_ms: 2000 };
    this.timeout = out.timeout || 10000;
    this.coalesce = out.coalesce || { enabled: false };
  }

  enqueue(text, extra) {
    // 有界队列：满了丢最旧，保证内存不无限增长
    if (this.pending.length >= this.maxPending) {
      this.pending.shift();
      metrics.inc('dropped');
    }
    this.pending.push({ text, extra });
    metrics.inc('enqueued');

    const c = this.coalesce;
    if (c.enabled && c.windowMs > 0) {
      // 合并窗口：窗口内的请求攒批后一次发送，削峰降噪
      if (!this.timer) {
        this.timer = setTimeout(() => {
          this.timer = null;
          this.pump();
        }, c.windowMs);
      }
    } else {
      this.pump();
    }
  }

  pump() {
    while (this.pending.length > 0 && this.inFlight < this.concurrency) {
      const take = this.coalesce.enabled && this.coalesce.max > 1
        ? Math.min(this.coalesce.max, this.pending.length)
        : 1;
      const batch = this.pending.splice(0, take);

      this.inFlight++;
      this._send(batch)
        .catch((err) => metrics.inc('send_internal_error') || console.error(`[${this.key}] 发送异常:`, err.message))
        .finally(() => {
          this.inFlight--;
          if (this.pending.length > 0) this.pump();
        });
    }
  }

  async _send(batch) {
    await this.bucket.acquire(); // 令牌桶限流

    const text = batch.length > 1
      ? batch.map((b) => b.text).join('\n\n')
      : batch[0].text;
    const extra = batch[batch.length - 1].extra;
    const body = this.out.formatter(text, extra);

    let attempt = 0;
    let delay = this.retry.base_delay_ms || 200;
    const maxAttempts = this.retry.max_attempts || 3;
    const maxDelay = this.retry.max_delay_ms || 2000;

    for (;;) {
      attempt++;
      const r = await post(this.out.webhook_url, body, this.timeout);

      if (r.ok) {
        metrics.inc('sent_ok');
        return;
      }

      const retryable = r.status === 0 || r.status === 429 || r.status >= 500;
      if (!retryable || attempt >= maxAttempts) {
        if (retryable) metrics.inc('retry_exhausted');
        metrics.inc(r.status >= 400 && r.status < 500 && r.status !== 429 ? 'failed_client' : 'failed');
        return;
      }

      metrics.inc('retried');
      let waitMs = delay;
      if (r.status === 429 && r.retryAfterMs) {
        waitMs = Math.min(r.retryAfterMs, maxDelay);
      }
      await sleep(waitMs);
      delay = Math.min(delay * 2, maxDelay);
    }
  }
}

function getDestination(out) {
  let d = destinations.get(out.key);
  if (!d) {
    d = new Destination(out.key);
    destinations.set(out.key, d);
  }
  d.configure(out);
  return d;
}

/**
 * 把一条已渲染的消息投递到某个 output（入队即返回，不阻塞入口）
 */
function enqueue(out, text, extra) {
  getDestination(out).enqueue(text, extra);
}

function queueDepth() {
  let n = 0;
  for (const d of destinations.values()) n += d.pending.length;
  return n;
}

function inflight() {
  let n = 0;
  for (const d of destinations.values()) n += d.inFlight;
  return n;
}

function stats() {
  return { destinations: destinations.size, queue_depth: queueDepth(), inflight: inflight() };
}

module.exports = { enqueue, stats };
