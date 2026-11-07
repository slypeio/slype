import {
  BrowserIcon,
  ChromeIcon,
  ComputerIcon,
  SafariIcon,
  SmartphoneIcon,
  TabletIcon,
} from "~/web/components/icons"

const iconClasses = "size-4 text-ink-muted"

interface NamedIconProps {
  name: string | null
}

/** A browser's mark where the icon set has one, a browser window for every other. */
export function BrowserMark({ name }: NamedIconProps) {
  if (name?.toLowerCase().includes("chrome") || name === "Chromium") {
    return <ChromeIcon className={iconClasses} />
  }

  if (name?.toLowerCase().includes("safari")) {
    return <SafariIcon className={iconClasses} />
  }

  return <BrowserIcon className={iconClasses} />
}

export function DeviceMark({ name }: NamedIconProps) {
  if (name === "mobile") {
    return <SmartphoneIcon className={iconClasses} />
  }

  return name === "tablet" ? (
    <TabletIcon className={iconClasses} />
  ) : (
    <ComputerIcon className={iconClasses} />
  )
}
