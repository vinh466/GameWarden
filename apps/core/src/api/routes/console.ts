import type { FastifyInstance } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { InstanceIdParamsSchema } from '@gamewarden/contracts';
import { z } from 'zod';

import type { AccessService } from '../../app/access.ts';
import type { Core } from '../../app/core.ts';
import { getInstance } from '../../app/reads.ts';
import { actorOf } from '../auth.ts';
import { openSse } from '../sse.ts';
import { streamRecheck } from './events.ts';

const ConsoleInputSchema = z.object({
  line: z
    .string()
    .min(1)
    .max(1000)
    .regex(/^[^\r\n]*$/, 'must not contain line breaks'),
});

export function registerConsoleRoutes(app: FastifyInstance, getCore: () => Core, getAccess: () => AccessService): void {
  const server = app.withTypeProvider<ZodTypeProvider>();

  server.get(
    '/instances/:id/console',
    { config: { auth: 'any' }, schema: { params: InstanceIdParamsSchema, hide: true } },
    async (request, reply) => {
      const core = getCore();
      const { id } = request.params;
      await getInstance(core.ctx, id); // 404 before the reply is hijacked
      const header = request.headers['last-event-id'];
      const lastEventId = typeof header === 'string' && header.length > 0 ? header : undefined;
      const stream = openSse(request, reply, { recheck: streamRecheck(app, request, getAccess) });
      const subscription = core.console.subscribe(id, lastEventId, (message) => {
        if (message.type === 'line') {
          const { id: entryId, ...data } = message.entry;
          stream.send({ event: 'line', id: entryId, data: { at: data.at, stream: data.stream, text: data.text } });
        } else if (message.type === 'reset') stream.send({ event: 'reset', data: {} });
        else if (message.type === 'state') stream.send({ event: 'state', data: { running: message.running } });
        else stream.end();
      });
      stream.onClose(() => subscription.close());
    },
  );

  server.post(
    '/instances/:id/console',
    {
      config: { auth: 'session' },
      schema: { params: InstanceIdParamsSchema, body: ConsoleInputSchema, response: { 204: z.null() } },
    },
    async (request, reply) => {
      await getCore().console.sendLine(request.params.id, request.body.line, actorOf(request));
      return reply.code(204).send(null);
    },
  );
}
