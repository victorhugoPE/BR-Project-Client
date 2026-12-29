// Bounded worker pool for Zstandard chunk decoding with timeout/fallback telemetry.
export class ZstdWorkerPool {
  constructor({ workerUrl = new URL('./zstd-decode-worker.js', import.meta.url), size = 1, timeoutMs = 15000 } = {}) {
    if (!Number.isInteger(size) || size < 1) throw new RangeError('worker pool size must be positive');
    this.workerUrl = workerUrl;
    this.size = size;
    this.timeoutMs = timeoutMs;
    this.workers = [];
    this.queue = [];
    this.nextId = 1;
    this.closed = false;
    this.stats = { submitted: 0, completed: 0, errors: 0, timeouts: 0, ready: 0 };
  }

  decode(compressed) {
    if (this.closed) return Promise.reject(new Error('Zstd worker pool is closed'));
    return new Promise((resolve, reject) => {
      this.queue.push({ compressed, resolve, reject });
      this.stats.submitted += 1;
      this.#drain();
    });
  }

  dispose() {
    this.closed = true;
    for (const slot of this.workers) {
      clearTimeout(slot.timer);
      slot.worker.terminate();
      slot.pending?.reject(new Error('Zstd worker pool disposed'));
    }
    for (const task of this.queue) task.reject(new Error('Zstd worker pool disposed'));
    this.workers = [];
    this.queue = [];
  }

  #createSlot() {
    const worker = new Worker(this.workerUrl, { type: 'module' });
    const slot = { worker, pending: null, timer: null };
    worker.addEventListener('message', event => {
      const message = event.data || {};
      if (message.type === 'ready') {
        this.stats.ready += 1;
        return;
      }
      if (message.type === 'init-error') {
        const error = new Error(message.error || 'Zstd worker initialization failed');
        const pending = slot.pending;
        clearTimeout(slot.timer);
        slot.pending = null;
        this.stats.errors += 1;
        if (pending) pending.reject(error);
        for (const task of this.queue) task.reject(error);
        this.queue = [];
        slot.worker.terminate();
        this.workers = this.workers.filter(candidate => candidate !== slot);
        return;
      }
      if (!slot.pending || message.id !== slot.pending.id) return;
      if (message.type === 'decode-start') return;
      clearTimeout(slot.timer);
      const pending = slot.pending;
      slot.pending = null;
      if (message.error) {
        this.stats.errors += 1;
        pending.reject(new Error(message.error));
      } else if (message.type === 'decode-done') {
        this.stats.completed += 1;
        pending.resolve(message.raw);
      }
      this.#drain();
    });
    worker.addEventListener('error', event => {
      clearTimeout(slot.timer);
      const pending = slot.pending;
      slot.pending = null;
      this.stats.errors += 1;
      if (pending) pending.reject(event.error || new Error(event.message || 'Zstd worker failed'));
      slot.worker.terminate();
      this.workers = this.workers.filter(candidate => candidate !== slot);
      this.#drain();
    });
    this.workers.push(slot);
    return slot;
  }

  #drain() {
    if (this.closed) return;
    while (this.queue.length) {
      let slot = this.workers.find(candidate => candidate.pending === null);
      if (!slot && this.workers.length < this.size) slot = this.#createSlot();
      if (!slot) return;
      const task = this.queue.shift();
      const id = this.nextId++;
      const source = task.compressed instanceof Uint8Array
        ? task.compressed
        : new Uint8Array(task.compressed);
      const compressed = source.slice();
      slot.pending = { ...task, id };
      slot.timer = setTimeout(() => {
        if (!slot.pending || slot.pending.id !== id) return;
        this.stats.timeouts += 1;
        const pending = slot.pending;
        slot.pending = null;
        slot.worker.terminate();
        this.workers = this.workers.filter(candidate => candidate !== slot);
        pending.reject(new Error(`Zstd worker timeout after ${this.timeoutMs}ms`));
        this.#drain();
      }, this.timeoutMs);
      slot.worker.postMessage({ id, compressed: compressed.buffer }, [compressed.buffer]);
    }
  }
}
