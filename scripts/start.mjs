import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

if (existsSync('.env.local')) process.loadEnvFile('.env.local');
const port = process.env.PORT ?? '3100';
const host = process.env.HOST ?? '127.0.0.1';
if (!/^\d+$/.test(port) || Number(port) < 1024 || Number(port) > 65535) throw new Error('PORT must be 1024..65535');
if (!host || /\s/.test(host)) throw new Error('Invalid HOST');
const next = fileURLToPath(new URL('../node_modules/next/dist/bin/next', import.meta.url));
const development = process.argv.includes('--dev');
const child = spawn(process.execPath, [next, development ? 'dev' : 'start', '-p', port, '-H', host], {
  stdio: 'inherit', env: { ...process.env, NODE_ENV: development ? 'development' : 'production' },
});
child.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
child.on('exit', (code) => { process.exitCode = code ?? 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal));
