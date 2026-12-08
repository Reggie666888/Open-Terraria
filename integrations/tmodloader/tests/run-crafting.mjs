import {spawnSync} from 'node:child_process';
import {cpSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';

const tml = process.env.TML_DIR && resolve(process.env.TML_DIR);
if (!tml || !existsSync(join(tml, 'tModLoader.dll'))) {
  console.warn('Set TML_DIR to a tModLoader installation to run the native crafting scenarios.');
  process.exit(0);
}
const tmp = mkdtempSync(join(tmpdir(), 'companion-craft-'));
try {
  const result = join(tmp, 'result.txt');
  const run = args => {
    const child = spawnSync(process.env.DOTNET_EXE || 'dotnet',
      ['tModLoader.dll', '-server', ...args, '-tmlsavedirectory', tmp], {
        cwd: tml, stdio: 'inherit', timeout: 180000,
        env: {...process.env, TRAIL_CRAFT_TEST_RESULT: result, DOTNET_CLI_TELEMETRY_OPTOUT:'1',
          ...(process.platform === 'darwin' && { DYLD_LIBRARY_PATH:
            [join(tml,'Libraries/Native/OSX'),process.env.DYLD_LIBRARY_PATH].filter(Boolean).join(':') })},
      });
    if (child.error?.code === 'ENOENT') {
      console.warn('Install .NET 8 or set DOTNET_EXE to run the native scenarios.');
      return false;
    }
    if (child.error || child.status !== 0) throw child.error || Error('Native test process exited ' + child.status);
    return true;
  };
  // tModLoader may update localization while building. Stage inputs so tests leave source untouched.
  const product = join(tmp, 'ModSources', 'TrailCompanion');
  const fixture = join(tmp, 'ModSources', 'CompanionCraftTest');
  const compiled = process.env.TRAIL_TEST_TMOD;
  if (compiled) {
    mkdirSync(join(tmp,'Mods'),{recursive:true});
    copyFileSync(compiled,join(tmp,'Mods','TrailCompanion.tmod'));
  } else cpSync(fileURLToPath(new URL('../TrailCompanion', import.meta.url)), product, {recursive: true});
  cpSync(fileURLToPath(new URL('./CompanionCraftTest', import.meta.url)), fixture, {recursive: true});
  if ((compiled || run(['-build', product])) && run(['-build', fixture]) &&
      run(['-testservermodloading', 'CompanionCraftTest'])) {
    const verdict = readFileSync(result, 'utf8');
    if (!verdict.startsWith('PASS:')) throw Error(verdict);
    console.log(verdict);
    const torches = readFileSync(result + '.torches', 'utf8');
    if (!torches.startsWith('PASS:')) throw Error(torches);
    console.log(torches);
    const supplies = readFileSync(result + '.supplies', 'utf8');
    if (!supplies.startsWith('PASS:')) throw Error(supplies);
    console.log(supplies);
    const roster = readFileSync(result + '.roster', 'utf8');
    if (!roster.startsWith('PASS:')) throw Error(roster);
    console.log(roster);
    const panel = readFileSync(result + '.panel', 'utf8');
    if (!panel.startsWith('PASS:')) throw Error(panel);
    console.log(panel);
    if (['1','unavailable'].includes(process.env.TRAIL_TEACHING_TEST)) {
      const teaching = readFileSync(result+'.teaching','utf8');
      if (!teaching.startsWith('PASS:')) throw Error(teaching);
      console.log(teaching);
    }
  }
} finally { rmSync(tmp, {recursive:true, force:true}); }
