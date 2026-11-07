/** The dashboard's own route for a site's icon, so the browser contacts no third party. */
export function getFaviconUrl(hostname: string) {
  return `/api/favicon?hostname=${encodeURIComponent(hostname)}`
}

/** The hostname of a destination, or nothing for a value that is not a URL. */
export function findDestinationHostname(destination: string) {
  return URL.parse(destination)?.hostname
}

/** What stands in for an icon: the first letter of the site's name, without a leading `www.`. */
export function getHostnameLetter(hostname: string) {
  return hostname
    .replace(/^www\./, "")
    .charAt(0)
    .toUpperCase()
}
