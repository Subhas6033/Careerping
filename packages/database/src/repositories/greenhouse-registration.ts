import mongoose, { type ClientSession } from "mongoose";
import { companySlugSchema, type SourceDto } from "@careerping/shared";
import { isDuplicateKeyError, RegistrationConflict } from "../utils/duplicate-key.js";
import { companyRepository } from "./company.repository.js";
import { sourceRepository } from "./source.repository.js";

export async function registerGreenhouse(
  slug: string,
  name: string,
  board: string,
  onRegistered?: (source: SourceDto, created: boolean, session: ClientSession) => Promise<void>,
) {
  slug = companySlugSchema.parse(slug);
  if (
    board.toLowerCase() === "development-fixture-board" ||
    ["careerping-synthetic-studio", "careerping-development-fixture"].includes(slug)
  )
    throw new Error("Reserved fixture identity");
  for (let attempt = 1; ; attempt += 1) {
    try {
      // Each retry constructs fresh documents. Avoid Mongoose rollback tracking,
      // which attempts to restore __v on the strict providerConfig subdocument.
      return await mongoose.connection.getClient().withSession((session) =>
        session.withTransaction(async () => {
          const company = await companyRepository.createOrReuseBySlug(
            { slug, name, isActive: true },
            session,
          );
          const source = await sourceRepository.registerGreenhouse(
            company.company.id,
            board,
            session,
          );
          assertGreenhouseConfiguration(source.source, board);
          await onRegistered?.(source.source, source.created, session);
          return {
            company: company.company,
            source: source.source,
            companyCreated: company.created,
            sourceCreated: source.created,
          };
        }),
      );
    } catch (error) {
      // A duplicate aborts the transaction. Re-read both identities in a fresh snapshot.
      if (!isDuplicateKeyError(error)) throw error;
      if (attempt === 3)
        throw new Error(
          "Development Greenhouse registration could not resolve an identity collision",
          { cause: error },
        );
    }
  }
}

export function assertGreenhouseConfiguration(
  source: Awaited<ReturnType<typeof sourceRepository.create>>,
  board: string,
): void {
  if (
    source.endpointUrl ||
    source.providerConfig?.tenantIdentifier !== undefined ||
    source.providerConfig?.apiVersion !== undefined ||
    source.providerConfig?.resourcePath !== undefined ||
    (source.providerConfig?.boardIdentifier !== undefined &&
      source.providerConfig.boardIdentifier !== board)
  ) {
    throw new RegistrationConflict(
      "Development Greenhouse source has incompatible endpoint configuration",
    );
  }
}
