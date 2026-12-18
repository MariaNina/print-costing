// Builds release/print-costing-vX.Y.Z-local.zip (+ .sha256) from dist/ (DEVOPS_PLAN §6).
// No extra dependency: `zip` on Linux/macOS, built-in `tar.exe -a` on Windows 10/11.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const name = `print-costing-v${version}-local`;
const dist = join(root, 'dist');
const outDir = join(root, 'release');
const stage = join(outDir, name);
const zipPath = join(outDir, `${name}.zip`);

if (!existsSync(join(dist, 'index.html'))) {
  console.error('make-local-zip: dist/index.html not found. Run `npm run build` first.');
  process.exit(1);
}

rmSync(outDir, { recursive: true, force: true });
mkdirSync(stage, { recursive: true });
cpSync(dist, join(stage, 'print-costing'), { recursive: true });
cpSync(join(root, 'local', 'run.bat'), join(stage, 'run.bat'));
cpSync(join(root, 'local', 'serve.cjs'), join(stage, 'serve.cjs'));
writeFileSync(join(stage, 'README.txt'), [
  `print-costing v${version} (local copy)`,
  '1. Double-click run.bat. Your browser opens http://localhost:8765/print-costing/',
  '2. Keep the black window open while you use the app. Close it to stop.',
  '',
].join('\r\n'));

if (process.platform === 'win32') {
  execFileSync('tar.exe', ['-a', '-cf', zipPath, name], { cwd: outDir, stdio: 'inherit' });
} else {
  execFileSync('zip', ['-qr', zipPath, name], { cwd: outDir, stdio: 'inherit' });
}

const sha = createHash('sha256').update(readFileSync(zipPath)).digest('hex');
writeFileSync(`${zipPath}.sha256`, `${sha}  ${name}.zip\n`);
rmSync(stage, { recursive: true, force: true });
console.log(`make-local-zip: release/${name}.zip\nsha256 ${sha}`);
