export { canonicalizeUrl } from "@careerping/shared";

export function safePublicUrl(value?: string): string | undefined {
  if (!value) return undefined;
  const url = URL.parse(value);
  if (
    !url ||
    !["https:", "http:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    [...url.searchParams.keys()].some((key) =>
      /^(token|access_token|api[_-]?key|password|secret|signature|x-amz-signature)$/i.test(key),
    )
  ) {
    return undefined;
  }
  return value;
}
