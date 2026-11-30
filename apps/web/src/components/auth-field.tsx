import { useId } from "react"

// Wide enough to reach both edges of a large monitor. The page clips what a narrower one hides.
const WIDTH = 2560
const HEIGHT = 256
// The logo's centre in the band: `AuthPage`'s 24px top padding plus half the 24px `Logo`. The
// band moves down with the safe area inset, as the logo does.
const CENTER_X = WIDTH / 2
const CENTER_Y = 36
// The half axes of the clearing kept free around the logo. Discs inside 80% of it are hidden,
// and they fade in over the next two thirds of it.
const CLEARING_X = 141
const CLEARING_Y = 44
const CLEARING_START = 0.8
const CLEARING_END = CLEARING_START + 2 / 3
// The strongest a disc gets, at the top of the band, so the field stays a texture.
const MAX_OPACITY = 0.35

// One tile: two half-discs 9px across, centred at (10, 16) and (30, 36), each keeping the half
// above its 45 degree cut, like the mark. Tiled, every flat edge lines up with its neighbours' on
// a 45 degree diagonal, and the first disc's column runs through the logo's centre.
const TILE = 40
const TILE_X = CENTER_X - 10
const DISCS = "M6.82 19.18A4.5 4.5 0 0 1 13.18 12.82ZM26.82 39.18A4.5 4.5 0 0 1 33.18 32.82Z"

/**
 * The brand's cut field behind the logo on the signed-out pages ("Slype · Brand", page 40). It
 * clears around the logo and fades out down the page, behind the top of the card.
 */
export function AuthField() {
  const id = useId()
  const discsId = `${id}-discs`
  const clearingId = `${id}-clearing`
  const fadeId = `${id}-fade`

  return (
    <svg
      aria-hidden
      width={WIDTH}
      height={HEIGHT}
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      className="pointer-events-none absolute top-[env(safe-area-inset-top)] left-1/2 -translate-x-1/2"
    >
      <defs>
        <pattern id={discsId} patternUnits="userSpaceOnUse" x={TILE_X} width={TILE} height={TILE}>
          <path d={DISCS} className="fill-edge-solid" />
        </pattern>

        {/* The masks read luminance, so black hides and white shows: these are not colours. */}
        <radialGradient
          id={`${clearingId}-gradient`}
          gradientUnits="userSpaceOnUse"
          cx={CENTER_X}
          cy={CENTER_Y}
          r={CLEARING_X * CLEARING_END}
          gradientTransform={`translate(0 ${CENTER_Y}) scale(1 ${CLEARING_Y / CLEARING_X}) translate(0 ${-CENTER_Y})`}
        >
          <stop offset={CLEARING_START / CLEARING_END} stopColor="black" />
          <stop offset={1} stopColor="white" />
        </radialGradient>

        <linearGradient id={`${fadeId}-gradient`} gradientUnits="userSpaceOnUse" x2={0} y2={HEIGHT}>
          <stop offset={0} stopColor="white" stopOpacity={MAX_OPACITY} />
          <stop offset={1} stopColor="white" stopOpacity={0} />
        </linearGradient>

        <mask id={clearingId}>
          <rect width={WIDTH} height={HEIGHT} fill={`url(#${clearingId}-gradient)`} />
        </mask>
        <mask id={fadeId}>
          <rect width={WIDTH} height={HEIGHT} fill={`url(#${fadeId}-gradient)`} />
        </mask>
      </defs>

      <g mask={`url(#${fadeId})`}>
        <rect
          width={WIDTH}
          height={HEIGHT}
          fill={`url(#${discsId})`}
          mask={`url(#${clearingId})`}
        />
      </g>
    </svg>
  )
}
