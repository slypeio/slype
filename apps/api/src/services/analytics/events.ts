/**
 * Every custom event Slype sends to Highseat, with its properties. Goals and funnels match an event
 * by its name alone, so anything one should target gets a name of its own rather than a property.
 * No property carries personal data, such as an email, a name, a hostname or a destination URL:
 * each event is filed against a user id.
 */
export interface EventProperties {
  signup: { invite: boolean }
  workspace_created: { workspaceId: string; source: "dashboard" }
  invite_created: { workspaceId: string; role: string }
  invite_accepted: { workspaceId: string; role: string }
  domain_added: { workspaceId: string; domainId: string }
  // `check` is the background DNS check, which finds a record the user added later.
  domain_verified: { workspaceId: string; domainId: string; by: "user" | "check" }
  link_created: { workspaceId: string; source: "dashboard" | "api"; count: number }
  api_key_created: { workspaceCount: number; domainLimitedCount: number }
}

export type EventName = keyof EventProperties
