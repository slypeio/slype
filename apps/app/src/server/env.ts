// The main checkout's port. `devport run` sets another one in a worktree.
export const API_PORT = Number(process.env.API_PORT ?? 6771)
