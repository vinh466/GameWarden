import type { FastifyInstance, FastifyReply } from 'fastify';
import { DebugLogLevelSchema, JobStateSchema } from '@gamewarden/contracts';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult, JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

import type { Core } from '../app/core.ts';
import { AppError } from '../app/errors.ts';
import type { Doctor, LogRingReader } from '../app/ports.ts';
import {
  debugConfig,
  debugDoctor,
  debugLogs,
  debugQueues,
  debugReconcile,
  debugRuntimeInspect,
  getInstance,
  getJob,
  listActivity,
  listInstances,
  listJobs,
  type AdapterCatalog,
} from '../app/reads.ts';
import type { Config } from '../config.ts';
import { redactSecrets } from '../shared/redact.ts';
import { actorOf } from './auth.ts';
import { sendError } from './errors.ts';

export interface McpRouteDeps {
  config: Config;
  getCore: () => Core;
  getCatalog: () => AdapterCatalog;
  getLogRing: () => LogRingReader;
  getDoctor: () => Doctor;
}

const REGISTERED_TOOL_NAMES = new Set([
  'list_instances',
  'get_instance',
  'list_jobs',
  'get_job',
  'list_activity',
  'tail_console',
  'get_reconcile_state',
  'get_queues',
  'inspect_runtime',
  'get_config',
  'run_doctor',
  'get_core_logs',
]);

type ToolOutcome = 'ok' | 'failed';

interface ToolAudit {
  claim(requestId: unknown): void;
  takeClaimed(responseId: unknown): boolean;
  record(tool: string, outcome: ToolOutcome): Promise<void>;
}

function jsonText(value: unknown): string {
  return JSON.stringify(redactSecrets(value), null, 2) ?? 'null';
}

function okResult(value: unknown): CallToolResult {
  return { content: [{ type: 'text', text: jsonText(value) }] };
}

function errorResult(code: string, message: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text: jsonText({ error: { code, message } }) }] };
}

function idKey(id: unknown): string | undefined {
  return typeof id === 'string' || typeof id === 'number' ? `${typeof id}:${String(id)}` : undefined;
}

function createRequestAudit(record: (tool: string, outcome: ToolOutcome) => Promise<void>): ToolAudit {
  const claimed = new Set<string>();
  return {
    claim(requestId) {
      const key = idKey(requestId);
      if (key !== undefined) claimed.add(key);
    },
    takeClaimed(responseId) {
      const key = idKey(responseId);
      if (key === undefined || !claimed.has(key)) return false;
      claimed.delete(key);
      return true;
    },
    record,
  };
}

async function runAudited(
  tool: string,
  audit: ToolAudit,
  logError: (error: unknown) => void,
  requestId: unknown,
  run: () => unknown,
): Promise<CallToolResult> {
  audit.claim(requestId);
  let outcome: ToolOutcome = 'ok';
  try {
    return okResult(await run());
  } catch (error) {
    outcome = 'failed';
    if (error instanceof AppError) return errorResult(error.code, error.message);
    logError(error);
    return errorResult('internal', '');
  } finally {
    await audit.record(tool, outcome);
  }
}

const optionalInstanceId = z.string().min(1).optional();

function createMcpServer(deps: McpRouteDeps, audit: ToolAudit, logError: (error: unknown) => void): McpServer {
  const server = new McpServer({ name: 'gamewarden', version: deps.config.version });

  server.registerTool(
    'list_instances',
    {
      description: 'List instances with their states, ports and active jobs.',
      inputSchema: z.object({}),
    },
    (_args, extra) =>
      runAudited('list_instances', audit, logError, extra.requestId, async () => ({
        instances: await listInstances(deps.getCore().ctx),
      })),
  );

  server.registerTool(
    'get_instance',
    {
      description: 'Read one instance: settings, secret keys, crash record and console capabilities.',
      inputSchema: z.object({ id: z.string().min(1) }),
    },
    ({ id }, extra) =>
      runAudited('get_instance', audit, logError, extra.requestId, async () => ({
        instance: await getInstance(deps.getCore().ctx, id),
      })),
  );

  server.registerTool(
    'list_jobs',
    {
      description: 'List jobs, newest first, optionally filtered by instance or state.',
      inputSchema: z.object({
        instanceId: optionalInstanceId,
        state: JobStateSchema.optional(),
        limit: z.number().int().min(1).max(200).default(50),
      }),
    },
    ({ instanceId, state, limit }, extra) =>
      runAudited('list_jobs', audit, logError, extra.requestId, async () => {
        return {
          jobs: await listJobs(deps.getCore().ctx, {
            ...(instanceId === undefined ? {} : { instanceId }),
            ...(state === undefined ? {} : { state }),
            limit,
          }),
        };
      }),
  );

  server.registerTool(
    'get_job',
    {
      description: 'Read one job with its log.',
      inputSchema: z.object({ id: z.string().min(1) }),
    },
    ({ id }, extra) => runAudited('get_job', audit, logError, extra.requestId, () => getJob(deps.getCore().ctx, id)),
  );

  server.registerTool(
    'list_activity',
    {
      description: 'List activity rows, newest first, optionally filtered by instance.',
      inputSchema: z.object({
        instanceId: optionalInstanceId,
        limit: z.number().int().min(1).max(200).default(50),
      }),
    },
    ({ instanceId, limit }, extra) =>
      runAudited('list_activity', audit, logError, extra.requestId, async () => {
        return {
          activity: await listActivity(deps.getCore().ctx, {
            ...(instanceId === undefined ? {} : { instanceId }),
            limit,
          }),
        };
      }),
  );

  server.registerTool(
    'tail_console',
    {
      description: 'Read recent console lines from an instance ring.',
      inputSchema: z.object({
        id: z.string().min(1),
        lines: z.number().int().min(1).max(500).default(100),
      }),
    },
    ({ id, lines }, extra) =>
      runAudited('tail_console', audit, logError, extra.requestId, async () => {
        const core = deps.getCore();
        await getInstance(core.ctx, id);
        return core.console.tail(id, lines);
      }),
  );

  server.registerTool(
    'get_reconcile_state',
    {
      description: 'Read desired and actual state, last plan and crash record per instance.',
      inputSchema: z.object({}),
    },
    (_args, extra) =>
      runAudited('get_reconcile_state', audit, logError, extra.requestId, () => {
        const core = deps.getCore();
        return debugReconcile(core.ctx, core.reconciler);
      }),
  );

  server.registerTool(
    'get_queues',
    {
      description: 'Read the running and waiting queue items per instance.',
      inputSchema: z.object({}),
    },
    (_args, extra) => runAudited('get_queues', audit, logError, extra.requestId, () => debugQueues(deps.getCore().ctx)),
  );

  server.registerTool(
    'inspect_runtime',
    {
      description: 'Read the masked Docker inspect record of an instance container.',
      inputSchema: z.object({ id: z.string().min(1) }),
    },
    ({ id }, extra) =>
      runAudited('inspect_runtime', audit, logError, extra.requestId, () =>
        debugRuntimeInspect(deps.getCore().ctx, id),
      ),
  );

  server.registerTool(
    'get_config',
    {
      description: 'Read Core configuration and the loaded adapters.',
      inputSchema: z.object({}),
    },
    (_args, extra) =>
      runAudited('get_config', audit, logError, extra.requestId, () => debugConfig(deps.config, deps.getCatalog())),
  );

  server.registerTool(
    'run_doctor',
    {
      description: 'Run the host doctor checks.',
      inputSchema: z.object({}),
    },
    (_args, extra) => runAudited('run_doctor', audit, logError, extra.requestId, () => debugDoctor(deps.getDoctor())),
  );

  server.registerTool(
    'get_core_logs',
    {
      description: 'Read Core log lines from the in-memory ring.',
      inputSchema: z.object({
        instanceId: optionalInstanceId,
        jobId: z.string().min(1).optional(),
        level: DebugLogLevelSchema.optional(),
        limit: z.number().int().min(1).max(2000).default(200),
      }),
    },
    ({ instanceId, jobId, level, limit }, extra) =>
      runAudited('get_core_logs', audit, logError, extra.requestId, () =>
        debugLogs(deps.getLogRing(), {
          ...(instanceId === undefined ? {} : { instanceId }),
          ...(jobId === undefined ? {} : { jobId }),
          ...(level === undefined ? {} : { level }),
          limit,
        }),
      ),
  );

  return server;
}

/** Records `mcp.call` for SDK-level failures (unknown tool, invalid arguments): no tool handler ran for them. */
function attachToolAudit(transport: StreamableHTTPServerTransport, audit: ToolAudit): void {
  const pending = new Map<string, string>();

  transport.onmessage = (message: JSONRPCMessage) => {
    if (!('method' in message) || message.method !== 'tools/call' || !('id' in message)) return;
    const key = idKey(message.id);
    if (key === undefined) return;
    const params = 'params' in message ? (message.params as unknown) : undefined;
    const rawName =
      typeof params === 'object' &&
      params !== null &&
      'name' in params &&
      typeof (params as { name?: unknown }).name === 'string'
        ? (params as { name: string }).name
        : undefined;
    const tool = rawName !== undefined && REGISTERED_TOOL_NAMES.has(rawName) ? rawName : 'unknown';
    pending.set(key, tool);
  };

  const send = transport.send.bind(transport);
  transport.send = async (message, options) => {
    const outgoing = redactSecrets(message);
    const entries = (Array.isArray(message) ? message : [message]) as unknown[];
    for (const raw of entries) {
      if (typeof raw !== 'object' || raw === null) continue;
      const response = raw as { id?: unknown; result?: unknown };
      const key = idKey(response.id);
      if (key === undefined) continue;
      const tool = pending.get(key);
      if (tool === undefined) continue;
      pending.delete(key);
      if (audit.takeClaimed(response.id)) continue;
      const result = response.result;
      const failed =
        !('result' in response) ||
        (typeof result === 'object' && result !== null && (result as { isError?: unknown }).isError === true);
      await audit.record(tool, failed ? 'failed' : 'ok');
    }
    await send(outgoing, options);
  };
}

const INTERNAL_ERROR_BODY = JSON.stringify({ error: { code: 'internal', message: 'Internal server error' } });

export function registerMcpRoutes(app: FastifyInstance, deps: McpRouteDeps): void {
  app.post('/mcp', { config: { auth: 'token' }, schema: { hide: true } }, async (request, reply) => {
    const actor = actorOf(request);
    const core = deps.getCore();
    const logError = (error: unknown): void => {
      request.log.error({ err: error, reqId: request.id, actor }, 'MCP tool failed');
    };
    const audit = createRequestAudit(async (tool, outcome) => {
      await core.activity.record({
        actor,
        action: 'mcp.call',
        result: outcome,
        details: { tool },
      });
    });
    const server = createMcpServer(deps, audit, logError);
    // exactOptionalPropertyTypes: the SDK types omit `undefined`, but an explicit absent generator is the stateless mode.
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    } as unknown as ConstructorParameters<typeof StreamableHTTPServerTransport>[0]);
    attachToolAudit(transport, audit);
    await server.connect(transport);
    reply.hijack();
    reply.raw.on('close', () => {
      void Promise.allSettled([transport.close(), server.close()]);
    });
    try {
      await transport.handleRequest(request.raw, reply.raw, request.body);
    } catch (error) {
      request.log.error({ err: error, reqId: request.id, actor }, 'MCP request failed');
      if (!reply.raw.headersSent && !reply.raw.writableEnded) {
        reply.raw.statusCode = 500;
        reply.raw.setHeader('content-type', 'application/json; charset=utf-8');
        reply.raw.end(INTERNAL_ERROR_BODY);
      } else if (!reply.raw.writableEnded) {
        reply.raw.destroy();
      }
    }
  });

  const methodNotAllowed = (_request: unknown, reply: FastifyReply) => {
    reply.header('allow', 'POST');
    return sendError(reply, 405, 'method-not-allowed', 'Method not allowed');
  };
  app.get('/mcp', { config: { auth: 'token' }, schema: { hide: true } }, methodNotAllowed);
  app.delete('/mcp', { config: { auth: 'token' }, schema: { hide: true } }, methodNotAllowed);
}
