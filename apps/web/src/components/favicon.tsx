import { cn } from "@underpin/ui/variants"
import { useState } from "react"
import { getFaviconUrl, getHostnameLetter } from "~/lib/favicons"

interface FaviconProps {
  hostname: string
  /** Sets the icon on a 28px tile, the size of a table's identity cell mark. */
  tile?: boolean
  className?: string
}

/**
 * A site's icon, from the dashboard's own server. Its first letter stands in while the icon loads,
 * and for good when the site has none. The state holds the hostname rather than a flag, because a
 * row's site can change under it as data refetches.
 */
export function Favicon({ hostname, tile, className }: FaviconProps) {
  const [loaded, setLoaded] = useState<string>()
  const [failed, setFailed] = useState<string>()
  const isLoaded = loaded === hostname

  return (
    <span
      aria-hidden
      className={cn(
        "relative flex shrink-0 items-center justify-center overflow-clip bg-fill font-medium text-ink-muted",
        tile
          ? "size-7 rounded-md text-xs outline outline-ink/10 -outline-offset-1"
          : "size-4 rounded-xs text-2xs/none",
        className,
      )}
    >
      {!isLoaded && getHostnameLetter(hostname)}

      {failed !== hostname && (
        <img
          key={hostname}
          src={getFaviconUrl(hostname)}
          alt=""
          width={16}
          height={16}
          loading="lazy"
          // A white plate in dark mode, because many icons are black on nothing.
          className={cn(
            "absolute rounded-xs bg-[light-dark(transparent,white)] object-contain",
            "size-4",
            !isLoaded && "opacity-0",
          )}
          onLoad={() => setLoaded(hostname)}
          onError={() => setFailed(hostname)}
        />
      )}
    </span>
  )
}
