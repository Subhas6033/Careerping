import {
  AuditLog,
  Company,
  Job,
  SnapshotChunk,
  Source,
  SourceCandidate,
  SourceLog,
} from "../models/index.js";

const CORE_MODELS = [
  Company,
  Source,
  Job,
  SourceCandidate,
  SourceLog,
  SnapshotChunk,
  AuditLog,
] as const;

export interface IndexVerification {
  model: string;
  missing: string[];
}

/** Creates declared indexes only; it never drops or rewrites existing indexes. */
export async function initializeCoreIndexes(): Promise<void> {
  for (const model of CORE_MODELS) await model.createIndexes();
}

export async function verifyCoreIndexes(): Promise<IndexVerification[]> {
  const report: IndexVerification[] = [];
  for (const model of CORE_MODELS) {
    const existing = await model.collection.listIndexes().toArray();
    const names = new Set(existing.map((index) => index.name));
    const required = model.schema
      .indexes()
      .map(([, options]) => options.name)
      .filter((name): name is string => Boolean(name));
    const missing = required.filter((name) => !names.has(name));
    report.push({ model: model.modelName, missing });
  }
  return report;
}
