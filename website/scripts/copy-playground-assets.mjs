// Puts what the playground's editor loads into public/playground: Monaco, and the type declarations of axios.
import { cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const target = join(root, 'public/playground');
const modules = ['node_modules', '../node_modules'].map((path) => join(root, path));
const folderOf = (name) => {
  const parent = modules.find((folder) => {
    try {
      return readdirSync(join(folder, name)).length > 0;
    } catch {
      return false;
    }
  });
  if (!parent) throw new Error(`${name} is not installed. Run "bun install".`);
  return join(parent, name);
};

rmSync(target, { recursive: true, force: true });
cpSync(join(folderOf('monaco-editor'), 'min/vs'), join(target, 'vs'), {
  recursive: true,
  dereference: true,
  // Translations of the editor's own menus; the site is in English.
  filter: (path) => !path.replaceAll('\\', '/').endsWith('/nls/lang'),
});
const axios = readFileSync(join(folderOf('axios'), 'index.d.ts'), 'utf8');
writeFileSync(join(target, 'types.json'), JSON.stringify({ 'node_modules/axios/index.d.ts': axios }));

const examples = ['pets', 'assistant', 'orders'].map((name) => {
  const text = readFileSync(join(root, `lib/${name}.yaml`), 'utf8');
  return { title: /^ {2}title: (.+)$/m.exec(text)[1], text };
});
writeFileSync(join(root, 'generated/examples.json'), JSON.stringify(examples));
