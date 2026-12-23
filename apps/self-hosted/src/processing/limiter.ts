/**
 * Runs at most `limit` tasks at once and queues the rest in order. Needed
 * because Encore's NSQ transport ignores `maxConcurrency` and hands over up
 * to 100 messages at a time, which as concurrent image decodes would
 * exhaust a small machine's memory.
 */
export function createLimiter(
  limit: number,
): <T>(task: () => Promise<T>) => Promise<T> {
  let running = 0;
  const waiting: (() => void)[] = [];

  return async (task) => {
    if (running >= limit) {
      // The finishing task hands its slot over, so `running` is not touched here.
      await new Promise<void>((resolve) => waiting.push(resolve));
    } else {
      running += 1;
    }
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  };
}
