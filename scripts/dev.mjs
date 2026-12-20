// Starts the Vite dev server and opens Veyra in Electron pointing at it.
import { spawn, execSync } from 'node:child_process';
import { createServer } from 'vite';
import electronPath from 'electron';

execSync('npm run build:electron', { stdio: 'inherit' });
const server = await createServer();
await server.listen();
const url = server.resolvedUrls.local[0];
console.log(`Vite running at ${url}`);

const child = spawn(electronPath, ['.'], { stdio: 'inherit', env: { ...process.env, VITE_DEV_SERVER_URL: url } });
child.on('close', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
