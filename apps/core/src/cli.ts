import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { loadConfig } from './config.ts';

const USAGE = `Usage: gw <command>

Commands:
  version  Print version, revision and core id
  help     Show this help
`;

interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
}

function runCli(argv: string[], env: NodeJS.ProcessEnv, io: CliIo): number {
  const [command] = argv;
  if (command === 'version') {
    const config = loadConfig(env);
    io.stdout(`${config.version} ${config.revision} ${config.coreId}\n`);
    return 0;
  }
  if (command === 'help') {
    io.stdout(USAGE);
    return 0;
  }
  io.stderr(`${command === undefined ? '' : `Unknown command: ${command}\n`}\n${USAGE}`);
  return 2;
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(resolve(entry)).href) {
  try {
    process.exitCode = runCli(process.argv.slice(2), process.env, {
      stdout: (text) => {
        process.stdout.write(text);
      },
      stderr: (text) => {
        process.stderr.write(text);
      },
    });
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
