import { isAxiosError } from "axios";
import { apiFailureSchema } from "@careerping/shared";

export function apiStatus(error: unknown) {
  return isAxiosError(error) ? error.response?.status : undefined;
}

export function isInvalidCursor(error: unknown) {
  if (!isAxiosError(error) || error.response?.status !== 400) return false;
  const result = apiFailureSchema.safeParse(error.response.data);
  return result.success && result.data.error.code === "invalid_cursor";
}

export function publicErrorMessage(error: unknown) {
  switch (apiStatus(error)) {
    case 400: return "Check your search and filters, then try again.";
    case 429: return "Too many requests. Wait a moment before trying again.";
    default: return "We couldn’t load this information. Try again in a moment.";
  }
}
