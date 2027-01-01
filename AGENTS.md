# Agent guide

The one guide for people and coding agents who change this repository. [DEVELOPMENT.md](./DEVELOPMENT.md) has the file map, the commands and the release process.

## Rules

- `src/render.ts` and everything it imports must not use Node.js APIs. The playground runs the same code in a browser.
- Only `src/index.ts`, `src/load.ts` and `src/cli.ts` touch files or the network.
- The generated file imports nothing, or only axios with `--client axios`. Other libraries fit in from outside: through the `fetch` option or `toQuery`.
- Both clients share `CORE` in `src/runtime.ts`, and pass the same tests.
- `src/runtime.ts` is copied into every client as text. It has no backticks or template expressions.
- Names come from the document. Never add a rule for one API, vendor or tool.
- A part of the specification that is not supported is listed in `website/content/openapi-support.mdx`. Never drop something silently.
- Hard cuts: no aliases or second code path for an older output.
- Generated output stays the same for the same input. No dates, versions or random values in it.

## Tests

- A change of types gets a test in `tests/schema.test.ts`, or a line in `tests/usage.ts` with `@ts-expect-error` for what must not compile.
- A change of requests or responses gets a test in `tests/client.test.ts`, which talks to a real HTTP server.
- Support for a new part of the specification is added to `tests/fixtures/everything.yaml`.
- Every `ts` code block in `website/content` is type-checked against a generated client.
- Run `bun run check` before a commit, and `bun run test:real-world` after a change in `src`.

## Docs

User docs are in `website/content`. Update them, `README.md` and `skills/swagger-to-typescript-client/SKILL.md` in the same change as the behavior. `llms.txt` points agents to these files, and the website build writes its own `llms.txt` with one link per page. None of them is in the npm package.

## Style

`oxfmt` and `oxlint` decide. `bun.lock` is the only lockfile. Comments say why.

## Releases

Versions come from commit messages. Do not edit `version` in `package.json`. Commits with the scope `website` never publish the package.
