# packages/database: agent guidelines

`@slype/database` holds the Prisma schema, the migrations and the client. Read the root [`AGENTS.md`](../../AGENTS.md) first.

## Migrations

`bun install` generates the Prisma client. Change `prisma/schema.prisma`, then run `bun run db:migrate` to create the migration, and commit it. Read the generated SQL first.

`db:migrate` is `prisma migrate dev`, which needs a terminal and can offer to reset the database. Never accept that on the shared `slype` database. To apply migrations without a prompt, run `bun run db:deploy`. To work on your own database, set `DATABASE_URL` for the command, because a variable that is already set wins over `.env`.

The `Domain_workspaceId_required` check lives only in the migration, because Prisma cannot express it. A non-shared domain must have a workspace.

The migration for workspace grants adds three rules outside Prisma. `Credential_one_owner` requires either an account owner or the original workspace of a legacy key. The `revoke_member_grants` trigger removes access when a membership ends. The `delete_empty_credential` trigger locks the credential before checking for remaining grants. This also covers cascades from deleting a domain or workspace. Update a grant in place when changing its permissions. Deleting the last grant also deletes the key or OAuth connection.

An OAuth connection stores the client ID on `Credential`. Better Auth uses the credential ID as `referenceId` for consent and tokens. Deleting the credential removes those records. Other connections to the same client keep their own credentials.

`CreateReceipt` belongs to a workspace grant. It stores a hash of the retry key and the original response for 24 hours. Keep the created row ID without a foreign key so a retry can detect deletion. Never log the response.

## Case-insensitive columns

Slugs and hostnames use the Postgres `citext` type, so unique indexes and plain equality ignore case. The first migration enables the extension. Two Prisma behaviors still need care:

- **Never call `findUnique` by slug or hostname.** Prisma merges `findUnique` calls made in the same tick into one query, then matches rows to calls in memory, case-sensitively. A slug in another case comes back as null. Use `findLinkBySlug` and `findDomainByHostname` from `@slype/database`, which use `findFirst`.
- **`contains` and `startsWith` stay case-sensitive on `citext` columns.** Pass `mode: "insensitive"` for a search that ignores case.

## Test databases

Tests that need Postgres use `createTestDatabase` from `@slype/database/test-database`. It copies a database with a random name from a template and drops it afterwards. The template is built from the migrations once per migration set and named after their hash, such as `slype_template_d3c2528f0e2b7028`, so a changed migration gets a fresh template. Old templates stay on the server: drop them by hand when they pile up. Those tests skip when `DATABASE_URL` is unset or Postgres is down, and they fail instead when `CI` is set.

To test an upgrade, pass `createTestDatabase` a fixture with `before` set to the migration directory name. The helper starts with an empty database and runs `seed(sql)` just before that migration.

The demo seed lives in `apps/api/scripts/seed.ts`. `apps/api/AGENTS.md` describes it.
