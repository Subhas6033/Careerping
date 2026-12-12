import {
  companySchema,
  publicCompanySchema,
  type CompanyListQuery,
  type Page,
  type PublicCompany,
  companyUpdateSchema,
  offsetPaginationSchema,
  type CompanyDto,
  type CompanyInput,
} from "@careerping/shared";
import { Types, type ClientSession } from "mongoose";
import { Company, type CompanyRecord } from "../models/company.model.js";
import { isDuplicateKeyError, RegistrationConflict } from "../utils/duplicate-key.js";
import {
  offsetForPage,
  readPublicCursor,
  writePublicCursor,
  literalPrefix,
  InvalidPublicCursorError,
} from "../utils/pagination.js";
import { safePublicUrl } from "../utils/canonical-url.js";
import { parseObjectId } from "../utils/object-id.js";

export interface CompanyListOptions {
  page?: number;
  limit?: number;
  isActive?: boolean;
}

export const companyRepository = {
  async create(input: CompanyInput): Promise<CompanyDto> {
    const value = companySchema.parse(input);
    return toCompanyDto(await Company.create(value));
  },

  async createOrReuseBySlug(input: CompanyInput, session: ClientSession) {
    const value = companySchema.parse(input);
    const existing = await Company.findOne({ slug: value.slug }).session(session);
    if (existing) {
      if (existing.name !== value.name)
        throw new RegistrationConflict(
          "Development company slug belongs to a different display name",
        );
      return { company: toCompanyDto(existing), created: false };
    }
    const company = new Company(value);
    await company.save({ session });
    return { company: toCompanyDto(company), created: true };
  },

  async upsertBySlug(input: CompanyInput): Promise<CompanyDto> {
    const value = companySchema.parse(input);
    try {
      await Company.updateOne(
        { slug: value.slug },
        { $set: value },
        { upsert: true, runValidators: true },
      );
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
      await Company.updateOne({ slug: value.slug }, { $set: value }, { runValidators: true });
    }
    const company = await Company.findOne({ slug: value.slug });
    if (!company) throw new Error("Company upsert completed without a readable document");
    return toCompanyDto(company);
  },

  async listPublic(query: CompanyListQuery): Promise<Page<PublicCompany>> {
    const { cursor, limit, q, sort } = query;
    const direction = sort === "name_desc" ? -1 : 1;
    const match: Record<string, unknown>[] = [publicCompanies];
    if (q) match.push({ $or: [{ name: literalPrefix(q) }, { slug: literalPrefix(q) }] });
    if (cursor) {
      const { value, id } = readPublicCursor(cursor, "companies", query);
      if (!value || value.length > 160) throw new InvalidPublicCursorError();
      const comparison = direction === 1 ? "$gt" : "$lt";
      match.push({
        $or: [{ name: { [comparison]: value } }, { name: value, _id: { [comparison]: id } }],
      });
    }
    const rows = await Company.find({ $and: match })
      .select(companyDirectoryFields)
      .sort({ name: direction, _id: direction })
      .limit(limit + 1)
      .maxTimeMS(2000)
      .lean();
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map(toPublicCompany),
      ...(last && rows.length > limit
        ? { nextCursor: writePublicCursor("companies", query, last.name, last._id) }
        : {}),
    };
  },

  async findPublicById(id: string): Promise<PublicCompany | null> {
    const row = await Company.findOne({ ...publicCompanies, _id: parseObjectId(id) })
      .select(companyDirectoryFields)
      .maxTimeMS(2000)
      .lean();
    return row ? toPublicCompany(row) : null;
  },

  async findById(id: string): Promise<CompanyDto | null> {
    const company = await Company.findById(parseObjectId(id));
    return company ? toCompanyDto(company) : null;
  },

  async findBySlug(slug: string): Promise<CompanyDto | null> {
    const normalized = companySchema.shape.slug.parse(slug);
    const company = await Company.findOne({ slug: normalized });
    return company ? toCompanyDto(company) : null;
  },

  async list(
    options: CompanyListOptions = {},
  ): Promise<{ items: CompanyDto[]; total: number; page: number; limit: number }> {
    const { page, limit } = offsetPaginationSchema.parse({
      page: options.page,
      limit: options.limit,
    });
    const filter = options.isActive === undefined ? {} : { isActive: options.isActive };
    const [companies, total] = await Promise.all([
      Company.find(filter)
        .select(
          "name slug website careersUrl logoUrl description industry headquarters isActive createdAt updatedAt",
        )
        .sort({ name: 1, _id: 1 })
        .skip(offsetForPage(page, limit))
        .limit(limit)
        .lean(),
      Company.countDocuments(filter),
    ]);
    return { items: companies.map(toCompanyDto), total, page, limit };
  },

  async update(id: string, changes: unknown): Promise<CompanyDto | null> {
    const _id = parseObjectId(id);
    const value = companyUpdateSchema.parse(changes);
    const company = await Company.findByIdAndUpdate(
      _id,
      { $set: value },
      { new: true, runValidators: true },
    );
    return company ? toCompanyDto(company) : null;
  },

  async deactivate(id: string): Promise<CompanyDto | null> {
    const company = await Company.findByIdAndUpdate(
      parseObjectId(id),
      { $set: { isActive: false } },
      { new: true },
    );
    return company ? toCompanyDto(company) : null;
  },
};

const publicCompanies = { isPublic: true, isActive: true };
const companyDirectoryFields =
  "name slug website careersUrl logoUrl description industry headquarters";

function toPublicCompany(row: CompanyRecord & { _id: Types.ObjectId }): PublicCompany {
  return publicCompanySchema.parse({
    ...row,
    id: row._id.toHexString(),
    website: safePublicUrl(row.website),
    careersUrl: safePublicUrl(row.careersUrl),
    logoUrl: safePublicUrl(row.logoUrl),
    description: row.description?.replaceAll("<", "‹").replaceAll(">", "›"),
  });
}

function toCompanyDto(record: CompanyRecord & { _id: Types.ObjectId }): CompanyDto {
  return {
    id: record._id.toString(),
    name: record.name,
    slug: record.slug,
    ...(record.website ? { website: record.website } : {}),
    ...(record.careersUrl ? { careersUrl: record.careersUrl } : {}),
    ...(record.logoUrl ? { logoUrl: record.logoUrl } : {}),
    ...(record.description ? { description: record.description } : {}),
    ...(record.industry ? { industry: record.industry } : {}),
    ...(record.headquarters ? { headquarters: record.headquarters } : {}),
    isActive: record.isActive,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}
