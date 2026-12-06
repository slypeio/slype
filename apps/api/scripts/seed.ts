import { db } from "@slype/database"
import { chunk, DAY_MS, getRandomElement } from "@underpin/utils"
import { hashPassword } from "better-auth/crypto"
import { IS_PRODUCTION } from "../src/env"
import { generateApiKey, hashApiKey } from "../src/lib/api-keys"

// Seeds demo workspaces, domains, links and 90 days of clicks, so every dashboard screen has
// something to show. Safe to run twice: it replaces what it seeded and keeps the users.
// Run with: bun run db:seed

const PASSWORD = "demo1234"
const DAYS = 90
const CLICK_BATCH_SIZE = 5000

// Fixed, so a tab left open keeps working after another seed.
const DEMO_WORKSPACE_ID = "019a0000-0000-7000-8000-000000000001"
const ACME_WORKSPACE_ID = "019a0000-0000-7000-8000-000000000002"

const SHARED_HOSTNAME = "slype.localhost"

// A `.localhost` name has no TXT record, so the background check would return it to `pending`
// within two hours. A check date in the future keeps it out of the check.
const NEXT_CHECK = new Date(Date.now() + 365 * DAY_MS)

const COUNTRIES = [
  "US",
  "US",
  "US",
  "PL",
  "PL",
  "DE",
  "GB",
  "GB",
  "FR",
  "NL",
  "CA",
  "ES",
  "IN",
  "BR",
]
const DEVICES = ["desktop", "desktop", "desktop", "mobile", "mobile", "tablet"]
const BROWSERS = ["Chrome", "Chrome", "Chrome", "Safari", "Safari", "Firefox", "Edge", "Opera"]
const REFERRERS = [
  null,
  null,
  null,
  "https://www.google.com/",
  "https://www.google.com/",
  "https://x.com/",
  "https://www.linkedin.com/",
  "https://news.ycombinator.com/",
  "https://www.reddit.com/r/selfhosted/",
  "https://github.com/",
  "https://www.producthunt.com/",
  "https://duckduckgo.com/",
  "https://www.youtube.com/",
]

const TAGS = [
  { name: "newsletter", color: "blue" },
  { name: "social", color: "pink" },
  { name: "docs", color: "gray" },
  { name: "partners", color: "violet" },
  { name: "launch", color: "orange" },
  { name: "ads", color: "green" },
] as const

// Real sites, so the favicon route and the destination column have something to show.
const FEATURED_LINKS = [
  { slug: "launch", url: "https://www.producthunt.com/", weight: 30 },
  { slug: "docs", url: "https://tailwindcss.com/docs", weight: 18 },
  { slug: "pricing", url: "https://stripe.com/pricing", weight: 12 },
  { slug: "github", url: "https://github.com/slypeio/slype", weight: 10 },
  { slug: "Newsletter", url: "https://substack.com/", weight: 8 },
  {
    slug: "guides/self-hosting",
    url: "https://www.docker.com/get-started/",
    weight: 6,
  },
]

const CAMPAIGN_SITES = [
  "https://www.youtube.com/watch",
  "https://www.figma.com/community",
  "https://www.notion.so/templates",
  "https://vercel.com/templates",
  "https://news.ycombinator.com/item",
  "https://www.reddit.com/r/selfhosted",
  "https://en.wikipedia.org/wiki/URL_shortening",
  "https://medium.com/tag/marketing",
  "https://linear.app/changelog",
  "https://www.linkedin.com/company/github",
  "https://example.com/landing/spring-offer",
]

function pickSome<T>(items: readonly T[], count: number) {
  return [...items].sort(() => Math.random() - 0.5).slice(0, count)
}

/** A long campaign URL, so screens that cut or wrap a destination have one to work on. */
function getCampaignUrl(index: number) {
  const site = CAMPAIGN_SITES[index % CAMPAIGN_SITES.length]

  return `${site}?utm_source=newsletter&utm_campaign=c${index}`
}

/** The account behind `email`, written the way `better-auth` sign-up writes it. */
async function findOrCreateUser(name: string, email: string, password: string) {
  const existing = await db.user.findFirst({ where: { email } })

  if (existing) {
    return existing
  }

  const user = await db.user.create({ data: { name, email, emailVerified: true } })

  await db.account.create({
    data: { userId: user.id, accountId: user.id, providerId: "credential", password },
  })

  return user
}

/** Picks how many days back a click happened, with more clicks towards today. */
function getDaysAgo() {
  return Math.floor(DAYS * Math.random() ** 1.6)
}

function buildClick(domainId: string, linkId: string | null) {
  const clickedAt = new Date(Date.now() - getDaysAgo() * DAY_MS - Math.random() * DAY_MS)

  // A share of the traffic is bots, which every total must leave out.
  if (Math.random() < 0.06) {
    return { domainId, linkId, clickedAt, isBot: true, browser: "Googlebot", device: null }
  }

  return {
    domainId,
    linkId,
    clickedAt,
    isBot: false,
    country: getRandomElement(COUNTRIES),
    device: getRandomElement(DEVICES),
    browser: getRandomElement(BROWSERS),
    referrer: getRandomElement(REFERRERS),
  }
}

async function insertClicks(clicks: ReturnType<typeof buildClick>[]) {
  for (const batch of chunk(clicks, CLICK_BATCH_SIZE)) {
    await db.click.createMany({ data: batch })
  }
}

if (IS_PRODUCTION) {
  throw new Error("The seed replaces demo data, so it refuses to run in production.")
}

const password = await hashPassword(PASSWORD)
const demo = await findOrCreateUser("Demo User", "demo@example.com", password)
const ada = await findOrCreateUser("Ada Admin", "ada@example.com", password)
const bo = await findOrCreateUser("Bo Member", "bo@example.com", password)

await db.domain.deleteMany({ where: { hostname: SHARED_HOSTNAME } })
await db.workspace.deleteMany({
  where: {
    OR: [
      { id: { in: [DEMO_WORKSPACE_ID, ACME_WORKSPACE_ID] } },
      { slug: { in: ["demo", "acme"] } },
    ],
  },
})

await db.workspace.create({
  data: {
    id: DEMO_WORKSPACE_ID,
    name: "Demo",
    slug: "demo",
    memberships: {
      create: [
        { userId: demo.id, role: "owner" },
        { userId: ada.id, role: "admin" },
        { userId: bo.id, role: "member" },
      ],
    },
  },
})

// Someone else owns this one, so the demo user sees the screens the way a plain member does.
await db.workspace.create({
  data: {
    id: ACME_WORKSPACE_ID,
    name: "Acme Inc",
    slug: "acme",
    memberships: {
      create: [
        { userId: ada.id, role: "owner" },
        { userId: demo.id, role: "member" },
      ],
    },
  },
})

const verified = {
  verificationStatus: "verified",
  verifiedAt: new Date(),
  lastCheckedAt: NEXT_CHECK,
} as const

const go = await db.domain.create({
  data: {
    ...verified,
    workspaceId: DEMO_WORKSPACE_ID,
    hostname: "go.localhost",
    rootUrl: "https://example.com/",
    notFoundUrl: "https://example.com/not-found",
    importedClicks: 3335,
  },
})

const links = await db.domain.create({
  data: { ...verified, workspaceId: DEMO_WORKSPACE_ID, hostname: "links.localhost" },
})

const shared = await db.domain.create({
  data: { ...verified, hostname: SHARED_HOSTNAME, shared: true },
})

const acme = await db.domain.create({
  data: { ...verified, workspaceId: ACME_WORKSPACE_ID, hostname: "acme.localhost" },
})

// Waiting for its DNS record.
await db.domain.create({
  data: {
    workspaceId: DEMO_WORKSPACE_ID,
    hostname: "pending.localhost",
    lastCheckedAt: NEXT_CHECK,
  },
})

// Proved once, then lost its DNS record, so the dashboard warns the owner.
await db.domain.create({
  data: {
    workspaceId: DEMO_WORKSPACE_ID,
    hostname: "lost.localhost",
    verifiedAt: new Date(Date.now() - 30 * DAY_MS),
    lastCheckedAt: NEXT_CHECK,
  },
})

const tags = await db.tag.createManyAndReturn({
  data: TAGS.map(tag => ({ workspaceId: DEMO_WORKSPACE_ID, ...tag })),
})

interface SeedLink {
  domainId: string
  slug: string
  destination: string
  status?: "active" | "archived" | "blocked"
  importedClicks?: number
  workspaceId?: string
}

function createLink(data: SeedLink) {
  return db.link.create({
    data: {
      workspaceId: DEMO_WORKSPACE_ID,
      ...data,
      createdAt: new Date(Date.now() - getDaysAgo() * DAY_MS),
      tags: { create: pickSome(tags, data.workspaceId ? 0 : 2).map(tag => ({ tagId: tag.id })) },
    },
  })
}

const clicks: ReturnType<typeof buildClick>[] = []

for (const { slug, url, weight } of FEATURED_LINKS) {
  const link = await createLink({
    domainId: go.id,
    slug,
    destination: url,
    importedClicks: weight * 310,
  })

  clicks.push(...Array.from({ length: weight * 90 }, () => buildClick(go.id, link.id)))
}

// More than one page of links, so the pagination and the filters have work to do.
for (let index = 1; index <= 56; index++) {
  const domain = index % 3 === 0 ? links : go
  const link = await createLink({
    domainId: domain.id,
    slug: `campaign-${index}`,
    destination: getCampaignUrl(index),
    importedClicks: index % 5 === 0 ? index * 11 : 0,
  })

  const count = Math.floor(Math.random() * 40)

  clicks.push(...Array.from({ length: count }, () => buildClick(domain.id, link.id)))
}

// Each state a link can be in, for its badge, menu and stats page.
await createLink({
  domainId: go.id,
  slug: "old-offer",
  destination: "https://example.com/old-offer",
  status: "archived",
  importedClicks: 146,
})
await createLink({
  domainId: go.id,
  slug: "blocked",
  destination: "https://example.com/blocked",
  status: "blocked",
})
await createLink({
  domainId: go.id,
  slug: "imported-only",
  destination: "https://example.com/imported",
  importedClicks: 12_345,
})
await createLink({
  domainId: go.id,
  slug: "brand-new",
  destination: "https://example.com/new",
})
await createLink({
  domainId: shared.id,
  slug: "demo-shared",
  destination: "https://example.com/shared",
})
await createLink({
  domainId: acme.id,
  slug: "welcome",
  destination: "https://example.com/acme",
  workspaceId: ACME_WORKSPACE_ID,
})

// Root clicks have no link.
clicks.push(...Array.from({ length: 900 }, () => buildClick(go.id, null)))

await insertClicks(clicks)

await db.apiKey.createMany({
  data: [
    {
      workspaceId: DEMO_WORKSPACE_ID,
      createdById: demo.id,
      name: "Deploy script",
      hashedKey: hashApiKey(generateApiKey()),
      scopes: ["links:read", "links:write", "tags:read", "tags:write"],
    },
    {
      workspaceId: DEMO_WORKSPACE_ID,
      createdById: ada.id,
      domainId: go.id,
      name: "Reporting, go.localhost only",
      hashedKey: hashApiKey(generateApiKey()),
      scopes: ["links:read"],
    },
  ],
})

console.log(`Seeded ${clicks.length} clicks across ${DAYS} days.`)
console.log(`Sign in: demo@example.com / ${PASSWORD}`)
console.log("Also: ada@example.com and bo@example.com, with the same password.")
process.exit(0)
