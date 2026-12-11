const TRACKING_PARAMETERS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "igshid",
  "mc_cid",
  "mc_eid",
  "ref_src",
]);

/** Canonicalizes URL identity while preserving provider/job-identifying query parameters. */
export function canonicalizeUrl(input: string): string {
  const url = new URL(input);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new TypeError("Only HTTP and HTTPS URLs can be canonicalized");
  }
  if (url.username || url.password)
    throw new TypeError("URLs with embedded credentials are not allowed");

  url.hash = "";
  const retained = [...url.searchParams.entries()]
    .filter(([key]) => !isTrackingParameter(key))
    .sort(
      ([leftKey, leftValue], [rightKey, rightValue]) =>
        leftKey.localeCompare(rightKey) || leftValue.localeCompare(rightValue),
    );
  url.search = "";
  for (const [key, value] of retained) url.searchParams.append(key, value);
  if (url.pathname !== "/") url.pathname = url.pathname.replace(/\/+$/, "") || "/";
  return url.toString();
}

function isTrackingParameter(key: string): boolean {
  const normalized = key.toLowerCase();
  return normalized.startsWith("utm_") || TRACKING_PARAMETERS.has(normalized);
}
