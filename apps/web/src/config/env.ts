import { z } from "zod";

const publicApiUrl = z.url().refine((value) => {
  const url = new URL(value);
  return /^https?:$/.test(url.protocol) && !url.username && !url.password &&
    !url.search && !url.hash && url.pathname.replace(/\/$/, "").endsWith("/api/v1");
}, "Expected a public HTTP(S) URL ending in /api/v1");

export const apiBaseUrl = publicApiUrl.parse(
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:5000/api/v1",
).replace(/\/$/, "");
