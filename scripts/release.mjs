// Depois do build: copia dist/ para release/wa-gerencia-v<versão>/ (pronta para "Carregar sem compactação"
// no Chrome) e gera release/wa-gerencia-v<versão>.zip (para enviar à Chrome Web Store ou a um cliente).
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const { version } = JSON.parse(readFileSync(join(root, 'public/manifest.json'), 'utf8'));
const env = existsSync(join(root, '.env')) ? readFileSync(join(root, '.env'), 'utf8') : '';
const apiUrl = (env.match(/^VITE_API_URL=(.*)$/m)?.[1] ?? '').trim();

if (!existsSync(join(dist, 'manifest.json'))) {
  console.error('dist/ não tem manifest.json: rode o build antes (npm run build).');
  process.exit(1);
}

const name = `wa-gerencia-v${version}`;
const releaseDir = join(root, 'release');
const outDir = join(releaseDir, name);
const zipFile = join(releaseDir, `${name}.zip`);

mkdirSync(releaseDir, { recursive: true });
rmSync(outDir, { recursive: true, force: true });
rmSync(zipFile, { force: true });
cpSync(dist, outDir, { recursive: true });

let zipped = false;
try {
  execFileSync('zip', ['-qr', zipFile, '.'], { cwd: outDir, stdio: 'inherit' });
  zipped = true;
} catch {
  console.warn('Aviso: comando "zip" indisponível; só a pasta foi gerada.');
}

writeFileSync(join(releaseDir, `${name}.txt`), [
  `WA-Gerencia ${version}`,
  `Gerado em: ${new Date().toISOString()}`,
  `API: ${apiUrl || '(não definida)'}`,
  '',
  'Instalar para teste: chrome://extensions > Modo do desenvolvedor > Carregar sem compactação > escolha a pasta ' + name,
  '',
].join('\n'));

console.log(`\nPronto: release/${name}/${zipped ? `  e  release/${name}.zip` : ''}`);
console.log(`API usada neste build: ${apiUrl}`);
if (/trycloudflare\.com/.test(apiUrl)) {
  console.log('Atenção: URL de túnel temporário. Se o túnel reiniciar, a URL muda e é preciso gerar o build de novo.');
}
