import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {existsSync, mkdtempSync, rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {createAgentServer} from '../../../packages/agent-engine/server.mjs';

// Optional integration fixture. Use the real service and deterministic model replies, with no provider key.
if (!process.env.TML_DIR || !existsSync(join(process.env.TML_DIR, 'tModLoader.dll'))) {
  console.warn('Set TML_DIR to a tModLoader installation to run the native conversation scenarios.');
  process.exit(0);
}
const directory = mkdtempSync(join(tmpdir(), 'trail-roster-model-'));
const games = new Map();
const server = createAgentServer({directory, interpret: async ({game, facts, message}) => {
  games.set(facts.companionName, game);
  if (message === 'silver-slow') await new Promise(resolve => setTimeout(resolve, 350));
  const reply = [facts.companionName, message, facts.previousInput0 || ''].join('|');
  const intent = message === 'silver-slow' ? 'explore' : message === 'jade-quick' ? 'wait' : null;
  return {reply, intent, instruction: message, args: {}};
}});
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const child = spawn(process.execPath, [fileURLToPath(new URL('./run-crafting.mjs', import.meta.url))],
    {stdio: 'inherit', env: {...process.env, TRAIL_ROSTER_MODEL: '1',TRAIL_AGENT_PORT:String(server.address().port)}});
  const [code] = await once(child, 'exit');
  if (code !== 0) throw Error('Native conversation scenario exited ' + code);
  if (games.size !== 2 || new Set(games.values()).size !== 2) throw Error('Expected two independent learning namespaces');
} finally {
  server.close();
  rmSync(directory, {recursive: true, force: true});
}
