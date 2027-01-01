<div align="center">

<img src="https://swagger-to-typescript-client.vercel.app/banner.jpg" width="640" alt="An OpenAPI operation, and the typed call that is generated from it">

# swagger-to-typescript-client

A typed TypeScript client from Swagger 2.0 and OpenAPI 3.0, 3.1 and 3.2, in one file without dependencies.

[![CI](https://github.com/meabed/swagger-to-typescript-client/actions/workflows/release.yml/badge.svg)](https://github.com/meabed/swagger-to-typescript-client/actions/workflows/release.yml)
[![npm](https://img.shields.io/npm/v/swagger-to-typescript-client.svg)](https://www.npmjs.com/package/swagger-to-typescript-client)
[![Downloads](https://img.shields.io/npm/dm/swagger-to-typescript-client.svg)](https://www.npmjs.com/package/swagger-to-typescript-client)

[Documentation](https://swagger-to-typescript-client.vercel.app) · [Playground](https://swagger-to-typescript-client.vercel.app/playground) · [OpenAPI support](https://swagger-to-typescript-client.vercel.app/openapi-support)

</div>

## Quick start

```sh
npm install -D swagger-to-typescript-client
npx gen-sdk --swagger https://petstore3.swagger.io/api/v3/openapi.json --output ./src/api
```

`--swagger` is a file or a URL, in JSON or YAML. The result is `src/api/index.ts`, which uses the built-in `fetch`.

```ts
import { createClient } from './api';

const client = createClient({ security: { api_key: 'my-key' } });

const { data: pets } = await client.findPetsByStatus({ status: 'available' });
const { data: pet } = await client.getPetById({ petId: 1 });
await client.addPet(null, { name: 'Miso', photoUrls: [] });
```

Every operation takes the parameters, then the body, then options for `fetch`.

## What you get

- **Everything typed**: parameters, bodies, responses, headers, errors, webhooks and callbacks
- **Errors by status**: `isOperationError` tells which body an error has
- **Two views of a schema**: `Pet` is what you read, `PetInput` is what you send, from `readOnly` and `writeOnly`
- **Unions that narrow**, from `oneOf` with a `discriminator`
- **Credentials by name**: API keys, bearer, basic and OAuth tokens, also from a function for each request
- **Files**: uploads take a `File` or `Blob`, downloads return a `Blob`, in Node.js and browsers
- **Streams**: server-sent events and JSON Lines as `for await` loops over typed items
- **Every parameter style** of the specification, and servers with variables
- **No dependencies**: about 3 KB in a browser. Pass [your own `fetch` or ky](https://swagger-to-typescript-client.vercel.app/guide/other-clients), or keep axios with `--client axios`
- **TanStack Query and SWR**: `toQuery` gives them a key and a function, without generated hooks

Clients for GitHub, Stripe, Kubernetes, OpenAI, Twilio, Box and DigitalOcean pass a strict type check.

## Examples

Catch an error with its type:

```ts
import { isOperationError } from './api';

try {
  await client.createPet(null, pet);
} catch (error) {
  if (!isOperationError('createPet', error)) throw error;
  if (error.response.status === 422) console.log(error.response.data.fields);
}
```

Upload and download files:

```ts
await client.uploadPhoto({ petId: 1 }, { photo: file, caption: 'Asleep' });
const { data: blob } = await client.downloadPhoto({ petId: 1 });
```

Read a stream:

```ts
const { data: events } = await client.watchEvents();
for await (const event of events) console.log(event.type);
```

Get a fresh token for each request:

```ts
const client = createClient({ security: { token: async () => getAccessToken() } });
```

Use it with TanStack Query, and the same way with SWR:

```tsx
const { data: pet } = useQuery(toQuery(client, 'getPet', { petId }));
```

More in the [docs](https://swagger-to-typescript-client.vercel.app/examples).

## Publish the client as a package

```sh
npx gen-sdk --swagger ./openapi.yaml --output ./sdk --pkg @company/pet-sdk
```

This makes a complete npm package with compiled JavaScript and type declarations.

## Options

| Option                | Meaning                                                         |
| --------------------- | --------------------------------------------------------------- |
| `-s`, `--swagger`     | Path or URL of the document, in JSON or YAML                    |
| `-o`, `--output`      | Folder for the generated files                                  |
| `-c`, `--client`      | `fetch`, the default, or `axios`                                |
| `-p`, `--pkg`         | Make an npm package with this name                              |
| `-e`, `--pkgVersion`  | Version of the package. Defaults to the version in the document |
| `--no-build`          | Write the package without installing and compiling it           |
| `-w`, `--watch`       | Keep running, and generate again when the document changes      |
| `-i`, `--interactive` | Ask for the options                                             |

There is also a [JavaScript API](https://swagger-to-typescript-client.vercel.app/generate/library).

## Coming from version 2?

Version 3 is a new generator. Calls keep their shape, and [this page](https://swagger-to-typescript-client.vercel.app/migrate) lists what to change.

## Coding agents

```sh
npx skills add meabed/swagger-to-typescript-client
```

Or read [llms.txt](https://swagger-to-typescript-client.vercel.app/llms.txt).

## Contributing

See [DEVELOPMENT.md](./DEVELOPMENT.md). For a bug, a [playground](https://swagger-to-typescript-client.vercel.app/playground) link that shows it is the best report.

## License

[MIT](./LICENSE.md)
