import { spawn, spawnSync } from 'child_process';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = join(__dirname, '..', '..');

const COLORS = {
  reset: '\x1b[0m',
  yellow: '\x1b[33m',
  green: '\x1b[32m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
};

/**
 * Start the development servers
 */
export async function startDev(options) {
  const { tunnel, port, apiPort } = options;

  const ports = { PORT: String(apiPort), VITE_PORT: String(port), VITE_API_PORT: String(apiPort) };

  // A second copy would work on the same database, so don't start one. The script says what is
  // already running.
  const check = spawnSync(join(PROJECT_ROOT, 'scripts', 'preflight-fleet.sh'), {
    stdio: 'inherit',
    env: { ...process.env, ADJUTANT_FRONTEND_PORT: ports.VITE_PORT, ADJUTANT_BACKEND_PORT: ports.PORT },
  });
  if (check.status === 1) process.exit(1);

  // Project root is always CWD
  const projectRoot = process.cwd();
  process.env.ADJUTANT_PROJECT_ROOT = projectRoot;
  console.log(`${COLORS.green}Project root: ${projectRoot}${COLORS.reset}`);

  // Pages you publish can have a public address, if ngrok is there to provide one.
  const hasTunnel = tunnel && spawnSync('ngrok', ['version'], { stdio: 'ignore' }).error === undefined;

  // Build concurrently command
  const commands = [
    { name: 'backend', command: 'npm', args: ['run', 'dev'], cwd: join(PROJECT_ROOT, 'backend') },
    { name: 'frontend', command: 'npm', args: ['run', 'dev'], cwd: join(PROJECT_ROOT, 'frontend') },
  ];

  if (hasTunnel) {
    commands.push({ name: 'ngrok', command: './scripts/tunnel.sh', args: [], cwd: PROJECT_ROOT });
  }

  console.log(`${COLORS.green}Starting Adjutant${COLORS.reset}\n`);

  // Start all processes
  const processes = commands.map(({ name, command, args, cwd }) => {
    const color = name === 'backend' ? COLORS.blue : name === 'frontend' ? COLORS.green : COLORS.magenta;

    const proc = spawn(command, args, {
      cwd,
      stdio: ['inherit', 'pipe', 'pipe'],
      shell: true,
      env: { ...process.env, ...ports, FORCE_COLOR: '1' },
    });

    proc.stdout?.on('data', (data) => {
      const lines = data.toString().split('\n');
      lines.forEach((line) => {
        if (line.trim()) {
          console.log(`${color}[${name}]${COLORS.reset} ${line}`);
        }
      });
    });

    proc.stderr?.on('data', (data) => {
      const lines = data.toString().split('\n');
      lines.forEach((line) => {
        if (line.trim()) {
          console.error(`${color}[${name}]${COLORS.reset} ${line}`);
        }
      });
    });

    proc.on('error', (error) => {
      console.error(`${color}[${name}]${COLORS.reset} Error: ${error.message}`);
    });

    return { name, proc };
  });

  // Handle graceful shutdown
  const cleanup = () => {
    console.log('\nShutting down...');
    processes.forEach(({ name, proc }) => {
      if (!proc.killed) {
        proc.kill('SIGTERM');
      }
    });
    process.exit(0);
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);

  // Track process exits — only shut down if a core process (backend/frontend) dies
  const coreProcesses = new Set(['backend', 'frontend']);

  await new Promise((resolve) => {
    for (const { name, proc } of processes) {
      proc.on('exit', (code) => {
        if (coreProcesses.has(name)) {
          console.log(`[${name}] exited with code ${code}`);
          resolve({ name, code });
        } else {
          // Non-core process (ngrok) — log but don't kill everything
          if (code !== 0) {
            console.log(`${COLORS.yellow}[${name}] exited with code ${code} (non-fatal)${COLORS.reset}`);
          }
        }
      });
    }
  });

  // Kill remaining processes
  cleanup();
}
