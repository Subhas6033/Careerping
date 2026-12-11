const SENSITIVE_VALUE_PATTERNS = [
  /\bBearer\s+[^\s,;]+/gi,
  /(?:password|passwd|token|secret|api[_-]?key)=([^&\s]+)/gi,
  /rediss?:\/\/[^\s]+/gi,
  /mongodb(?:\+srv)?:\/\/[^\s]+/gi,
  /https?:\/\/[^\s?]+\?[^\s]+/gi,
];

export function sanitizeError(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "Collection failed";
  let safe = raw;
  for (const pattern of SENSITIVE_VALUE_PATTERNS) safe = safe.replace(pattern, "[redacted]");
  return (
    safe
      .replace(/[\r\n\t]+/g, " ")
      .trim()
      .slice(0, 500) || "Collection failed"
  );
}
