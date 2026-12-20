// Electron's main/preload are compiled to CommonJS; mark the folder so Node
// doesn't treat them as ES modules (the root package.json is "type": "module").
import { writeFileSync, mkdirSync } from 'node:fs';
mkdirSync('dist-electron', { recursive: true });
writeFileSync('dist-electron/package.json', JSON.stringify({ type: 'commonjs' }) + '\n');
