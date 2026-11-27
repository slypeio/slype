import { WORKSPACE_ICON_SIZE } from "@slype/core/workspace"

/** The icon's URL, or nothing for a workspace without one. The hash makes a new icon a new URL. */
export function findWorkspaceIconUrl({ id, iconHash }: { id: string; iconHash: string | null }) {
  return iconHash ? `/api/workspaces/${id}/icon?v=${iconHash}` : undefined
}

function loadImage(file: Blob) {
  const url = URL.createObjectURL(file)
  const image = new Image()

  return new Promise<HTMLImageElement>((resolve, reject) => {
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error("That file is not an image this browser can read."))
    image.src = url
  }).finally(() => URL.revokeObjectURL(url))
}

/**
 * Crops an image to its centre square and scales it to the stored size, so any image the browser
 * can read uploads as a small raster. An SVG comes out as plain pixels, with no script left in it.
 */
export async function getScaledWorkspaceIcon(file: Blob) {
  const image = await loadImage(file)
  const side = Math.min(image.naturalWidth, image.naturalHeight)

  if (!side) {
    throw new Error("That image has no size.")
  }

  const canvas = document.createElement("canvas")
  canvas.width = WORKSPACE_ICON_SIZE
  canvas.height = WORKSPACE_ICON_SIZE
  const context = canvas.getContext("2d")

  if (!context) {
    throw new Error("This browser cannot scale images.")
  }

  context.imageSmoothingQuality = "high"
  context.drawImage(
    image,
    (image.naturalWidth - side) / 2,
    (image.naturalHeight - side) / 2,
    side,
    side,
    0,
    0,
    WORKSPACE_ICON_SIZE,
    WORKSPACE_ICON_SIZE,
  )

  // Safari cannot encode WebP and hands back a PNG, which the server takes too.
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", 0.9))

  if (!blob) {
    throw new Error("This browser could not scale that image.")
  }

  return new File([blob], "icon", { type: blob.type })
}
