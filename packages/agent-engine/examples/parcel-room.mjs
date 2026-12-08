// A minimal second game. The action descriptions do not reveal their effects to the offline engine.
import {connectGame} from '../adapter.mjs';
import {bindInterface} from '../interface.mjs';
import {readFile} from 'node:fs/promises';

const manifest = JSON.parse(await readFile(new URL('./parcel-room.json', import.meta.url), 'utf8'));
function parcelRoom() {
  let wrapped = false, sent = false;
  return bindInterface({
    isWrapped: () => wrapped, isSent: () => sent, canWrap: () => !wrapped,
    inspect() { return true; },
    wrap() { wrapped = true; return true; },
    stamp() { if (!wrapped) return false; sent = true; return true; },
  }, manifest);
}
const values = new Map();
const storage = {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value)};
for (const description of ['First game', 'New game with saved experience']) {
  const agent = await connectGame(parcelRoom(), {storage});
  const result = await agent.run('Send the parcel', {key:'sent', op:'eq', value:true});
  console.log(description, result.status, result.steps.map(s => s.action + ' (' + s.source + ')').join(' → '));
}
