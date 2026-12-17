import type { FastifyInstance, FastifyReply } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';

import { AppError } from '../app/errors.ts';
import { redact } from '../shared/redact.ts';

export const ERROR_STATUS = {
  invalid: 400,
  'confirm-name': 400,
  unauthenticated: 401,
  forbidden: 403,
  'forbidden-address': 403,
  csrf: 403,
  'not-found': 404,
  busy: 409,
  'port-conflict': 409,
  'name-taken': 409,
  'not-installed': 409,
  'already-installed': 409,
  'not-running': 409,
  'setup-done': 409,
  'too-many-attempts': 429,
  internal: 500,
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
  return reply.code(status).send(redact({ error }));
}

function issuePath(instancePath: string): string {
  return instancePath
    .split('/')
    .filter((segment) => segment.length > 0)
    .join('.');
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof AppError) {
      return sendError(reply, statusForCode(error.code), error.code, error.message, error.details);
    }

    if (hasZodFastifySchemaValidationErrors(error)) {
      const issues = error.validation.map((issue) => ({
        path: issuePath(issue.instancePath),
        message: issue.message,
      }));
      return sendError(reply, 400, 'invalid', 'Invalid request', { issues });
    }

    request.log.error({ err: error, reqId: request.id }, 'Unhandled error');
    return sendError(reply, 500, 'internal', 'Internal server error');
  });
}
