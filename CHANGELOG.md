# Change Log

Later versions are described in the [GitHub releases](https://github.com/meabed/swagger-to-typescript-client/releases).

## v3.0.0
- New generator for Swagger 2.0 and OpenAPI 3.0, 3.1 and 3.2, from JSON, YAML, a file or a URL
- The client uses `fetch` and has no dependencies. `--client axios` keeps axios
- `toQuery` for TanStack Query and SWR, and `--watch`
- Breaking: see [Migrate from version 2](https://swagger-to-typescript-client.vercel.app/migrate)

## v2.1.10
- Update client config to extend to `RawAxiosRequestConfig` instead of `AxiosRequestConfig`

## v2.1.9
- Update Axios to 1.2.3

## v2.1.8
- Update axios headers to include `Accept-Encoding: *` to allow gzip compression on the server side only

## v2.1.7
- Update release config
- Update axios version

## v2.1.6
- Update release config
- Update axios options

## v2.1.3
- Adding License MIT
- Adding Changelog
- Updating README.md

## v2.1.2
- Dependencies updated
