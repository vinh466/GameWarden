// Panel end-to-end runner: build the panel, prepare the fake-game image and Chromium, start Core with the setup
// token left for the panel, run Playwright, then stop and clean up Core in finally.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { startCore, type CoreProcess } from '../apps/core/test/helpers/core-process.ts';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));

function run(command: string, args: readonly string[], env: NodeJS.ProcessEnv = process.env): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: REPO_ROOT, env, stdio: 'inherit' });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${command} ${args.join(' ')} failed (code ${code ?? 'none'}, signal ${signal ?? 'none'})`));
      }
    });
  });
}

async function main(): Promise<void> {
  await run('pnpm', ['build']);
  await run('pnpm', ['build:fake-game']);
  await run('pnpm', ['--filter', '@gamewarden/panel', 'exec', 'playwright', 'install', 'chromium']);

  let core: CoreProcess | undefined;
  let failure: unknown;
  let taggedNext = false;
  try {
    core = await startCore({ skipSetup: true });
    if (core.setupToken === null) {
      throw new Error('Core did not report a first-run setup token');
    }
    const firstEnv: NodeJS.ProcessEnv = {
      ...process.env,
      E2E_BASE_URL: core.baseUrl,
      E2E_SETUP_TOKEN: core.setupToken,
    };
    await run(
      'pnpm',
      [
        '--filter',
        '@gamewarden/panel',
        'exec',
        'playwright',
        'test',
        '--project=setup',
        '--project=main-path',
        '--project=quality',
        '--project=screenshots',
      ],
      firstEnv,
    );

    // Restart the same Core data folder pinned to a newer local tag so the image-update flow can run for real.
    await core.stop();
    await run('docker', ['tag', 'gamewarden-fake-game:test', 'gamewarden-fake-game:test-next']);
    taggedNext = true;
    const next = await startCore({
      coreId: core.coreId,
      dataDir: core.dataDir,
      imageVersion: 'test-next',
      skipSetup: true,
    });
    core = next;
    const secondEnv: NodeJS.ProcessEnv = {
      ...process.env,
      E2E_BASE_URL: next.baseUrl,
      E2E_SETUP_TOKEN: firstEnv.E2E_SETUP_TOKEN ?? '',
    };
    await run(
      'pnpm',
      ['--filter', '@gamewarden/panel', 'exec', 'playwright', 'test', '--project=image-update'],
      secondEnv,
    );
  } catch (error) {
    failure = error;
  } finally {
    const cleanupErrors: unknown[] = [];
    if (core !== undefined) {
      try {
        await core.stop();
      } catch (error) {
        cleanupErrors.push(error);
      }
      try {
        await core.cleanup();
      } catch (error) {
        cleanupErrors.push(error);
      }
    }
    if (taggedNext) {
      try {
        await run('docker', ['rmi', 'gamewarden-fake-game:test-next']);
      } catch (error) {
        cleanupErrors.push(error);
      }
    }
    if (cleanupErrors.length > 0) {
      for (const error of cleanupErrors) {
        process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
      }
      if (failure === undefined) failure = new Error('Core cleanup failed after the e2e run');
    }
  }
  if (failure !== undefined) {
    process.stderr.write(`${failure instanceof Error ? failure.stack ?? failure.message : String(failure)}\n`);
    process.exitCode = 1;
  }
}

try {
  await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
  process.exitCode = 1;
}
