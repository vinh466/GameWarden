import { sessionCookie } from './access-harness.ts';

export const SAME_ORIGIN = 'http://localhost';

/** Session cookie plus the same-origin header every non-GET session request needs (REQ-ACC-002). */
export function sessionHeaders(sessionToken: string): Record<string, string> {
  return { cookie: sessionCookie(sessionToken), origin: SAME_ORIGIN };
}

export function tokenHeaders(token: string): Record<string, string> {
  return { authorization: `Bearer ${token}` };
}
