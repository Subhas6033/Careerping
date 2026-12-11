import { companyJobQuerySchema, publicObjectIdSchema } from "@careerping/shared";
import { z } from "zod";

export const companyDetailsRequest = z.strictObject({
  id: publicObjectIdSchema,
  query: z.strictObject({}),
});
export const companyJobsRequest = companyDetailsRequest.extend({ query: companyJobQuerySchema });
