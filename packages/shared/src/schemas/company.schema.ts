import { z } from "zod";
import { publicObjectIdSchema, publicPageQuerySchema } from "./pagination.schema.js";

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

export const companySlugSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .transform((value) =>
    value
      .toLowerCase()
      .replace(/[\s_]+/g, "-")
      .replace(/-+/g, "-"),
  )
  .pipe(z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/));

export const companySchema = z
  .object({
    name: z.string().trim().min(1).max(160),
    slug: companySlugSchema,
    website: httpUrl.optional(),
    careersUrl: httpUrl.optional(),
    logoUrl: httpUrl.optional(),
    description: z.string().trim().max(4000).optional(),
    industry: z.string().trim().max(120).optional(),
    headquarters: z.string().trim().max(200).optional(),
    isActive: z.boolean().default(true),
  })
  .strict();

export const companyUpdateSchema = companySchema.partial().omit({ slug: true });

export const publicCompanySummarySchema = z.object({
  id: publicObjectIdSchema,
  name: companySchema.shape.name,
  slug: companySlugSchema,
  logoUrl: companySchema.shape.logoUrl,
});

export const publicCompanySchema = publicCompanySummarySchema.extend({
  website: companySchema.shape.website,
  careersUrl: companySchema.shape.careersUrl,
  description: companySchema.shape.description,
  industry: companySchema.shape.industry,
  headquarters: companySchema.shape.headquarters,
});

export const companyListQuerySchema = publicPageQuerySchema.extend({
  q: z.string().trim().min(2).max(100).optional(),
  sort: z.enum(["name_asc", "name_desc"]).default("name_asc"),
});
