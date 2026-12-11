import {
  companySchema,
  companyUpdateSchema,
  offsetPaginationSchema,
  type CompanyDto,
  type CompanyInput,
} from "@careerping/shared";
import { Types } from "mongoose";
import { Company, type CompanyRecord } from "../models/company.model.js";
import { isDuplicateKeyError } from "../utils/duplicate-key.js";
import { offsetForPage } from "../utils/pagination.js";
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
