/** The frame every list row shares: one 48px line of a tile, text and what acts on the row. */
export const listRowClasses = "flex min-h-12 items-center gap-3 px-4 py-2 md:px-5"

// No fade: a pointer sweeping down the list would leave each row lit behind it, which reads as lag.
export const listRowHoverClasses = "hover:bg-fill-subtle"

/** A quiet figure at a row's end that leads somewhere, with room for a finger around it. */
export const rowLinkClasses =
  "shrink-0 text-ink-muted text-xs tabular-nums hover:text-ink hover:underline pointer-coarse:-my-3 pointer-coarse:py-3"
