import "dotenv/config";
import { createProductionCollectorRegistry } from "@careerping/collectors";
import { workerSchema } from "@careerping/config";
import {
  connectDB,
  disconnectDB,
  initializeCoreIndexes,
  mongoUriForDatabase,
} from "@careerping/database";
import { logger } from "@careerping/logger";
import {
  QUEUE_NAMES,
  collectionProducer,
  createCollectionQueue,
  createProcessingQueue,
  createQueueEvents,
  processingProducer,
  queueOptions,
} from "@careerping/queues";
import { createQueueClient } from "@careerping/redis";
import {
  createDiscoveryQueue,
  createDiscoveryWorker,
  startDiscoveryScheduler,
} from "./workers/discovery.worker.js";
import { loadDiscoveryPolicy } from "./services/collection/source-resolver.js";
import type { Worker } from "bullmq";
import { startCollectionScheduler } from "./schedulers/collection.scheduler.js";
import { drainWorkerResources, withinDeadline } from "./utils/shutdown.js";
import { createCollectionWorker } from "./workers/collection.worker.js";
import { createProcessingWorker } from "./workers/processing.worker.js";

const parsed = workerSchema.safeParse(process.env);
if (!parsed.success) {
  logger.fatal(
    { fields: parsed.error.issues.map((issue) => issue.path.join(".")) },
    "Invalid worker environment",
  );
  process.exit(1);
}
const env = parsed.data;
const prefix = "careerping";
const workers: Worker<unknown, void>[] = [];
const queues: { close(): Promise<void> }[] = [];
const clients: ReturnType<typeof createQueueClient>[] = [];
let discoveryScheduler: ReturnType<typeof startDiscoveryScheduler> | undefined;
let scheduler: ReturnType<typeof startCollectionScheduler> | undefined;
let idle: ReturnType<typeof setInterval> | undefined;
let stopping = false;
let databaseStarted = false;
let startupStage = "configuration";
const roles = {
  discoveryScheduler: env.SOURCE_DISCOVERY_SCHEDULER_ENABLED,
  discoveryWorker: env.SOURCE_DISCOVERY_WORKER_ENABLED,
  scheduler: env.COLLECTION_SCHEDULER_ENABLED,
  collection: env.COLLECTION_WORKER_ENABLED,
  processing: env.PROCESSING_WORKER_ENABLED,
};

function client(role: "producer" | "worker" | "events") {
  const redis = createQueueClient(env.REDIS_URL, role, () =>
    logger.warn({ role }, "Redis connection error"),
  );
  clients.push(redis);
  return redis;
}

async function start() {
  if (!Object.values(roles).some(Boolean)) {
    idle = setInterval(() => {}, 60_000);
    return;
  }
  let uri = env.MONGODB_URI;
  let expectedDatabase: string | undefined;
  if (roles.discoveryScheduler || roles.discoveryWorker) {
    startupStage = "discovery_policy";
    await loadDiscoveryPolicy(env.SOURCE_DISCOVERY_POLICY_FILE);
    startupStage = "discovery_database";
    const url = new URL(uri);
    expectedDatabase = decodeURIComponent(url.pathname.slice(1));
    if (!expectedDatabase || expectedDatabase.includes("/")) throw new Error("database_required");
    for (const [key, value] of url.searchParams)
      if (key.toLowerCase() === "dbname" && value !== expectedDatabase)
        throw new Error("database_mismatch");
    uri = mongoUriForDatabase(uri, expectedDatabase);
  }
  databaseStarted = true;
  startupStage = "mongodb_connect";
  const database = await connectDB(uri);
  if (expectedDatabase && database.name !== expectedDatabase) throw new Error("database_mismatch");
  database.on("error", () => logger.warn("MongoDB connection error"));
  if (stopping) return;
  startupStage = "mongodb_indexes";
  await initializeCoreIndexes();
  if (stopping) return;

  startupStage = "redis_connect";
  const retention = {
    retentionCount: env.QUEUE_RETENTION_COUNT,
    retentionSeconds: env.QUEUE_RETENTION_SECONDS,
    backoffMs: env.QUEUE_RETRY_BACKOFF_MS,
  };
  const discovery =
    roles.discoveryScheduler || roles.discoveryWorker
      ? createDiscoveryQueue(
          queueOptions(client("producer"), prefix, { ...retention, attempts: 3 }),
        )
      : undefined;
  if (discovery) {
    queues.push(discovery);
    await withinDeadline(discovery.setGlobalConcurrency(1), 15000);
    if (roles.discoveryWorker)
      workers.push(
        createDiscoveryWorker(
          {
            connection: client("worker"),
            prefix,
            autorun: false,
          },
          env.SOURCE_DISCOVERY_POLICY_FILE,
          env.SOURCE_DISCOVERY_BATCH_SIZE,
        ),
      );
  }
  const producer = roles.scheduler || roles.collection ? client("producer") : undefined;
  const collection =
    roles.scheduler && producer
      ? createCollectionQueue(
          queueOptions(producer, prefix, { ...retention, attempts: env.COLLECTION_MAX_RETRIES }),
        )
      : undefined;
  const processing = producer
    ? createProcessingQueue(
        queueOptions(producer, prefix, { ...retention, attempts: env.PROCESSING_MAX_RETRIES }),
      )
    : undefined;
  for (const queue of [collection, processing]) {
    if (!queue) continue;
    queue.on("error", () => logger.warn({ queue: queue.name }, "Queue operation error"));
    queues.push(queue);
  }
  const workerConnection = roles.collection || roles.processing ? client("worker") : undefined;
  if (workerConnection && roles.collection && processing) {
    workers.push(
      createCollectionWorker(
        createProductionCollectorRegistry({
          timeoutMs: env.GREENHOUSE_REQUEST_TIMEOUT_MS,
          maxResponseBytes: env.GREENHOUSE_MAX_RESPONSE_BYTES,
          concurrency: env.GREENHOUSE_PROVIDER_CONCURRENCY,
          requestsPerMinute: env.GREENHOUSE_REQUESTS_PER_MINUTE,
          maxJobs: env.GREENHOUSE_MAX_JOBS,
        }),
        processingProducer(processing),
        {
          connection: workerConnection,
          prefix,
          autorun: false,
          concurrency: env.COLLECTION_CONCURRENCY,
          maxStalledCount: 1,
          maxStartedAttempts: env.COLLECTION_MAX_RETRIES + 1,
        },
        env.COLLECTION_MAX_RETRIES,
      ),
    );
  }
  if (workerConnection && roles.processing) {
    workers.push(
      createProcessingWorker({
        connection: workerConnection,
        prefix,
        autorun: false,
        concurrency: env.PROCESSING_CONCURRENCY,
        maxStalledCount: 1,
        maxStartedAttempts: env.PROCESSING_MAX_RETRIES + 1,
      }),
    );
  }
  const events = roles.scheduler
    ? [QUEUE_NAMES.COLLECTION, QUEUE_NAMES.PROCESSING].map((name) => {
        const listener = createQueueEvents(
          name,
          { connection: client("events"), prefix, autorun: false },
          (event, queue, jobId) => {
            const fields = { event, queue, jobId };
            if (event === "completed") logger.debug(fields, "Queue event");
            else logger.warn(fields, "Queue event");
          },
        );
        queues.push(listener);
        return listener;
      })
    : [];

  await withinDeadline(
    Promise.all([
      ...[collection, processing].flatMap((queue) => (queue ? [queue.waitUntilReady()] : [])),
      ...workers.map((worker) => worker.waitUntilReady()),
      ...events.map((listener) => listener.waitUntilReady()),
    ]),
    15_000,
  );
  if (stopping) return;
  for (const worker of workers)
    void worker.run().catch(() => void shutdown("worker_loop_failed", 1));
  for (const listener of events) {
    void listener.run().catch(() => {
      if (!stopping) logger.warn({ queue: listener.name }, "Queue event listener stopped");
    });
  }
  if (roles.discoveryScheduler && discovery)
    discoveryScheduler = startDiscoveryScheduler(discovery, env.SOURCE_DISCOVERY_INTERVAL_MS);
  if (collection && processing) {
    scheduler = startCollectionScheduler({
      intervalMs: env.COLLECTION_SCHEDULER_INTERVAL_MS,
      batchSize: env.COLLECTION_SCHEDULER_BATCH_SIZE,
      collection: collectionProducer(collection),
      processing: processingProducer(processing),
      collectionState: (id) => collection.getJobState(id),
      processingState: (id) => processing.getJobState(id),
    });
  }
}

const startup = start();
let shutdownTask: Promise<void> | undefined;
function shutdown(reason: string, exitCode = 0) {
  if (shutdownTask) return shutdownTask;
  stopping = true;
  clearInterval(idle);
  logger.info({ reason }, "Worker service stopping");
  shutdownTask = withinDeadline(
    (async () => {
      await startup.catch(() => undefined);
      await drainWorkerResources(
        async () => {
          await Promise.all([scheduler?.stop(), discoveryScheduler?.stop()]);
        },
        workers,
        queues,
        async () => {
          for (const redis of clients) redis.disconnect();
          if (databaseStarted) await disconnectDB();
        },
      );
    })(),
    env.WORKER_SHUTDOWN_TIMEOUT_MS,
  )
    .then(() => {
      logger.info("Worker service stopped");
      process.exitCode = exitCode;
    })
    .catch(() => {
      // End the process without closing dependencies underneath active processors.
      logger.fatal("Worker shutdown did not drain within its cleanup bounds");
      process.exit(1);
    });
  return shutdownTask;
}

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
void startup
  .then(() => {
    if (!stopping) logger.info({ roles }, "Worker service initialized");
  })
  .catch(() => {
    logger.error({ roles, stage: startupStage }, "Worker service startup failed");
    void shutdown("startup_failed", 1);
  });
