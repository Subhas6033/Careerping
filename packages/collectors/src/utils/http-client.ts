import { MAX_GREENHOUSE_RESPONSE_BYTES } from "@careerping/shared";
import { Resolver } from "node:dns/promises";
import type { LookupAddress } from "node:dns";
import { request, type RequestOptions } from "node:https";
import type { ClientRequest, IncomingMessage } from "node:http";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { CollectionError } from "../interfaces/collector.interface.js";

type Resolve = (hostname: string, signal: AbortSignal) => Promise<LookupAddress[]>;
type Request = (
  options: RequestOptions,
  callback: (response: IncomingMessage) => void,
) => ClientRequest;

const special = new BlockList();
for (const [address, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["168.63.129.16", 32],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.31.196.0", 24],
  ["192.52.193.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["192.175.48.0", 24],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  special.addSubnet(address, bits, "ipv4");
for (const [address, bits] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["2620:4f:8000::", 48],
  ["3fff::", 20],
] as const)
  special.addSubnet(address, bits, "ipv6");
const globalIpv6 = new BlockList();
globalIpv6.addSubnet("2000::", 3, "ipv6");

export function isPublicProviderAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !special.check(address, "ipv4");
  // The global-unicast gate also excludes IPv4-mapped addresses and scoped addresses.
  return (
    family === 6 &&
    !address.includes("%") &&
    globalIpv6.check(address, "ipv6") &&
    !special.check(address, "ipv6")
  );
}

async function resolveAddresses(hostname: string, signal: AbortSignal): Promise<LookupAddress[]> {
  signal.throwIfAborted();
  const resolver = new Resolver();
  const cancel = () => resolver.cancel();
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const results = await Promise.allSettled([
      resolver.resolve4(hostname),
      resolver.resolve6(hostname),
    ]);
    signal.throwIfAborted();
    return results.flatMap((result, index) => {
      if (result.status === "fulfilled") {
        return result.value.map((address) => ({ address, family: index === 0 ? 4 : 6 }));
      }
      const error: unknown = result.reason;
      if (
        error instanceof Error &&
        "code" in error &&
        (error.code === "ENODATA" || error.code === "ENOTFOUND")
      )
        return [];
      throw new CollectionError("provider_unavailable", true);
    });
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

function pinnedLookup(hostname: string, destination: LookupAddress): LookupFunction {
  return (requested, options, callback) => {
    if (requested !== hostname) {
      callback(new CollectionError("provider_address_rejected", false), "", 0);
    } else if (options.all) {
      callback(null, [destination]);
    } else {
      callback(null, destination.address, destination.family);
    }
  };
}

export interface SecureJsonTransportOptions {
  allowedHosts: readonly string[];
  maxResponseBytes: number;
  parseJson?: (text: string) => unknown;
}
export interface SecureJsonTransport {
  read(url: URL, signal: AbortSignal): Promise<unknown>;
}

export function createSecureJsonTransport(
  { allowedHosts, maxResponseBytes, parseJson = JSON.parse }: SecureJsonTransportOptions,
  { resolve = resolveAddresses, send = request }: { resolve?: Resolve; send?: Request } = {},
): SecureJsonTransport {
  if (
    !Number.isSafeInteger(maxResponseBytes) ||
    maxResponseBytes < 1 ||
    maxResponseBytes > MAX_GREENHOUSE_RESPONSE_BYTES
  ) {
    throw new RangeError("Invalid provider response byte limit");
  }
  const hosts = new Set(allowedHosts);
  return {
    async read(input, signal) {
      const url = new URL(input.href);
      if (
        url.protocol !== "https:" ||
        !hosts.has(url.hostname) ||
        isIP(url.hostname) ||
        url.username ||
        url.password ||
        url.port ||
        url.hash
      ) {
        throw new CollectionError("invalid_configuration", false);
      }
      try {
        signal.throwIfAborted();
        const addresses = await resolve(url.hostname, signal);
        signal.throwIfAborted();
        const destination = addresses[0];
        if (!destination) throw new CollectionError("provider_unavailable", true);
        if (
          addresses.some(
            ({ address, family }) => isIP(address) !== family || !isPublicProviderAddress(address),
          )
        ) {
          throw new CollectionError("provider_address_rejected", false);
        }
        return await new Promise<unknown>((resolve, reject) => {
          const req = send(
            {
              protocol: "https:",
              method: "GET",
              hostname: url.hostname,
              servername: url.hostname,
              port: 443,
              path: url.pathname + url.search,
              lookup: pinnedLookup(url.hostname, destination),
              agent: false,
              rejectUnauthorized: true,
              signal,
              headers: {
                Accept: "application/json",
                "Accept-Encoding": "identity",
                "User-Agent": "CareerPing/1.0",
              },
            },
            (response) => {
              readJson(response, maxResponseBytes, parseJson).then(resolve, reject);
            },
          );
          req.once("error", reject);
          req.end();
        });
      } catch (error) {
        if (signal.aborted) throw new CollectionError("collection_interrupted", true);
        if (error instanceof CollectionError) throw error;
        // Network errors can include request details.
        throw new CollectionError("provider_unavailable", true);
      }
    },
  };
}

async function readJson(
  response: IncomingMessage,
  limit: number,
  parseJson: (text: string) => unknown,
): Promise<unknown> {
  try {
    const status = response.statusCode ?? 0;
    if (status >= 300 && status < 400)
      throw new CollectionError("provider_redirect_rejected", false);
    if (status === 404) throw new CollectionError("provider_board_not_found", false);
    if (status === 429 || status === 503) {
      throw new CollectionError(
        status === 429 ? "provider_rate_limited" : "provider_unavailable",
        true,
        retryAfterTime(response.headers["retry-after"]),
      );
    }
    if (status === 408 || status >= 500) throw new CollectionError("provider_unavailable", true);
    if (status !== 200) throw new CollectionError("provider_response_invalid", false);

    const {
      "content-encoding": encoding,
      "content-type": type,
      "content-length": length,
    } = response.headers;
    // Identity encoding makes the byte limit apply to the complete decoded response as well.
    if (
      (encoding && encoding.toLowerCase() !== "identity") ||
      type?.split(";")[0]?.trim().toLowerCase() !== "application/json"
    ) {
      throw new CollectionError("provider_response_invalid", false);
    }
    if (length && Number(length) > limit)
      throw new CollectionError("provider_response_too_large", false);

    const declared = length === undefined ? undefined : Number(length);
    if (declared !== undefined && (!Number.isSafeInteger(declared) || declared < 0)) {
      throw new CollectionError("provider_response_invalid", false);
    }
    let body = Buffer.allocUnsafe(Math.min(limit, declared || 64 * 1024));
    let bytes = 0;
    for await (const chunk of response) {
      if (!Buffer.isBuffer(chunk)) throw new CollectionError("provider_response_invalid", false);
      const needed = bytes + chunk.length;
      if (needed > limit) throw new CollectionError("provider_response_too_large", false);
      if (needed > body.length) {
        const grown = Buffer.allocUnsafe(Math.min(limit, Math.max(needed, body.length * 2)));
        body.copy(grown, 0, 0, bytes);
        body = grown;
      }
      chunk.copy(body, bytes);
      bytes = needed;
    }
    if (!response.complete || (length !== undefined && Number(length) !== bytes)) {
      throw new CollectionError("provider_unavailable", true);
    }
    try {
      const received = body.subarray(0, bytes);
      checkJsonComplexity(received);
      return parseJson(new TextDecoder("utf-8", { fatal: true }).decode(received));
    } catch {
      throw new CollectionError("provider_response_invalid", false);
    }
  } finally {
    response.destroy();
  }
}

/** Limit JSON container depth and structural tokens before allocating the parsed object graph. */
function checkJsonComplexity(body: Buffer) {
  let quoted = false;
  let depth = 0;
  let tokens = 0;
  for (let i = 0; i < body.length; i++) {
    const byte = body[i];
    if (byte === 34) quoted = !quoted;
    else if (quoted) {
      if (byte === 92) i++;
    } else if (byte === 123 || byte === 91) {
      if (++depth > 64) throw new Error("JSON nesting limit exceeded");
      tokens++;
    } else if (byte === 125 || byte === 93) {
      depth--;
    } else if (byte === 44 || byte === 58) {
      tokens++;
    }
    if (tokens > 500_000) throw new Error("JSON structural token limit exceeded");
  }
}

function retryAfterTime(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const now = Date.now();
  const time = /^\d+$/.test(value) ? now + Number(value) * 1000 : Date.parse(value);
  if (!Number.isFinite(time) || time <= now) return undefined;
  return Math.min(time, now + 2_147_000_000);
}
