# packages/core: agent guidelines

`@slype/core` holds the schemas and rules that both `apps/api` and `apps/web` read: link, domain, workspace and API key schemas, and the member role rules. Each file is its own entry point, such as `@slype/core/members`.

- The dashboard ships this package to the browser, so it holds no server code. Oxlint fails on an import of `node:*`, `bun` or any `@slype/*` package here.
- Add a file here only when both apps need it. Code one app uses stays in that app.
- Files import each other with relative paths, and depend on nothing but `zod`.
