import { z } from "zod";
import { discoveredJobSchema } from "./job.schema.js";

const objectId = z.string().regex(/^[a-f0-9]{24}$/);
const identity = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const timestamp = z.iso.datetime({ offset: true });
const envelope = {
  sourceId: objectId,
  collectionRunId: identity,
  correlationId: identity,
  payloadVersion: z.literal(1),
};

export const collectionPayloadSchema = z.strictObject({
  ...envelope,
  trigger: z.enum(["scheduled", "manual"]),
  scheduledAt: timestamp,
});

export const MAX_SNAPSHOT_JOBS = 500;
export const MAX_SNAPSHOT_BYTES = 4 * 1024 * 1024;

export const processingPayloadSchema = z
  .strictObject({
    ...envelope,
    scheduledAt: timestamp,
    observedAt: timestamp,
    index: z
      .number()
      .int()
      .min(0)
      .max(MAX_SNAPSHOT_JOBS - 1),
    job: discoveredJobSchema,
  })
  .refine(
    ({ sourceId, observedAt, job }) => sourceId === job.sourceId && job.observedAt === observedAt,
    "Job source and observation timestamp must match the envelope",
  )
  .refine(
    (value) => new TextEncoder().encode(JSON.stringify(value)).length <= 192 * 1024,
    "Processing payload exceeds its byte limit",
  );

export type CollectionPayload = z.infer<typeof collectionPayloadSchema>;
export type ProcessingPayload = z.infer<typeof processingPayloadSchema>;
