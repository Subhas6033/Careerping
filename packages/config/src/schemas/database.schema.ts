import { z } from "zod";

export const databaseSchema = z.object({
  MONGODB_URI: z
    .string()
    .trim()
    .min(1, "MONGODB_URI is required")
    .refine((uri) => uri.startsWith("mongodb://") || uri.startsWith("mongodb+srv://"), {
      message: "Invalid MongoDB connection string",
    }),
});

export type DatabaseEnv = z.infer<typeof databaseSchema>;
