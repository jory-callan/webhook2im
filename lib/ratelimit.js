function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * 令牌桶限流器
 *   perMinute <= 0 表示不限流
 */
class TokenBucket {
  constructor(perMinute = 0, burst = 1) {
    this.configure(perMinute, burst);
  }

  configure(perMinute, burst) {
    this.perMinute = perMinute > 0 ? perMinute : 0;
    this.capacity = Math.max(1, burst || 1);
    this.tokens = this.capacity;
    this.last = Date.now();
    this.ratePerMs = this.perMinute > 0 ? this.perMinute / 60000 : 0;
  }

  async acquire() {
    if (this.perMinute <= 0) return; // 不限流

    for (;;) {
      const now = Date.now();
      this.tokens = Math.min(this.capacity, this.tokens + (now - this.last) * this.ratePerMs);
      this.last = now;

      if (this.tokens >= 1) {
        this.tokens -= 1;
        return;
      }
      const waitMs = Math.max(1, Math.ceil((1 - this.tokens) / this.ratePerMs));
      await sleep(waitMs);
    }
  }
}

module.exports = { TokenBucket, sleep };
