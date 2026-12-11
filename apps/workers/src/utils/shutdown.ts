export async function withinDeadline<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("deadline_exceeded")), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function drainWorkerResources(
  stopScheduler: () => Promise<void>,
  workers: readonly { close(): Promise<void> }[],
  queues: readonly { close(): Promise<void> }[],
  disconnect: () => Promise<void>,
) {
  const scheduler = await Promise.allSettled([Promise.resolve().then(stopScheduler)]);
  const drained = await Promise.allSettled(workers.map(async (worker) => worker.close()));
  if (drained.some((result) => result.status === "rejected")) {
    throw new Error("worker_drain_failed");
  }
  const closed = await Promise.allSettled(queues.map(async (queue) => queue.close()));
  const disconnected = await Promise.allSettled([Promise.resolve().then(disconnect)]);
  if ([...scheduler, ...closed, ...disconnected].some((result) => result.status === "rejected")) {
    throw new Error("worker_resource_close_failed");
  }
}
