#!/usr/bin/env node
import { relative } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { setTimeout } from 'node:timers/promises';

import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';

import { generate, type GenerateOptions, load } from './index.ts';

const argv = yargs(hideBin(process.argv))
  .scriptName('gen-sdk')
  .usage('$0 --swagger <path or URL> --output <folder> [--pkg <name>]')
  .option('swagger', {
    alias: 's',
    type: 'string',
    description: 'Path or URL of the OpenAPI or Swagger document, in JSON or YAML',
  })
  .option('output', { alias: 'o', type: 'string', description: 'Folder for the generated files' })
  .option('client', {
    alias: 'c',
    choices: ['fetch', 'axios'] as const,
    default: 'fetch' as const,
    description: 'What sends the requests. fetch needs no dependency',
  })
  .option('pkg', {
    alias: 'p',
    type: 'string',
    description: 'Make an npm package with this name, e.g. @company/pet-sdk. Without it, only index.ts is written',
  })
  .option('pkgVersion', {
    alias: 'e',
    type: 'string',
    description: 'Version of the package. Defaults to the version in the document',
  })
  .option('build', { type: 'boolean', default: true, description: 'Install and compile the package' })
  .option('watch', {
    alias: 'w',
    type: 'boolean',
    default: false,
    description: 'Keep running, and generate again when the document changes',
  })
  .option('interactive', { alias: 'i', type: 'boolean', default: false, description: 'Ask for the options' })
  .example('$0 -s ./openapi.yaml -o ./src/api', 'write a client into your project')
  .example('$0 -s https://petstore3.swagger.io/api/v3/openapi.json -o ./sdk -p @company/pet-sdk', 'make an npm package')
  .strict()
  .alias('help', 'h')
  .parseSync();

/** Asks for what the command line did not say. */
async function ask(given: Partial<GenerateOptions>): Promise<GenerateOptions> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  const question = async (value: string | undefined, text: string) =>
    value ?? (await terminal.question(`${text}: `)).trim();
  try {
    const swagger = await question(given.swagger, 'Path or URL of the OpenAPI document');
    const output = await question(given.output, 'Output folder');
    const pkg =
      (await question(given.pkg, 'Package name, e.g. @company/pet-sdk (empty for only index.ts)')) || undefined;
    const pkgVersion =
      pkg && (await question(given.pkgVersion, 'Package version (empty for the version in the document)'));
    return { ...given, swagger, output, pkg, pkgVersion };
  } finally {
    terminal.close();
  }
}

async function run(options: GenerateOptions) {
  const { file, folder, operationCount, schemaCount } = await generate(options);
  const target = relative(process.cwd(), options.pkg ? folder : file) || '.';
  console.info(`✔ Generated ${operationCount} operations and ${schemaCount} schemas in ${target}`);
}

function report(error: unknown) {
  console.error(`✖ ${error instanceof Error ? error.message : String(error)}`);
}

/** Reads the document again and again, so that URLs and the files that it references are followed too. */
async function watch(options: GenerateOptions): Promise<never> {
  const interval = /^https?:/i.test(options.swagger) ? 3000 : 500;
  let last = '';
  console.info(`  Watching ${options.swagger}. Stop with Ctrl+C.`);
  while (true) {
    // A document with a mistake, or a server that restarts, is reported once and read again.
    const next = await load(options.swagger).then(JSON.stringify, String);
    if (next !== last) await run(options).catch(report);
    last = next;
    await setTimeout(interval);
  }
}

try {
  const { interactive, watch: isWatching, swagger = '', output = '', client, pkg, pkgVersion, build } = argv;
  const options = interactive
    ? await ask({ swagger: argv.swagger, output: argv.output, client, pkg, pkgVersion, build })
    : { swagger, output, client, pkg, pkgVersion, build };
  if (isWatching && options.swagger && options.output) await watch(options);
  await run(options);
  if (!options.pkg && client === 'axios') console.info('  The client needs axios: npm install axios');
  if (options.pkg && !build) console.info('  Not built. Run "npm install && npm run build" in the folder.');
} catch (error) {
  report(error);
  console.error('  Run "gen-sdk --help" for the options.');
  process.exitCode = 1;
}
