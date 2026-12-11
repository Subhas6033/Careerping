import type { JobSourceProvider } from "@careerping/shared";
import { CollectionError, type Collector } from "../interfaces/collector.interface.js";

export class CollectorRegistry {
  readonly #collectors = new Map<JobSourceProvider, Collector>();

  constructor(collectors: readonly Collector[] = []) {
    for (const collector of collectors) {
      if (this.#collectors.has(collector.provider))
        throw new TypeError("Duplicate collector provider");
      this.#collectors.set(collector.provider, collector);
    }
  }

  resolve(provider: JobSourceProvider): Collector {
    const collector = this.#collectors.get(provider);
    if (!collector) throw new CollectionError("unsupported_provider", false);
    return collector;
  }
}
