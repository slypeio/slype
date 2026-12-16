/** Where a link came from: the dashboard, a script with an API key, or the Dub importer. */
type LinkSource = "dashboard" | "api" | "import"

/**
 * Every custom event Slype sends to Highseat, with its properties. Goals and funnels match an event
 * by its name alone, so anything one should target gets a name of its own rather than a property.
 * No property carries personal data, such as an email, a name, a hostname or a destination URL:
 * each event is filed against a user id.
 */
export interface EventProperties {
  signup: { invite: boolean }
  workspace_created: { workspaceId: string; source: "dashboard" | "import" }
  invite_created: { workspaceId: string; role: string }
  invite_accepted: { workspaceId: string; role: string }
  domain_added: { workspaceId: string; domainId: string }
  // `check` is the background DNS check, which finds a record the user added later.
  domain_verified: { workspaceId: string; domainId: string; by: "user" | "check" }
  // An import sends one event for all its links, with their number in `count`.
  link_created: { workspaceId: string; source: LinkSource; count: number }
  api_key_created: { workspaceCount: number; domainLimitedCount: number }
  // A dry run, which saves nothing. A user can preview many times before one real import.
  import_previewed: { workspaceId: string }
  // A real import, sent once as the save begins. `import_completed` follows when it succeeds.
  import_started: { workspaceId: string }
  import_completed: { workspaceId: string; links: number; domains: number }
}

export type EventName = keyof EventProperties
