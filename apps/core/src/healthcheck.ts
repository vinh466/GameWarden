import { loadConfig } from './config.ts';

function healthUrl(bind: string, port: number): string {
  const host = bind === '0.0.0.0' || bind === '::' ? '127.0.0.1' : bind.includes(':') ? `[${bind}]` : bind;
  return `http://${host}:${port}/api/v1/health`;
}

try {
  const config = loadConfig(process.env);
  const response = await fetch(healthUrl(config.bind, config.port), {
    signal: AbortSignal.timeout(4000),
  });
  await response.body?.cancel();
  process.exit(response.status === 200 ? 0 : 1);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
