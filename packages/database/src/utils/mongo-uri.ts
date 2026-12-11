/** Returns a URI pinned to a database and rejects URI options that bypass TLS checks. */
export function mongoUriForDatabase(uri: string, databaseName: string): string {
  const parsed = new URL(uri);
  if (parsed.protocol !== "mongodb:" && parsed.protocol !== "mongodb+srv:") {
    throw new TypeError("MongoDB URI must use mongodb or mongodb+srv protocol");
  }
  assertTlsVerification(parsed);
  parsed.pathname = `/${encodeURIComponent(databaseName)}`;
  parsed.searchParams.set("dbName", databaseName);
  return parsed.toString();
}

function assertTlsVerification(uri: URL): void {
  const options = new Map<string, string[]>();
  for (const [key, value] of uri.searchParams) {
    const normalizedKey = key.toLowerCase();
    options.set(normalizedKey, [...(options.get(normalizedKey) ?? []), value.toLowerCase()]);
  }
  const disabledOptions = [
    "tls",
    "ssl",
    "tlsinsecure",
    "tlsallowinvalidcertificates",
    "tlsallowinvalidhostnames",
    "sslvalidate",
  ];
  for (const name of disabledOptions) {
    const values = options.get(name);
    const allowsTlsBypass = ["tls", "ssl", "sslvalidate"].includes(name)
      ? values?.some((value) => value !== "true")
      : values?.some((value) => value !== "false");
    if (allowsTlsBypass) {
      throw new TypeError("MongoDB URI must not disable TLS verification");
    }
  }
}
