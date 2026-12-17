import { z } from 'zod';

export const TokenScopeSchema = z.enum(['read']);
export type TokenScope = z.infer<typeof TokenScopeSchema>;

export const SetupStatusResponseSchema = z.object({
  needed: z.boolean(),
});
export type SetupStatusResponse = z.infer<typeof SetupStatusResponseSchema>;

export const SetupRequestSchema = z.object({
  token: z.string().min(1),
  username: z.string().min(3).max(32),
  password: z.string().min(12),
});
export type SetupRequest = z.infer<typeof SetupRequestSchema>;

export const SetupResponseSchema = z.object({
  username: z.string(),
});
export type SetupResponse = z.infer<typeof SetupResponseSchema>;

export const LoginRequestSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

export const LoginResponseSchema = z.object({
  username: z.string(),
});
export type LoginResponse = z.infer<typeof LoginResponseSchema>;

export const AuthMeResponseSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('operator'), username: z.string() }),
  z.object({ kind: z.literal('token'), name: z.string(), scope: TokenScopeSchema }),
]);
export type AuthMeResponse = z.infer<typeof AuthMeResponseSchema>;

export const CreateTokenRequestSchema = z.object({
  name: z.string().min(1).max(64),
  scope: TokenScopeSchema.default('read'),
});
export type CreateTokenRequest = z.infer<typeof CreateTokenRequestSchema>;

export const TokenSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  scope: TokenScopeSchema,
  createdAt: z.string(),
  lastUsedAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
});
export type TokenSummary = z.infer<typeof TokenSummarySchema>;

export const TokenListResponseSchema = z.object({
  tokens: z.array(TokenSummarySchema),
});
export type TokenListResponse = z.infer<typeof TokenListResponseSchema>;

export const TokenCreatedResponseSchema = TokenSummarySchema.extend({
  token: z.string(),
});
export type TokenCreatedResponse = z.infer<typeof TokenCreatedResponseSchema>;

export const TokenIdParamsSchema = z.object({
  id: z.string().min(1),
});
export type TokenIdParams = z.infer<typeof TokenIdParamsSchema>;
