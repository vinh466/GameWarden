import Fastify, {
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyLoggerOptions,
  type FastifyRequest,
} from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifySwagger from '@fastify/swagger';
import {
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';

import type { AccessService } from '../app/access.ts';
import type { Core } from '../app/core.ts';
import type { AdapterCatalog } from '../app/reads.ts';
import type { Config } from '../config.ts';
import { redact, redactSecrets } from '../shared/redact.ts';
import { registerAccessHooks } from './auth.ts';
import { registerErrorHandler } from './errors.ts';
import { registerConsoleRoutes } from './routes/console.ts';
import { registerEventRoutes } from './routes/events.ts';
import { registerAdapterRoutes } from './routes/adapters.ts';
import { registerActivityRoutes } from './routes/activity.ts';
import { registerAuthRoutes } from './routes/auth.ts';
import { registerHealthRoutes } from './routes/health.ts';
import { registerInstanceRoutes } from './routes/instances.ts';
import { registerJobRoutes } from './routes/jobs.ts';
import { registerSetupRoutes } from './routes/setup.ts';
import { registerTokenRoutes } from './routes/tokens.ts';
import { registerSseLifecycle } from './sse.ts';
import { registerStatic } from './static.ts';

export interface ServerDeps {
  config: Config;
  logger?: FastifyBaseLogger;
  /** Production wiring from `createLogger(config)` in `infra/log.ts` (tests pass `logger` instead). */
  loggerOptions?: FastifyLoggerOptions;
  access?: AccessService | (() => AccessService | undefined);
  core?: Core | (() => Core | undefined);
  catalog?: AdapterCatalog | (() => AdapterCatalog | undefined);
  /** Tests and `gen.ts` only: production must wire access, core and catalog or fail at startup. */
  allowUnconfigured?: boolean;
  /** The built panel directory; tests pass their own so the result does not depend on a local build. */
  panelDist?: string;
}

export function buildServer(deps: ServerDeps): FastifyInstance {
  if (!deps.allowUnconfigured) {
    const missing: string[] = [];
    if (deps.access === undefined) missing.push('access');
    if (deps.core === undefined) missing.push('core');
    if (deps.catalog === undefined) missing.push('catalog');
    if (missing.length > 0) {
      throw new Error(
        `buildServer requires ${missing.join(', ')} in production; pass allowUnconfigured only for gen.ts and tests`,
      );
    }
  }
  const { config } = deps;
  let app: FastifyInstance;
  if (deps.logger) {
    app = Fastify({ loggerInstance: deps.logger });
  } else if (deps.loggerOptions) {
    app = Fastify({ logger: deps.loggerOptions });
  } else {
    app = Fastify({
      logger: {
        level: config.logLevel,
        serializers: {
          req: (request: FastifyRequest) =>
            redact({
              method: request.method,
              url: request.url,
              host: request.host,
              remoteAddress: request.ip,
            }),
          res: (reply: { statusCode?: number }) => redact({ statusCode: reply.statusCode ?? 0 }),
          err: (error: Error & { code?: string }) =>
            redact({
              type: error.name,
              message: error.message,
              stack: error.stack ?? '',
              code: error.code ?? '',
            }),
        },
      },
    });
  }

  const defaultJsonParser = app.getDefaultJsonParser('error', 'error');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    if (body.length === 0) {
      done(null, undefined);
      return;
    }
    void defaultJsonParser(request, body as string, done);
  });

  const zodValidator: typeof validatorCompiler = (options) => {
    const validate = validatorCompiler(options);
    if (options.httpPart !== 'body') return validate;
    return (data: unknown) => validate(data === null ? {} : data);
  };
  app.setValidatorCompiler(zodValidator);
  app.setSerializerCompiler(serializerCompiler);
  app.register(fastifyCookie);

  const getAccess = (): AccessService => {
    const access = typeof deps.access === 'function' ? deps.access() : deps.access;
    if (!access) throw new Error('Access service is not configured');
    return access;
  };
  const getCore = (): Core => {
    const core = typeof deps.core === 'function' ? deps.core() : deps.core;
    if (!core) throw new Error('Core is not configured');
    return core;
  };
  const getCatalog = (): AdapterCatalog => {
    const catalog = typeof deps.catalog === 'function' ? deps.catalog() : deps.catalog;
    if (!catalog) throw new Error('Adapter catalog is not configured');
    return catalog;
  };
  registerAccessHooks(app, { config, getAccess });
  registerSseLifecycle(app);

  // Every response passes redactSecrets(), except the two that carry a secret on purpose (reveal, token creation),
  // which set `cache-control: no-store`.
  app.addHook('onSend', async (_request, reply, payload) => {
    if (
      String(reply.getHeader('cache-control') ?? '')
        .toLowerCase()
        .includes('no-store')
    )
      return payload;
    if (typeof payload !== 'string' || payload.length === 0) return payload;
    const contentType = String(reply.getHeader('content-type') ?? '');
    if (contentType.includes('json')) {
      try {
        return JSON.stringify(redactSecrets(JSON.parse(payload) as unknown));
      } catch {
        return redactSecrets(payload);
      }
    }
    return redactSecrets(payload);
  });

  app.register(fastifySwagger, {
    openapi: {
      openapi: '3.1.0',
      info: {
        title: 'GameWarden Core',
        version: config.version,
      },
    },
    transform: jsonSchemaTransform,
    transformObject: jsonSchemaTransformObject,
  });

  app.register(
    (api) => {
      registerHealthRoutes(api, config);
      registerSetupRoutes(api, getAccess);
      registerAuthRoutes(api, getAccess);
      registerTokenRoutes(api, getAccess);
      registerAdapterRoutes(api, getCatalog);
      registerInstanceRoutes(api, getCore);
      registerJobRoutes(api, getCore);
      registerActivityRoutes(api, getCore);
      registerEventRoutes(api, config, getCore, getAccess);
      registerConsoleRoutes(api, getCore, getAccess);
      api.get('/openapi.json', { config: { auth: 'public' }, schema: { hide: true } }, () => app.swagger());
    },
    { prefix: '/api/v1' },
  );

  registerErrorHandler(app);
  registerStatic(app, deps.panelDist);

  return app;
}
