import type { TokenSummary } from '@gamewarden/contracts';

export const TOKEN_NAME_MAX_LENGTH = 64;

export type TokenNameProblem = 'required' | 'too-long';

export function normalizeTokenName(name: string): string {
  return name.trim();
}

/** Core accepts 1 to 64 characters; the panel checks the trimmed name it will send. */
export function tokenNameProblem(name: string): TokenNameProblem | null {
  const normalized = normalizeTokenName(name);
  if (normalized.length === 0) return 'required';
  if (normalized.length > TOKEN_NAME_MAX_LENGTH) return 'too-long';
  return null;
}

export function canRevokeToken(token: Pick<TokenSummary, 'revokedAt'>): boolean {
  return token.revokedAt === null;
}
