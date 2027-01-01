// Puts what the playground's editor loads into public/playground, and the examples into one file.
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

const examples = ['pets', 'assistant', 'orders'].map((name) => {
  const text = readFileSync(join(root, `lib/${name}.yaml`), 'utf8');
  return { title: /^ {2}title: (.+)$/m.exec(text)[1], text };
});
writeFileSync(join(root, 'generated/examples.json'), JSON.stringify(examples));
