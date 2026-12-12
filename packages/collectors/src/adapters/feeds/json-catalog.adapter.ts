import { open } from "node:fs/promises";
import { isIP } from "node:net";
import { isAbsolute } from "node:path";
import { z } from "zod";
import { companySchema, companySlugSchema, greenhouseBoardTokenSchema } from "@careerping/shared";
import type { CompanyCandidate, DiscoveryProvider } from "../../interfaces/source.interface.js";
import { createSecureJsonTransport } from "../../utils/http-client.js";

const bytes = 512 * 1024;

export async function readBoundedJson(path: string): Promise<unknown> {
  if (!isAbsolute(path)) throw new Error("absolute_path_required");
  const file = await open(path, "r");
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.size > bytes) throw new Error("invalid_catalog_file");
    const buffer = Buffer.alloc(bytes + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, null);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset > bytes) throw new Error("catalog_too_large");
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(buffer.subarray(0, offset)));
  } finally {
    await file.close();
  }
}

function httpsEndpoint(value: string) {
  const url = new URL(value);
  if (
    !/^https:\/\/[a-z0-9.-]+(?:\/[^?#\\\s]*)?$/i.test(value) ||
    !url.hostname.includes(".") ||
    isIP(url.hostname) ||
    /(?:\.|^)(localhost|local|internal|lan)$|\.$/i.test(url.hostname)
  )
    throw new Error("invalid_catalog_url");
  return url;
}

export function jsonCatalog(location: string): DiscoveryProvider {
  const remote = isAbsolute(location) ? undefined : httpsEndpoint(location);
  return {
    provider: "json-catalog",
    async read(limit) {
      const rows = remote
        ? await createSecureJsonTransport({
            allowedHosts: [remote.hostname],
            maxResponseBytes: bytes,
          }).read(remote, AbortSignal.timeout(10000))
        : await readBoundedJson(location);
      if (!Array.isArray(rows) || rows.length > limit) throw new Error("invalid_catalog_batch");
      return rows;
    },
  };
}

const entry = z.strictObject({
  slug: companySlugSchema,
  name: companySchema.shape.name.refine((name) => !/\p{Cc}/u.test(name)),
  website: z.string().max(2048).optional(),
  careerUrl: z.string().max(2048),
});

export function detectGreenhouse(input: unknown): CompanyCandidate | null {
  const parsed = entry.safeParse(input);
  if (!parsed.success) return null;
  const { slug, name, website, careerUrl } = parsed.data;
  if (["careerping-development-fixture", "careerping-synthetic-studio"].includes(slug)) return null;
  try {
    const url = httpsEndpoint(careerUrl);
    if (!["boards.greenhouse.io", "job-boards.greenhouse.io"].includes(url.hostname)) return null;
    // Match the original path before URL dot-segment normalization.
    const token = /^https:\/\/[^/]+\/([a-z0-9_-]+)\/?$/i.exec(careerUrl)?.[1];
    const board = greenhouseBoardTokenSchema.safeParse(token);
    if (!board.success || board.data.toLowerCase() === "development-fixture-board") return null;
    return {
      slug,
      name,
      provider: "greenhouse",
      board: board.data,
      careerUrl: url.href,
      ...(website !== undefined ? { website: httpsEndpoint(website).href } : {}),
    };
  } catch {
    return null;
  }
}
