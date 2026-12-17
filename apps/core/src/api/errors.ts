import type { FastifyInstance, FastifyReply } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';

import { AppError } from '../app/errors.ts';
import { redactSecrets } from '../shared/redact.ts';

export const ERROR_STATUS = {
  invalid: 400,
  'confirm-name': 400,
  unauthenticated: 401,
  forbidden: 403,
  'forbidden-address': 403,
  csrf: 403,
  'not-found': 404,
  busy: 409,
  'adapter-missing': 409,
  'not-cancellable': 409,
  'no-image-update': 409,
  'port-conflict': 409,
  'name-taken': 409,
  'not-installed': 409,
  'already-installed': 409,
  'not-running': 409,
  'setup-done': 409,
  'payload-too-large': 413,
  'unsupported-media-type': 415,
  'too-many-attempts': 429,
  internal: 500,
  'runtime-unavailable': 503,
} as const satisfies Record<string, number>;

export type ErrorCode = keyof typeof ERROR_STATUS;

export function statusForCode(code: string): number {
  return (ERROR_STATUS as Record<string, number>)[code] ?? 500;
}

export function sendError(
  reply: FastifyReply,
  status: number,
  code: string,
  message: string,
  details?: unknown,
): FastifyReply {
  const error = details === undefined ? { code, message } : { code, message, details };
  return reply.code(status).send(redactSecrets({ error }));
}

function issuePath(instancePath: string): string {
  return instancePath
    .split('/')
    .filter((segment) => segment.length > 0)
    .join('.');
}

function validationIssues(
  validation: Array<{ keyword?: string; instancePath: string; message?: string; params?: unknown }>,
): Array<{ path: string; message: string }> {
  const issues: Array<{ path: string; message: string }> = [];
  for (const issue of validation) {
    const base = issuePath(issue.instancePath);
    const message = issue.message ?? 'Invalid value';
    if (issue.keyword === 'unrecognized_keys') {
      const keys =
        typeof issue.params === 'object' && issue.params !== null
          ? (issue.params as { keys?: unknown }).keys
          : undefined;
      if (Array.isArray(keys) && keys.length > 0) {
        for (const key of keys) {
          if (typeof key !== 'string') continue;
          issues.push({ path: base === '' ? key : `${base}.${key}`, message });
        }
        continue;
      }
    }
    issues.push({ path: base, message });
  }
  return issues;
}

function clientError(error: unknown): { statusCode: number; message: string } | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  const candidate = error as { statusCode?: unknown; message?: unknown };
  if (typeof candidate.statusCode !== 'number' || candidate.statusCode < 400 || candidate.statusCode >= 500) {
    return undefined;
  }
  return {
    statusCode: candidate.statusCode,
    message: typeof candidate.message === 'string' ? candidate.message : '',
  };
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return sendError(reply, statusForCode(error.code), error.code, error.message, error.details);
    }

    if (hasZodFastifySchemaValidationErrors(error)) {
      const issues = validationIssues(error.validation);
      return sendError(reply, 400, 'invalid', 'Invalid request', { issues });
    }

    const fastifyError = clientError(error);
    if (fastifyError) {
      const { statusCode, message } = fastifyError;
      const code = statusCode === 413 ? 'payload-too-large' : statusCode === 415 ? 'unsupported-media-type' : 'invalid';
      return sendError(reply, statusCode, code, message || (statusCode === 400 ? 'Invalid request' : 'Request failed'));
    }

    const auth = request.auth;
    const actor = auth === undefined ? undefined : auth.kind === 'operator' ? 'operator' : `token:${auth.name}`;
    request.log.error({ err: error, reqId: request.id, ...(actor === undefined ? {} : { actor }) }, 'Unhandled error');
    return sendError(reply, 500, 'internal', 'Internal server error');
  });
}
