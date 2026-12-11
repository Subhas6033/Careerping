import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import { CollectionError } from "../interfaces/collector.interface.js";

export function providerLimiter(concurrency: number, requestsPerMinute: number) {
  const interval = 60_000 / requestsPerMinute;
  let active = 0;
  let nextStart = 0;
  let cooldownUntil = 0;

  return {
    deferUntil(timestamp: number) {
      cooldownUntil = Math.max(cooldownUntil, timestamp);
    },
    async run<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T> {
      if (active >= concurrency) throw new CollectionError("provider_busy", true);
      active++;
      try {
        // Waiting occupies a slot, so request admission cannot create an unbounded backlog.
        for (;;) {
          if (cooldownUntil > Date.now()) {
            throw new CollectionError("provider_rate_limited", true, cooldownUntil);
          }
          if (nextStart <= performance.now()) break;
          await sleep(Math.ceil(nextStart - performance.now()), undefined, { signal });
        }
        signal.throwIfAborted();
        nextStart = performance.now() + interval;
        return await task();
      } finally {
        active--;
      }
    },
  };
}
