// Build through tModLoader itself so the result carries the target loader's real version.
import { spawnSync } from 'node:child_process';
import { cpSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const installation = process.env.TML_DIR;
if (!installation || !existsSync(join(installation, 'tModLoader.dll'))) {
  console.warn('Optional native build skipped. Set TML_DIR to the directory containing tModLoader.dll, then run this script again.');
  process.exit(0);
}
const tml = resolve(installation);
const dotnet = process.env.DOTNET_EXE || 'dotnet';
const savedir = mkdtempSync(join(tmpdir(), 'trail-companion-tml-'));
const output = join(root, 'dist', 'TrailCompanion.tmod');
const env = { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT:'1' };
if (process.platform === 'darwin' && !env.DYLD_LIBRARY_PATH) {
  env.DYLD_LIBRARY_PATH = join(tml, 'Libraries', 'Native', 'OSX');
}
function run(args) {
  const result = spawnSync(dotnet, ['tModLoader.dll', '-server', ...args, '-tmlsavedirectory', savedir], {
    cwd: tml, stdio: 'inherit', env
  });
  if (result.error?.code === 'ENOENT') {
    console.warn('Optional native build skipped. Install .NET 8 or set DOTNET_EXE to the dotnet executable bundled with your tModLoader installation.');
    return false;
  }
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('tModLoader exited with ' + (result.signal || result.status));
  return true;
}
try {
  // The loader updates localization during compilation. Stage the source to keep it read-only.
  const source = join(savedir, 'ModSources', 'TrailCompanion');
  cpSync(join(root, 'TrailCompanion'), source, {recursive: true});
  if (run(['-build', source]) && run(['-testservermodloading', 'TrailCompanion'])) {
    mkdirSync(dirname(output), {recursive: true});
    const staged = output + '.' + process.pid + '.tmp';
    try {
      copyFileSync(join(savedir, 'Mods', 'TrailCompanion.tmod'), staged);
      renameSync(staged, output);
    } finally { rmSync(staged, {force:true}); }
    console.log(output);
  }
} finally { rmSync(savedir, {recursive:true, force:true}); }
