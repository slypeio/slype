# packages/tsconfig: agent guidelines

`@slype/tsconfig/base.json` holds the compiler settings every workspace extends. A workspace adds only what it needs on top, such as `types`, `jsx` or the `~/*` path in `apps/web`. A change here reaches every workspace, so run `bun run check-types` from the root after one.
