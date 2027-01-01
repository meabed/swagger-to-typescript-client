// Type-checked against the client of `everything.yaml`. Each `@ts-expect-error` is a mistake that must not compile.
import {
  type Components,
  createClient,
  isOperationError,
  type Paths,
  servers,
  toQuery,
  type Webhooks,
} from './output/everything/index.ts';

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assert = <_T extends true>() => {};

const client = createClient({
  baseURL: servers.regional({ region: 'us' }),
  security: { bearer: async () => 'token', basic: { username: 'a', password: 'b' } },
});
// @ts-expect-error not a region
servers.regional({ region: 'mars' });
// @ts-expect-error not a security scheme
createClient({ security: { unknown: 'x' } });

export async function usage() {
  // @ts-expect-error the path parameters are required
  await client.styles();
  // @ts-expect-error a list, not a text
  await client.styles({ simple: 'a', label: {}, matrix: [1] });
  await client.styles({ simple: ['a'], label: {}, matrix: [1], query_simple: 'b' });
  // @ts-expect-error the body is required
  await client.search(null);
  await client.search(null, { term: 'x' });

  const pet = { kind: 'cat', name: 'Tom', lives: 9 } as const;
  const response = await client.createPet(null, { ...pet, secret: 's' });
  // @ts-expect-error `id` is read-only
  await client.createPet(null, { ...pet, id: 1 });
  if (response.status === 201) assert<Equal<typeof response.data.created, true>>();
  else {
    const { data } = response;
    if (data.kind === 'cat') assert<Equal<typeof data.lives, number>>();
    else assert<Equal<typeof data.tricks, string[] | undefined>>();
    // @ts-expect-error `secret` is write-only
    console.log(data.secret);
  }

  const json = await client.events();
  assert<Equal<typeof json.data, string[]>>();
  const stream = await client.events(null, null, { accept: 'text/event-stream' });
  for await (const event of stream.data) assert<Equal<typeof event.event, 'tick' | 'done' | undefined>>();
  // @ts-expect-error not a media type of this operation
  await client.events(null, null, { accept: 'text/html' });

  const { queryFn } = toQuery(client, 'search', null, { term: 'x' });
  assert<Equal<Awaited<ReturnType<typeof queryFn>>, Awaited<ReturnType<typeof client.search>>['data']>>();
  // @ts-expect-error the path parameters are required
  toQuery(client, 'styles');
  // @ts-expect-error not an operation
  toQuery(client, 'nope');

  const file = await client.download();
  assert<Equal<typeof file.data, Blob>>();
  const purged = await client.purgeSearch();
  assert<Equal<typeof purged.data, void>>();

  try {
    await client.createPet(null, pet);
  } catch (error) {
    if (!isOperationError('createPet', error)) throw error;
    if (error.response.status === 409) assert<Equal<typeof error.response.data.existing, number>>();
    else assert<Equal<typeof error.response.data.title, string>>();
  }
}

assert<Equal<Webhooks.PetAdopted.RequestBody, Components.Schemas.Pet>>();
assert<Equal<Paths.CreatePet.Callbacks.OnCreated.RequestBody, Components.Schemas.Pet>>();
