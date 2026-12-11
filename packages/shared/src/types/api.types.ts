import { z } from "zod";
import { publicCompanySchema } from "../schemas/company.schema.js";
import { publicJobDetailSchema, publicJobListItemSchema } from "../schemas/job.schema.js";

export interface ApiSuccess<T> {
  success: true;
  data: T;
  requestId: string;
}

export const apiFailureSchema = z.strictObject({
  success: z.literal(false),
  error: z.strictObject({
    code: z.string(),
    message: z.string(),
    details: z.array(z.strictObject({ field: z.string(), message: z.string() })).optional(),
  }),
  requestId: z.uuid(),
});

const success = { success: z.literal(true), requestId: z.uuid() };

function publicPage<T extends z.ZodType>(item: T) {
  return z.strictObject({ items: z.array(item), nextCursor: z.string().optional() });
}

export const jobDetailsResponseSchema = z.strictObject({ ...success, data: publicJobDetailSchema });
export const companyDetailsResponseSchema = z.strictObject({
  ...success,
  data: publicCompanySchema,
});
export const jobsResponseSchema = z.strictObject({
  ...success,
  data: publicPage(publicJobListItemSchema),
});
export const companiesResponseSchema = z.strictObject({
  ...success,
  data: publicPage(publicCompanySchema),
});

export type ApiFailure = z.output<typeof apiFailureSchema>;
export type JobsResponse = z.output<typeof jobsResponseSchema>;
export type JobDetailsResponse = z.output<typeof jobDetailsResponseSchema>;
export type CompaniesResponse = z.output<typeof companiesResponseSchema>;
export type CompanyDetailsResponse = z.output<typeof companyDetailsResponseSchema>;
