import mongoose, { Schema, model, type HydratedDocument, type Model } from "mongoose";
import type { CompanyInput } from "@careerping/shared";

export interface CompanyRecord extends Omit<CompanyInput, "isActive"> {
  isActive: boolean;
  publicationRevision?: number;
  isPublic?: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type CompanyDocument = HydratedDocument<CompanyRecord>;
export type CompanyModelType = Model<CompanyRecord>;

const companySchema = new Schema<CompanyRecord>(
  {
    publicationRevision: Number,
    isPublic: { type: Boolean, default: false },
    name: { type: String, required: true, trim: true, minlength: 1, maxlength: 160 },
    slug: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 120,
      set: (value: string) =>
        value
          .trim()
          .toLowerCase()
          .replace(/[\s_]+/g, "-")
          .replace(/-+/g, "-"),
      match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
    },
    website: { type: String, trim: true, maxlength: 2048, validate: httpUrlValidator },
    careersUrl: { type: String, trim: true, maxlength: 2048, validate: httpUrlValidator },
    logoUrl: { type: String, trim: true, maxlength: 2048, validate: httpUrlValidator },
    description: { type: String, trim: true, maxlength: 4000 },
    industry: { type: String, trim: true, maxlength: 120 },
    headquarters: { type: String, trim: true, maxlength: 200 },
    isActive: { type: Boolean, default: true, required: true },
  },
  { timestamps: true, strict: "throw", collection: "companies" },
);

function httpUrlValidator(value: string | undefined): boolean {
  if (value === undefined || value === "") return true;
  try {
    const url = new URL(value);
    return (
      (url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password
    );
  } catch {
    return false;
  }
}

companySchema.index({ slug: 1 }, { unique: true, name: "company_slug_unique" });
companySchema.index({ isActive: 1, name: 1, _id: 1 }, { name: "company_browse" });

companySchema.index(
  { name: 1, _id: 1 },
  {
    name: "company_public_name_cursor",
    partialFilterExpression: { isActive: true, isPublic: true },
  },
);

export const Company =
  (mongoose.models.Company as CompanyModelType | undefined) ??
  model<CompanyRecord>("Company", companySchema);
