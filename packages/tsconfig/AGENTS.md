# packages/tsconfig: agent guidelines

`@slype/tsconfig/base.json` is the base every workspace extends. It only extends `@underpin/config/tsconfig/base.json`, which holds the compiler settings, so a change to those settings goes to Underpin. The package declares `@underpin/config` itself, because under Bun's isolated install a workspace resolves `extends` only through the packages it declares. A workspace adds only what it needs on top, such as `types`, `jsx` or the `~/*` path in `apps/web`. A change here reaches every workspace, so run `bun run check-types` from the root after one.
