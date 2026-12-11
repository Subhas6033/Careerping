import { publicObjectIdSchema } from "@careerping/shared";
import { z } from "zod";

export const jobDetailsRequest = z.strictObject({
  id: publicObjectIdSchema,
  query: z.strictObject({}),
});
