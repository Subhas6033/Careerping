import { z } from "zod";
import { JOB_SOURCE_PROVIDERS } from "../constants/job-sources.js";

const httpUrl = z
  .string()
  .trim()
  .url()
  .max(2048)
  .refine((value) => {
    try {
      const parsed = new URL(value);
      return (
        (parsed.protocol === "https:" || parsed.protocol === "http:") &&
        !parsed.username &&
        !parsed.password
      );
    } catch {
      return false;
    }
  }, "Must be an HTTP or HTTPS URL without embedded credentials");

export const safeProviderConfigSchema = z
  .object({
    boardIdentifier: z.string().trim().min(1).max(180).optional(),
    tenantIdentifier: z.string().trim().min(1).max(180).optional(),
    apiVersion: z.string().trim().min(1).max(60).optional(),
    resourcePath: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

export const sourceSchema = z
  .object({
    companyId: z.string().trim().min(1).max(64),
    provider: z.enum(JOB_SOURCE_PROVIDERS),
    externalKey: z.string().trim().min(1).max(200),
    endpointUrl: httpUrl.optional(),
    isEnabled: z.boolean().default(false),
    pollingIntervalSeconds: z.number().int().min(60).max(604800).default(300),
    nextCollectionAt: z.string().datetime({ offset: true }).optional(),
    providerConfig: safeProviderConfigSchema.optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const requiresEndpoint =
      value.provider === "authorized_api" ||
      value.provider === "rss" ||
      value.provider === "authorized_career_page";
    if (requiresEndpoint && !value.endpointUrl) {
      context.addIssue({
        code: "custom",
        path: ["endpointUrl"],
        message: "This provider requires an endpoint URL",
      });
    }
  });

export const sourceUpdateSchema = z
  .object({
    endpointUrl: httpUrl.optional(),
    isEnabled: z.boolean().optional(),
    pollingIntervalSeconds: z.number().int().min(60).max(604800).optional(),
    nextCollectionAt: z.string().datetime({ offset: true }).optional(),
    providerConfig: safeProviderConfigSchema.optional(),
  })
  .strict();

/** CareerPing accepts a single ASCII URL slug for a Greenhouse board. */
export const greenhouseBoardTokenSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/);
