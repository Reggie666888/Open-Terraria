import { readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

const privateName=/^(?:\.env(?:\..*)?|openai\.key)$|\.profile\.json$/i;

// Vite copies all of public/, including files ignored by Git.
export function checkPublicCredentials(directory,seen=new Set()) {
  const real=realpathSync(directory);
  if(seen.has(real))return;
  seen.add(real);
  for (const entry of readdirSync(directory, {withFileTypes:true})) {
    const path=join(directory,entry.name);
    const target=entry.isSymbolicLink()?realpathSync(path):path;
    if (privateName.test(entry.name) || privateName.test(basename(target)))
      throw Error('公开资源目录包含本地密钥配置，请移出后打包：'+path);
    if (entry.isDirectory() || (entry.isSymbolicLink() && statSync(target).isDirectory())) checkPublicCredentials(target,seen);
  }
}
