import Fastify, { type FastifyBaseLogger, type FastifyInstance, type FastifyRequest } from 'fastify';
import fastifyCookie from '@fastify/cookie';
import fastifySwagger from '@fastify/swagger';
import {
  jsonSchemaTransform,
  jsonSchemaTransformObject,
  serializerCompiler,
  validatorCompiler,
} from 'fastify-type-provider-zod';

import type { AccessService } from '../app/access.ts';
import type { Config } from '../config.ts';
import { redact } from '../shared/redact.ts';
import { registerAccessHooks } from './auth.ts';
import { registerErrorHandler } from './errors.ts';
import { registerAuthRoutes } from './routes/auth.ts';
import { registerHealthRoutes } from './routes/health.ts';
import { registerSetupRoutes } from './routes/setup.ts';
import { registerTokenRoutes } from './routes/tokens.ts';
import { registerStatic } from './static.ts';

export interface ServerDeps {
  config: Config;
  logger?: FastifyBaseLogger;
  access?: AccessService | (() => AccessService | undefined);
}

export function buildServer(deps: ServerDeps): FastifyInstance {
  const { config } = deps;
  let app: FastifyInstance;
  if (deps.logger) {
    app = Fastify({ loggerInstance: deps.logger });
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

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  app.register(fastifyCookie);

  const getAccess = (): AccessService => {
    const access = typeof deps.access === 'function' ? deps.access() : deps.access;
    if (!access) throw new Error('Access service is not configured');
    return access;
  };
  registerAccessHooks(app, { config, getAccess });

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
      api.get('/openapi.json', { config: { auth: 'public' }, schema: { hide: true } }, () => app.swagger());
    },
    { prefix: '/api/v1' },
  );

  registerErrorHandler(app);
  registerStatic(app);

  return app;
}
