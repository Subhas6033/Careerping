import "dotenv/config";
import { serverSchema } from "@careerping/config";

export const env = serverSchema.parse(process.env);
