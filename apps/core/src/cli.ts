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

export function runCli(argv: string[], io: CliIo): number {
  const [command] = argv;
  if (command === 'version') {
    const config = loadConfig(process.env);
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

if (import.meta.main) {
  try {
    process.exitCode = runCli(process.argv.slice(2), {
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
