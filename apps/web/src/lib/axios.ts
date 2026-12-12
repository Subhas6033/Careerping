import axios from "axios";
import type { z } from "zod";
import { apiBaseUrl } from "@/config/env";

const api = axios.create({ baseURL: apiBaseUrl, timeout: 10_000 });

export async function readPublicApi<T extends z.ZodType>(
  path: string, schema: T, signal: AbortSignal, params?: object,
): Promise<z.output<T>> {
  const response = await api.get<unknown>(path, { params, signal });
  return schema.parse(response.data);
}
