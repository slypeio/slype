import type { AccessLevel } from "@slype/core/api-keys"

export const ACCESS_LABELS: Record<AccessLevel, string> = {
  read: "Read only",
  write: "Read and write",
}
