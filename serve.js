#!/usr/bin/env node

/**
 * Starts the API server and Vite dev server together.
 * Used by `npm run web` from the project root.
 */

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const apiServer = spawn('node', ['server.js'], {
  cwd: __dirname,
  stdio: 'inherit',
  env: { ...process.env },
});

const viteServer = spawn('npx', ['vite', '--host'], {
  cwd: __dirname,
  stdio: 'inherit',
  env: { ...process.env },
});

function cleanup() {
  apiServer.kill();
  viteServer.kill();
  process.exit();
}

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);

apiServer.on('exit', (code) => {
  if (code !== 0) console.error(`API server exited with code ${code}`);
  viteServer.kill();
  process.exit(code ?? 1);
});

viteServer.on('exit', (code) => {
  if (code !== 0) console.error(`Vite dev server exited with code ${code}`);
  apiServer.kill();
  process.exit(code ?? 1);
});
