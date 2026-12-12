export interface DuplicateKeyLikeError {
  code?: unknown;
  codeName?: unknown;
}

export function isDuplicateKeyError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as DuplicateKeyLikeError;
  return candidate.code === 11000 || candidate.codeName === "DuplicateKey";
}

export class RegistrationConflict extends Error {}
