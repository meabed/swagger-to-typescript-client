// Generates a client from large public documents and type-checks each one. Needs the network: `bun run test:real-world`.
import { execFile } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { type ClientKind, generate } from '../src/index.ts';

const GITHUB = 'https://raw.githubusercontent.com';
const DOCUMENTS = {
  'petstore-3.0': 'https://petstore3.swagger.io/api/v3/openapi.json',
  'train-travel': `${GITHUB}/bump-sh-examples/train-travel-api/main/openapi.yaml`,
  'scalar-galaxy': `${GITHUB}/scalar/scalar/main/packages/galaxy/src/documents/3.1.yaml`,
  github: `${GITHUB}/github/rest-api-description/main/descriptions-next/api.github.com/api.github.com.json`,
  stripe: `${GITHUB}/stripe/openapi/master/openapi/spec3.json`,
  openai: `${GITHUB}/openai/openai-openapi/manual_spec/openapi.yaml`,
  twilio: `${GITHUB}/twilio/twilio-oai/main/spec/json/twilio_api_v2010.json`,
  box: `${GITHUB}/box/box-openapi/main/openapi.json`,
  kubernetes: `${GITHUB}/kubernetes/kubernetes/master/api/openapi-spec/swagger.json`,
  digitalocean: 'https://api-engineering.nyc3.cdn.digitaloceanspaces.com/spec-ci/DigitalOcean-public.v2.yaml',
};
const run = promisify(execFile);
const tsc = join(import.meta.dirname, '../node_modules/typescript/bin/tsc');

const check = (client: ClientKind) =>
  Promise.all(
    Object.entries(DOCUMENTS).map(async ([name, swagger]) => {
      const output = join(import.meta.dirname, 'output/real-world', client, name);
      mkdirSync(output, { recursive: true });
      try {
        const { operationCount, schemaCount, file } = await generate({ swagger, output, client });
        const config = `${output}.tsconfig.json`;
        writeFileSync(config, JSON.stringify({ extends: '../../../tsconfig.usage.json', files: [file] }));
        await run('node', [tsc, '-p', config], { maxBuffer: 1e8 });
        console.log(`✔ ${client} ${name}: ${operationCount} operations, ${schemaCount} schemas`);
        return true;
      } catch (error) {
        const { stdout, message } = error as Error & { stdout?: string };
        console.error(`✖ ${client} ${name}: ${(stdout || message).slice(0, 600)}`);
        return false;
      }
    }),
  );

// One after the other: each starts a type checker per document.
const results = [...(await check('fetch')), ...(await check('axios'))];
process.exitCode = results.every(Boolean) ? 0 : 1;
