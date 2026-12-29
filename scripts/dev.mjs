// `npm run dev`: the game server (restarts when its files change) and the Vite dev server that proxies to it.
// Arguments go to Vite: npm run dev -- --port 5173
import { spawn } from 'node:child_process';
import { join } from 'node:path';

const bin = name => join('node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name);
const run = (name, args) => spawn(bin(name), args, { stdio: 'inherit', shell: process.platform === 'win32' });

const children = [run('vite-node', ['--watch', '-c', 'vite.server.config.ts', 'server/main.ts']), run('vite', process.argv.slice(2))];
let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill();
  process.exitCode = code;
}
for (const c of children) c.on('exit', code => stop(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => stop());
