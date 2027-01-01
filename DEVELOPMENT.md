# Development

## Set up

Use [Bun](https://bun.sh) 1.5 and Node.js 22.19 or newer.

```sh
bun ci
bun run check
```

| Command                      | What it does                                                            |
| ---------------------------- | ----------------------------------------------------------------------- |
| `bun run check`              | Format check, lint, type check, all tests                               |
| `bun run test`               | Build, then all tests                                                   |
| `bun run test:real-world`    | Generate and type-check clients of large public APIs. Needs the network |
| `bun run format`             | Format all files                                                        |
| `bun run --cwd website dev`  | The docs and the playground, on localhost                               |
| `bun run --cwd website test` | Type-check the code in the docs, and test the playground                |

Try a change: `bun src/cli.ts -s ./tests/fixtures/everything.yaml -o ./tests/output/try`.

## How a client is made

1. `src/load.ts` reads the document and bundles references to other files.
2. `src/document.ts` checks it and upgrades every version to the shape of OpenAPI 3.1, so the rest knows one shape. It also resolves references and lists the operations.
3. `src/schema.ts` turns JSON Schema into types, once for reading and once for sending where they differ.
4. `src/operations.ts` renders the types of each operation, and the table that tells the runtime how to send it.
5. `src/render.ts` puts it together with `src/runtime.ts`, the fixed part of every client.
6. `src/index.ts` writes the files, and the npm package if one is asked for. `src/cli.ts` is the command.

## Website

`website` is a Nextra site, exported as static files and hosted on Vercel with `website` as its root directory. The playground runs `src/render.ts` in a worker, so it always has the generator of the same commit.

## Releases

A push to `master` runs CI and then [semantic-release](https://semantic-release.gitbook.io), which publishes to npm and writes the GitHub release. `develop` publishes beta versions, and Renovate sends its updates there.

| Commit                                 | Release |
| -------------------------------------- | ------- |
| `fix`, `perf`, `refactor`, `revert`    | patch   |
| `feat`                                 | minor   |
| `BREAKING CHANGE:` in the message      | major   |
| `docs`, `test`, `ci`, `build`, `chore` | none    |
| any type with the scope `website`      | none    |
