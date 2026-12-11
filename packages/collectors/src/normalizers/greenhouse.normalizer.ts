import { canonicalizeUrl, discoveredJobSchema, type SourceDto } from "@careerping/shared";
import { CollectionError } from "../interfaces/collector.interface.js";
import type { GreenhousePost } from "../schemas/greenhouse.schema.js";
import { descriptionText } from "../utils/html-sanitizer.js";

export function normalizeGreenhousePost(
  post: GreenhousePost,
  source: Readonly<SourceDto>,
  observedAt: Date,
) {
  const url = new URL(post.absolute_url);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    [...url.searchParams.keys()].some((key) =>
      /^(token|access_token|api[_-]?key|password|secret|signature|x-amz-signature)$/i.test(key),
    )
  ) {
    throw new CollectionError("provider_response_invalid", false);
  }
  const jobUrl = canonicalizeUrl(url.href);
  const departments = [...(post.departments ?? [])].sort((left, right) => left.id - right.id);
  const department = departments[0];
  const offices = [...(post.offices ?? [])]
    .sort((left, right) => left.id - right.id)
    .map(({ id, name, location }) => ({ id: String(id), name, ...(location ? { location } : {}) }));
  const description = post.content == null ? undefined : descriptionText(post.content);
  if (description && description.length > 100_000)
    throw new CollectionError("snapshot_capacity_exceeded", false);
  const result = discoveredJobSchema.safeParse({
    sourceId: source.id,
    companyId: source.companyId,
    externalId: String(post.id),
    title: post.title,
    description,
    department: department?.name,
    location: post.location?.name || undefined,
    jobUrl,
    canonicalUrl: jobUrl,
    // absolute_url may be a customer-hosted job page with no direct application link.
    ...(url.protocol === "https:" &&
    ["boards.greenhouse.io", "job-boards.greenhouse.io"].includes(url.hostname) &&
    url.pathname.replace(/\/+$/, "").split("/").at(-1) === String(post.id)
      ? { applyUrl: jobUrl }
      : {}),
    observedAt: observedAt.toISOString(),
    providerUpdatedAt: new Date(post.updated_at).toISOString(),
    ...(post.first_published ? { publishedAt: new Date(post.first_published).toISOString() } : {}),
    ...(department || offices.length || post.requisition_id
      ? {
          sourceMetadata: {
            ...(department ? { departmentId: String(department.id) } : {}),
            ...(offices.length ? { offices } : {}),
            ...(post.requisition_id ? { requisitionId: post.requisition_id } : {}),
          },
        }
      : {}),
  });
  if (!result.success) throw new CollectionError("provider_response_invalid", false);
  return result.data;
}
