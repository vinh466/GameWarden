import { existsSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';

import { sendError } from './errors.ts';

export const PANEL_DIST = resolve(dirname(fileURLToPath(import.meta.url)), '../../../panel/dist');

const NOT_BUILT_HTML =
  '<!doctype html><meta charset="utf-8"><p>GameWarden Core is running; the panel is not built.</p>\n';

function pathname(url: string): string {
  const query = url.indexOf('?');
  return query === -1 ? url : url.slice(0, query);
}

function isApiPath(url: string): boolean {
  const path = pathname(url);
  return path === '/api' || path.startsWith('/api/');
}

function isMcpPath(url: string): boolean {
  const path = pathname(url);
  return path === '/mcp' || path.startsWith('/mcp/');
}

function isWellKnownPath(url: string): boolean {
  const path = pathname(url);
  return path === '/.well-known' || path.startsWith('/.well-known/');
}

export function registerStatic(app: FastifyInstance, panelDist: string = PANEL_DIST): void {
  const hasDist = existsSync(join(panelDist, 'index.html'));
  const assetsDir = `${join(panelDist, 'assets')}${sep}`;

  if (hasDist) {
    // @fastify/static has no route config option; the access onRoute hook marks these non-/api, non-/mcp routes public.
    app.register(fastifyStatic, {
      root: panelDist,
      prefix: '/',
      wildcard: true,
      allowedPath: (_pathName, _root, request) =>
        !isApiPath(request.url) && !isMcpPath(request.url) && !isWellKnownPath(request.url),
      setHeaders: (reply, filePath) => {
        if (filePath.startsWith(assetsDir)) {
          reply.header('cache-control', 'public, max-age=31536000, immutable');
        }
      },
    });
  }

  app.register((instance) => {
    if (!hasDist) {
      instance.get('/', { config: { auth: 'public' }, schema: { hide: true } }, (_request, reply) =>
        reply.type('text/html; charset=utf-8').send(NOT_BUILT_HTML),
      );
    }
  });

  const notFoundOptions = { config: { auth: 'public' } } as unknown as Parameters<
    FastifyInstance['setNotFoundHandler']
  >[0];
  app.setNotFoundHandler(notFoundOptions, (request, reply) => {
    if (isApiPath(request.url)) {
      return sendError(reply, 404, 'not-found', 'Not found');
    }
    if (isMcpPath(request.url) || isWellKnownPath(request.url)) {
      return reply.code(404).type('text/plain; charset=utf-8').send('Not found');
    }
    if (hasDist && pathname(request.url).startsWith('/assets/')) {
      return reply.code(404).type('text/plain; charset=utf-8').send('Not found');
    }
    if (hasDist && (request.method === 'GET' || request.method === 'HEAD')) {
      return reply.type('text/html; charset=utf-8').sendFile('index.html');
    }
    return reply.code(404).type('text/plain; charset=utf-8').send('Not found');
  });
}
