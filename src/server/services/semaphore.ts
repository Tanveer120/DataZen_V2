import { AppError } from "../domain/errors/AppError.js";

export class ConcurrencySemaphore {
  private active = 0;
  private readonly queue: Array<() => void> = [];

  constructor(
    private readonly maxConcurrent: number,
    private readonly queueTimeoutMs = 5000
  ) {}

  async acquire(): Promise<void> {
    if (this.active < this.maxConcurrent) {
      this.active++;
      return;
    }

    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.queue.indexOf(onGrant);
        if (idx !== -1) this.queue.splice(idx, 1);
        reject(
          new AppError(
            "LIMIT",
            "EXEC_CONCURRENCY_LIMIT",
            "Server is busy processing reports. Please retry in a few seconds.",
            429
          )
        );
      }, this.queueTimeoutMs);

      const onGrant = () => {
        clearTimeout(timer);
        this.active++;
        resolve();
      };
      this.queue.push(onGrant);
    });
  }

  release(): void {
    this.active = Math.max(0, this.active - 1);
    const next = this.queue.shift();
    if (next) next();
  }

  stats() {
    return { active: this.active, queued: this.queue.length, max: this.maxConcurrent };
  }
}

const perUserActive = new Map<string, number>();

export function acquireUserSlot(userId: string, maxPerUser: number): void {
  const current = perUserActive.get(userId) ?? 0;
  if (current >= maxPerUser) {
    throw new AppError(
      "LIMIT",
      "EXEC_CONCURRENCY_LIMIT",
      `You already have ${maxPerUser} reports running. Wait for one to finish or cancel it.`,
      429
    );
  }
  perUserActive.set(userId, current + 1);
}

export function releaseUserSlot(userId: string): void {
  const current = perUserActive.get(userId) ?? 0;
  if (current <= 1) perUserActive.delete(userId);
  else perUserActive.set(userId, current - 1);
}
