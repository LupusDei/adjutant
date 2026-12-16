#!/usr/bin/env node

import { program } from 'commander';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { readFileSync } from 'fs';
import { startDev } from './lib/dev.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Read version from package.json
const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf8'));

program
  .name('adjutant')
  .description('Terminal UI for project management and multi-agent orchestration')
  .version(pkg.version);

// Default command: start dev servers
program
  .command('dev', { isDefault: true })
  .description('Start development servers')
  .option('--no-tunnel', 'Open no public address for published pages')
  .option('--port <port>', 'Frontend port', '4200')
  .option('--api-port <port>', 'Backend API port', '4201')
  .action(async (options) => {
    try {
      await startDev({
        tunnel: options.tunnel,
        port: parseInt(options.port, 10),
        apiPort: parseInt(options.apiPort, 10),
      });
    } catch (error) {
      console.error('Error:', error.message);
      process.exit(1);
    }
  });

// Init command: bootstrap the Adjutant stack
program
  .command('init')
  .description('Connect this project to Adjutant')
  .action(async () => {
    try {
      const { runInit } = await import('../dist/cli/commands/init.js');
      const exitCode = await runInit();
      process.exit(exitCode);
    } catch (error) {
      if (error.code === 'ERR_MODULE_NOT_FOUND') {
        console.error('CLI not built. Run: npx tsc -p tsconfig.cli.json');
        process.exit(1);
      }
      console.error('Error:', error.message);
      process.exit(1);
    }
  });

// Doctor command: check system health
program
  .command('doctor')
  .description('Check system health and prerequisites')
  .action(async () => {
    try {
      const { runDoctor } = await import('../dist/cli/commands/doctor.js');
      const exitCode = await runDoctor();
      process.exit(exitCode);
    } catch (error) {
      if (error.code === 'ERR_MODULE_NOT_FOUND') {
        console.error('CLI not built. Run: npx tsc -p tsconfig.cli.json');
        process.exit(1);
      }
      console.error('Error:', error.message);
      process.exit(1);
    }
  });

// Upgrade command: repair and upgrade local files
program
  .command('upgrade')
  .description("Bring this project's connection to Adjutant up to date")
  .action(async () => {
    try {
      const { runUpgrade } = await import('../dist/cli/commands/upgrade.js');
      const exitCode = await runUpgrade();
      process.exit(exitCode);
    } catch (error) {
      if (error.code === 'ERR_MODULE_NOT_FOUND') {
        console.error('CLI not built. Run: npx tsc -p tsconfig.cli.json');
        process.exit(1);
      }
      console.error('Error:', error.message);
      process.exit(1);
    }
  });

// Keys command: the access keys that your other devices need
program
  .command('keys')
  .description('Make, list and revoke the access keys that your other devices need')
  .argument('<action>', 'create [name], list, or revoke <id>')
  .argument('[name-or-id]', 'what the new key is for, or the id of the key to revoke')
  .option('--api-port <port>', 'Backend API port', '4201')
  .action(async (action, nameOrId, options) => {
    try {
      const { runKeys } = await import('../dist/cli/commands/keys.js');
      const exitCode = await runKeys(action, nameOrId, { api: `http://127.0.0.1:${options.apiPort}` });
      process.exit(exitCode);
    } catch (error) {
      if (error.code === 'ERR_MODULE_NOT_FOUND') {
        console.error('CLI not built. Run: npx tsc -p tsconfig.cli.json');
        process.exit(1);
      }
      console.error('Error:', error.message);
      process.exit(1);
    }
  });

// Unhook command: remove the Adjutant plugin from Claude Code
program
  .command('unhook')
  .description('Remove the Adjutant plugin from Claude Code')
  .action(async () => {
    try {
      const { runUnhook } = await import('../dist/cli/commands/unhook.js');
      const exitCode = await runUnhook();
      process.exit(exitCode);
    } catch (error) {
      if (error.code === 'ERR_MODULE_NOT_FOUND') {
        console.error('CLI not built. Run: npx tsc -p tsconfig.cli.json');
        process.exit(1);
      }
      console.error('Error:', error.message);
      process.exit(1);
    }
  });

program.parse();
