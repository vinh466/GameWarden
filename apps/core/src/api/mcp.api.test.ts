import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreateInstanceResponse, TokenCreatedResponse } from '@gamewarden/contracts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

import type { Check } from '../app/ports.ts';
import { registerSecret } from '../shared/redact.ts';
import { createApiHarness, type ApiHarness } from '../../test/api-harness.ts';
import { sessionHeaders, tokenHeaders } from '../../test/api-helpers.ts';
import { setupOperator, type ErrorBody } from '../../test/access-harness.ts';

const TOOL_NAMES = [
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
];
const SECRET = 'mcp-secret-7b1e9d3c';
const ACCEPT = 'application/json, text/event-stream';

function textOf(result: unknown): string {
  const content = (result as { content?: unknown }).content;
  if (!Array.isArray(content)) throw new Error('tool result has no content');
  for (const entry of content) {
    if (typeof entry === 'object' && entry !== null && (entry as { type?: unknown }).type === 'text') {
      const text = (entry as { text?: unknown }).text;
      if (typeof text === 'string') return text;
    }
  }
  throw new Error('tool result has no text content');
}

describe('MCP server', () => {
  let harness: ApiHarness;
  let sessionToken: string;
  let base: string;
  const clients: Client[] = [];

  beforeEach(async () => {
    harness = await createApiHarness();
    ({ sessionToken } = await setupOperator(harness));
    await harness.app.listen({ host: '127.0.0.1', port: 0 });
    const address = harness.app.server.address();
    if (typeof address !== 'object' || address === null) throw new Error('no address');
    base = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    for (const client of clients.splice(0)) await client.close().catch(() => undefined);
    await harness.close();
  });

  async function createToken(name = 'agent'): Promise<string> {
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/tokens',
      headers: sessionHeaders(sessionToken),
      payload: { name, scope: 'read' },
    });
    expect(response.statusCode).toBe(201);
    return response.json<TokenCreatedResponse>().token;
  }

  async function connect(token: string): Promise<Client> {
    const transport = new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    });
    const client = new Client({ name: 'gw-mcp-test', version: '1.0.0' });
    await client.connect(transport);
    clients.push(client);
    return client;
  }

  async function createFake(secrets?: Record<string, string>): Promise<CreateInstanceResponse> {
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances',
      headers: sessionHeaders(sessionToken),
      payload: {
        name: 'fake-one',
        adapterId: 'fake-game',
        ...(secrets === undefined ? {} : { secrets }),
      },
    });
    expect(response.statusCode).toBe(201);
    return response.json<CreateInstanceResponse>();
  }

  const initializePayload = {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'raw-test', version: '1.0.0' },
    },
  };

  it('lists the MVP tools and calls list_instances and get_reconcile_state with a read token', async () => {
    const created = await createFake();
    await harness.drive();
    const token = await createToken();
    const client = await connect(token);

    const listed = await client.listTools();
    expect(listed.tools.map((tool) => tool.name)).toEqual(TOOL_NAMES);

    const instances = await client.callTool({ name: 'list_instances', arguments: {} });
    expect(instances.isError ?? false).toBe(false);
    expect(JSON.parse(textOf(instances))).toMatchObject({
      instances: [{ id: created.instance.id, state: 'stopped' }],
    });

    const reconcile = await client.callTool({ name: 'get_reconcile_state', arguments: {} });
    expect(reconcile.isError ?? false).toBe(false);
    const rows = JSON.parse(textOf(reconcile)) as Array<{ id: string; state: string }>;
    expect(rows.find((row) => row.id === created.instance.id)).toMatchObject({
      id: created.instance.id,
      state: 'stopped',
    });

    const calls = (await harness.activityRows()).filter((row) => row.action === 'mcp.call');
    expect(calls).toHaveLength(2);
    for (const row of calls) {
      expect(row).toMatchObject({ actor: 'token:agent', action: 'mcp.call', result: 'ok' });
      const details = row.details as Record<string, unknown>;
      expect(Object.keys(details)).toEqual(['tool']);
      expect(typeof details.tool).toBe('string');
    }
    expect(calls.map((row) => (row.details as { tool: string }).tool).sort()).toEqual([
      'get_reconcile_state',
      'list_instances',
    ]);
  });

  it('rejects a missing token and a session cookie alone, and answers 405 for GET and DELETE only with a token', async () => {
    const postHeaders = { accept: ACCEPT, 'content-type': 'application/json' };

    const anonymous = await harness.app.inject({
      method: 'POST',
      url: '/mcp',
      headers: postHeaders,
      payload: initializePayload,
    });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json<ErrorBody>().error.code).toBe('unauthenticated');

    const cookieOnly = await harness.app.inject({
      method: 'POST',
      url: '/mcp',
      headers: { ...sessionHeaders(sessionToken), ...postHeaders },
      payload: initializePayload,
    });
    expect(cookieOnly.statusCode).toBe(401);
    expect(cookieOnly.json<ErrorBody>().error.code).toBe('unauthenticated');

    for (const method of ['GET', 'DELETE'] as const) {
      const noToken = await harness.app.inject({ method, url: '/mcp' });
      expect(noToken.statusCode, method).toBe(401);
      expect(noToken.json<ErrorBody>().error.code).toBe('unauthenticated');
    }

    const token = await createToken();
    for (const method of ['GET', 'DELETE'] as const) {
      const response = await harness.app.inject({ method, url: '/mcp', headers: tokenHeaders(token) });
      expect(response.statusCode, method).toBe(405);
    }
  });

  it('redacts a seeded secret from every tool result and keeps only the tool name in activity', async () => {
    await harness.core.console.start();
    const created = await createFake({ adminPassword: SECRET });
    const now = harness.clock.now();
    await harness.core.ctx.jobs.appendLog({
      jobId: created.jobId,
      seq: 9999,
      at: now,
      line: `job leaks ${SECRET}`,
    });
    await harness.insertRawActivity({
      id: 'seeded-activity',
      at: now,
      actor: 'operator',
      action: 'test.seeded',
      instanceId: 'fake-one',
      jobId: created.jobId,
      result: 'ok',
      details: { note: `activity leaks ${SECRET}` },
    });
    harness.logRing.push({ level: 30, time: 1, msg: `log leaks ${SECRET}`, instanceId: 'fake-one' });

    await harness.drive();
    const started = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances/fake-one/actions/start',
      headers: sessionHeaders(sessionToken),
    });
    expect(started.statusCode).toBe(200);
    await harness.drive();

    const sent = await harness.app.inject({
      method: 'POST',
      url: '/api/v1/instances/fake-one/console',
      headers: sessionHeaders(sessionToken),
      payload: { line: SECRET },
    });
    expect(sent.statusCode).toBe(204);
    harness.runtime.pushLog('fake-one', `Unknown command: ${SECRET} (try save, exit, crash, hang, spam)`);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      await new Promise((resolve) => setImmediate(resolve));
      if (harness.core.console.tail('fake-one', 500).some((entry) => entry.text.includes('Unknown command'))) break;
    }

    const token = await createToken();
    const client = await connect(token);
    const calls: Array<[string, Record<string, unknown>]> = [
      ['list_instances', {}],
      ['get_instance', { id: 'fake-one' }],
      ['list_jobs', { instanceId: 'fake-one' }],
      ['get_job', { id: created.jobId }],
      ['list_activity', { instanceId: 'fake-one' }],
      ['tail_console', { id: 'fake-one' }],
      ['get_reconcile_state', {}],
      ['get_queues', {}],
      ['inspect_runtime', { id: 'fake-one' }],
      ['get_config', {}],
      ['run_doctor', {}],
      ['get_core_logs', { limit: 2000 }],
    ];

    for (const [name, args] of calls) {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError ?? false, name).toBe(false);
      const text = textOf(result);
      expect(text, name).not.toContain(SECRET);
      if (name === 'tail_console') {
        expect(text).toContain('Unknown command: ••••');
        const lines = JSON.parse(text) as Array<{ text: string }>;
        expect(lines.some((line) => line.text.includes('Unknown command: ••••'))).toBe(true);
      }
      if (name === 'get_job' || name === 'list_activity' || name === 'get_core_logs') {
        expect(text, name).toContain('••••');
      }
    }

    const mcpRows = (await harness.activityRows()).filter((row) => row.action === 'mcp.call');
    expect(mcpRows).toHaveLength(calls.length);
    for (const row of mcpRows) {
      expect(row).toMatchObject({ actor: 'token:agent', action: 'mcp.call', result: 'ok' });
      const details = row.details as Record<string, unknown>;
      expect(Object.keys(details)).toEqual(['tool']);
      expect(typeof details.tool).toBe('string');
      expect(JSON.stringify(row)).not.toContain(SECRET);
    }
    expect(mcpRows.every((row) => Object.keys(row.details ?? {}).join(',') === 'tool')).toBe(true);
  });

  it('maps AppError and unexpected failures to isError results, redacts messages and audits failures', async () => {
    const token = await createToken();
    const client = await connect(token);

    const errorSecret = 'error-message-secret-5d2f';
    registerSecret(errorSecret);
    const missing = await client.callTool({ name: 'get_instance', arguments: { id: errorSecret } });
    expect(missing.isError).toBe(true);
    const missingText = textOf(missing);
    expect(missingText).not.toContain(errorSecret);
    const missingBody = JSON.parse(missingText) as { error: { code: string; message: string } };
    expect(missingBody.error.code).toBe('not-found');
    expect(missingBody.error.message).toContain('••••');

    const runSpy = vi.spyOn(harness.doctor, 'run').mockRejectedValueOnce(new Error('unexpected doctor failure detail'));
    try {
      const internal = await client.callTool({ name: 'run_doctor', arguments: {} });
      expect(internal.isError).toBe(true);
      const internalText = textOf(internal);
      expect(internalText).not.toContain('unexpected doctor failure detail');
      expect(JSON.parse(internalText)).toEqual({ error: { code: 'internal', message: '' } });
    } finally {
      runSpy.mockRestore();
    }

    const calls = (await harness.activityRows()).filter((row) => row.action === 'mcp.call');
    expect(calls).toHaveLength(2);
    expect(calls).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          actor: 'token:agent',
          action: 'mcp.call',
          result: 'failed',
          details: { tool: 'get_instance' },
        }),
        expect.objectContaining({
          actor: 'token:agent',
          action: 'mcp.call',
          result: 'failed',
          details: { tool: 'run_doctor' },
        }),
      ]),
    );
  });

  it('records unknown tool names as unknown and redacts SDK tool errors', async () => {
    const token = await createToken();
    const client = await connect(token);

    const longName = 'x'.repeat(200_000);
    const longResult = await client.callTool({ name: longName, arguments: {} });
    expect(longResult.isError).toBe(true);
    const afterLong = (await harness.activityRows()).filter((row) => row.action === 'mcp.call');
    expect(afterLong).toHaveLength(1);
    expect(afterLong[0]?.details).toEqual({ tool: 'unknown' });
    expect(JSON.stringify(afterLong[0]).length).toBeLessThan(500);
    expect(JSON.stringify(afterLong[0])).not.toContain(longName);

    const secretName = 'registered-secret-tool-name-8c4e';
    registerSecret(secretName);
    const secretResult = await client.callTool({ name: secretName, arguments: {} });
    expect(secretResult.isError).toBe(true);
    const secretText = textOf(secretResult);
    expect(secretText).not.toContain(secretName);
    expect(secretText).toContain('••••');

    const calls = (await harness.activityRows()).filter((row) => row.action === 'mcp.call');
    expect(calls).toHaveLength(2);
    for (const row of calls) {
      expect(row).toMatchObject({
        actor: 'token:agent',
        action: 'mcp.call',
        result: 'failed',
        details: { tool: 'unknown' },
      });
      expect(JSON.stringify(row)).not.toContain(secretName);
      expect(JSON.stringify(row)).not.toContain(longName);
    }
  });

  it('records one mcp.call row when the client aborts mid-call', async () => {
    const token = await createToken();
    const client = await connect(token);
    let release!: (checks: Check[]) => void;
    const gate = new Promise<Check[]>((resolve) => {
      release = resolve;
    });
    let started = false;
    const runSpy = vi.spyOn(harness.doctor, 'run').mockImplementation(() => {
      started = true;
      return gate;
    });
    try {
      const pending = client.callTool({ name: 'run_doctor', arguments: {} }).catch((error: unknown) => error);
      await expect.poll(() => started).toBe(true);
      await client.close();
      release([{ id: 'docker-api', status: 'ok', detail: 'test' }]);
      await pending;
      await expect
        .poll(async () => (await harness.activityRows()).filter((row) => row.action === 'mcp.call').length)
        .toBe(1);
      for (let attempt = 0; attempt < 20; attempt += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
      const calls = (await harness.activityRows()).filter((row) => row.action === 'mcp.call');
      expect(calls).toHaveLength(1);
      expect(calls[0]).toMatchObject({
        actor: 'token:agent',
        action: 'mcp.call',
        result: 'ok',
        details: { tool: 'run_doctor' },
      });
    } finally {
      runSpy.mockRestore();
    }
  });

  it('tail_console answers not-found for an unknown instance', async () => {
    const token = await createToken();
    const client = await connect(token);
    const result = await client.callTool({ name: 'tail_console', arguments: { id: 'nope' } });
    expect(result.isError).toBe(true);
    const body = JSON.parse(textOf(result)) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('not-found');
    expect(body.error.message).toContain('nope');
    const calls = (await harness.activityRows()).filter((row) => row.action === 'mcp.call');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ result: 'failed', details: { tool: 'tail_console' } });
  });
});
