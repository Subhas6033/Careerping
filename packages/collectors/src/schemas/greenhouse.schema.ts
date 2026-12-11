import { z } from "zod";

const postId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const office = z.object({
  id: postId,
  name: z.string().trim().min(1).max(180),
  location: z.string().trim().max(300).nullish(),
});

export const greenhousePostSchema = z.object({
  id: postId,
  internal_job_id: postId.nullable(),
  title: z.string().trim().min(1).max(300),
  updated_at: z.iso.datetime({ offset: true }),
  first_published: z.iso.datetime({ offset: true }).nullish(),
  absolute_url: z.string().max(2048).url(),
  content: z.string().max(500_000).nullish(),
  requisition_id: z.string().trim().max(180).nullish(),
  location: z.object({ name: z.string().trim().max(300) }).nullish(),
  departments: z
    .array(z.object({ id: postId, name: z.string().trim().min(1).max(180) }))
    .max(50)
    .nullish(),
  offices: z.array(office).max(50).nullish(),
});

export const greenhouseBoardSchema = z.object({
  jobs: z.array(z.unknown()),
  meta: z.object({ total: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) }),
});

export type GreenhousePost = z.infer<typeof greenhousePostSchema>;

const integerFields = new Set(["id", "internal_job_id", "total"]);

/** Validate the original numeric spelling before JSON rounding can hide a fractional ID. */
export function parseGreenhouseJson(text: string): unknown {
  return JSON.parse(text, (key, value: unknown, context?: { source?: string }) => {
    if (
      integerFields.has(key) &&
      typeof value === "number" &&
      (!context?.source || !/^(0|[1-9][0-9]*)$/.test(context.source))
    ) {
      return Number.NaN;
    }
    return value;
  });
}
