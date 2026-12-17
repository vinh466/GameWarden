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
import type { Doctor, LogRingReader } from '../app/ports.ts';
import type { AdapterCatalog } from '../app/reads.ts';
import type { Config } from '../config.ts';
import { redact, redactSecrets } from '../shared/redact.ts';
import { registerAccessHooks } from './auth.ts';
import { registerErrorHandler } from './errors.ts';
import { registerConsoleRoutes } from './routes/console.ts';
import { registerDebugRoutes } from './routes/debug.ts';
import { registerEventRoutes } from './routes/events.ts';
import { registerAdapterRoutes } from './routes/adapters.ts';
import { registerActivityRoutes } from './routes/activity.ts';
import { registerAuthRoutes } from './routes/auth.ts';
import { registerHealthRoutes } from './routes/health.ts';
import { registerInstanceRoutes } from './routes/instances.ts';
import { registerJobRoutes } from './routes/jobs.ts';
import { registerMcpRoutes } from './mcp.ts';
import { registerScheduleRoutes } from './routes/schedules.ts';
import { registerSetupRoutes } from './routes/setup.ts';
import { registerTokenRoutes } from './routes/tokens.ts';
import { registerSseLifecycle } from './sse.ts';
import { registerStatic } from './static.ts';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** Only reveal (secret) and token creation carry a secret on purpose; every other response is redacted. */
    revealsSecret?: boolean;
  }
}

export interface ServerDeps {
  config: Config;
  logger?: FastifyBaseLogger;
  /** Production wiring from `createLogger(config)` in `infra/log.ts` (tests pass `logger` instead). */
  loggerOptions?: FastifyLoggerOptions;
  access?: AccessService | (() => AccessService | undefined);
  core?: Core | (() => Core | undefined);
  catalog?: AdapterCatalog | (() => AdapterCatalog | undefined);
  logRing?: LogRingReader | (() => LogRingReader | undefined);
  doctor?: Doctor | (() => Doctor | undefined);
  /** Tests and `gen.ts` only: production must wire access, core, catalog, logRing and doctor or fail at startup. */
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
    if (deps.logRing === undefined) missing.push('logRing');
    if (deps.doctor === undefined) missing.push('doctor');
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
  const getLogRing = (): LogRingReader => {
    const logRing = typeof deps.logRing === 'function' ? deps.logRing() : deps.logRing;
    if (!logRing) throw new Error('Log ring is not configured');
    return logRing;
  };
  const getDoctor = (): Doctor => {
    const doctor = typeof deps.doctor === 'function' ? deps.doctor() : deps.doctor;
    if (!doctor) throw new Error('Doctor is not configured');
    return doctor;
  };
  registerAccessHooks(app, { config, getAccess });
  registerSseLifecycle(app);

  // Every response passes redactSecrets(), except successful responses from the two routes that carry a secret on
  // purpose (reveal, token creation). Those routes set `config: { revealsSecret: true }` and `cache-control:
  // no-store`; an error reply from them is still redacted (status >= 400 never skips).
  app.addHook('onSend', async (request, reply, payload) => {
    if (request.routeOptions.config.revealsSecret === true && reply.statusCode < 400) return payload;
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
      registerScheduleRoutes(api, getCore);
      registerJobRoutes(api, getCore);
      registerActivityRoutes(api, getCore);
      registerDebugRoutes(api, { config, getCore, getCatalog, getLogRing, getDoctor });
      registerEventRoutes(api, config, getCore, getAccess);
      registerConsoleRoutes(api, getCore, getAccess);
      api.get('/openapi.json', { config: { auth: 'public' }, schema: { hide: true } }, () => app.swagger());
    },
    { prefix: '/api/v1' },
  );

  registerMcpRoutes(app, { config, getCore, getCatalog, getLogRing, getDoctor });
  registerErrorHandler(app);
  registerStatic(app, deps.panelDist);

  return app;
}
