import path from 'node:path';
import { readFile, mkdir, writeFile, rename, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { build } from 'esbuild';
import { zipSync } from 'fflate';
import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
const mod = path.join(root, 'mods/ai_companion');
const sdk = path.join(root, 'src/mods/actorSdk.ts');
const output = path.resolve(process.argv[2] ?? path.join(root, 'mods/dist/ai_companion.swmod'));
const sdkModules = new Map();
const source = ts.createSourceFile(sdk, await readFile(sdk, 'utf8'), ts.ScriptTarget.Latest);
for (const entry of source.statements) {
  if (!ts.isExportDeclaration(entry) || !entry.moduleSpecifier || !entry.exportClause) continue;
  const file = path.resolve(path.dirname(sdk), entry.moduleSpecifier.text);
  const aliases = entry.exportClause.elements.map(field => {
    const name = field.name.text;
    return `const ${name} = sw.actorSdk.${name}; export { ${name} as ${(field.propertyName ?? field.name).text} };`;
  });
  sdkModules.set(file, aliases.join('\n'));
}

const result = await build({
  entryPoints: [path.join(mod, 'scripts/main.ts')],
  bundle: true, write: false, format: 'iife', target: 'es2020', globalName: 'companionModule',
  banner: { js: 'export default function install(sw) {\nif (!sw.actorSdk) throw Error("请更新网页游戏以使用这个队友模组");' },
  footer: { js: 'companionModule.default(sw);\n}' },
  plugins: [{
    name: 'shared-game-objects',
    setup(builder) {
      builder.onResolve({ filter: /^\./ }, args => {
        const file = path.resolve(args.resolveDir, args.path);
        if (sdkModules.has(file)) return { path: file, namespace: 'host' };
        // Game objects, registry tables and singleton state must come from the host.
        // Only the mod implementation and the portable engine can enter the archive.
        if (file.startsWith(mod + path.sep) || file.startsWith(path.join(root, 'packages/agent-engine/')) ||
            file.startsWith(path.join(root, 'src/companion/')) || file === path.join(root, 'src/ui/CompanionInspector')) return;
        throw Error('Game dependency missing from actorSdk: ' + args.path);
      });
      builder.onLoad({ filter: /.*/, namespace: 'host' }, args => ({ contents: sdkModules.get(args.path) }));
    },
  }],
});

const bytes = zipSync({
  'mod.json': await readFile(path.join(mod, 'mod.json')),
  'LICENSE.txt': await readFile(path.join(root, 'LICENSE')),
  'scripts/main.js': result.outputFiles[0].contents,
}, { level: 9, mtime: new Date(2000, 0, 1) });
await mkdir(path.dirname(output), { recursive: true });
const temp = output + '.' + randomUUID() + '.tmp';
try {
  await writeFile(temp, bytes);
  await rename(temp, output);
} finally {
  await rm(temp, { force: true });
}
console.log(`${output} (${bytes.length} bytes)`);
