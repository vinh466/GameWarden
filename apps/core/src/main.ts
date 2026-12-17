import { loadConfig } from './config.ts';
import { buildServer } from './api/server.ts';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const app = buildServer({ config });
  let closing = false;

  async function shutdown(): Promise<void> {
    if (closing) {
      return;
    }
    closing = true;
    await app.close();
    process.exit(0);
  }

  process.once('SIGTERM', () => {
    void shutdown();
  });
  process.once('SIGINT', () => {
    void shutdown();
  });

  await app.listen({ host: config.bind, port: config.port });
  app.log.info(
    `GameWarden Core ${config.version} (${config.coreId}) listening on http://${config.bind}:${config.port}`,
  );
}

try {
  await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
