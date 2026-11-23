/** The dashboard's own route for a site's icon, so the browser contacts no third party. */
export function getFaviconUrl(hostname: string) {
  return `/api/favicon?hostname=${encodeURIComponent(hostname)}`
}

/** The hostname of a destination, or nothing for a value that is not a URL. */
export function findDestinationHostname(destination: string) {
  return URL.parse(destination)?.hostname
}
