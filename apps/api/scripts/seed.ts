import { db } from "@slype/database"
import type { Prisma } from "@slype/database/client"
import { chunk, DAY_MS, dayIn, HOUR_MS, MINUTE_MS, shiftDayKey, sumBy } from "@underpin/utils"
import { hashPassword } from "better-auth/crypto"
import { IS_PRODUCTION } from "../src/env"
import { generateApiKey } from "../src/lib/api-keys"

// Seeds a made-up company, Ferrowly, with believable links and 120 days of clicks, so every
// dashboard screen has something to show. The README and website screenshots come from it too.
// A second workspace holds the edge cases: a blocked link, links with no clicks, a pending
// domain and links on the shared domain. Safe to run twice: it replaces what it seeded, keeps the
// users and updates their names.
// Run with: bun run db:seed

const PASSWORD = "demo1234"
const DAYS = 120
const TIME_ZONE = "America/New_York"
const CLICK_BATCH_SIZE = 5000

// Fixed, so a tab left open keeps working after another seed.
const DEMO_WORKSPACE_ID = "019a0000-0000-7000-8000-000000000001"
const SECOND_WORKSPACE_ID = "019a0000-0000-7000-8000-000000000002"

// Every workspace can create links on it, and it resolves locally, so redirects can be tested at
// http://slype.localhost:6771/<slug>.
const SHARED_HOSTNAME = "slype.localhost"

// None of these names has a TXT record, so the background check would return them to `pending`.
// A check date in the future keeps them out of the check.
const NEXT_CHECK = new Date(Date.now() + 365 * DAY_MS)

// A fixed seed, so every run draws the same chart and a new screenshot matches the old one.
let randomState = 20_261_207

/** Mulberry32: a small seeded generator, so the data is the same on every run. */
function random() {
  randomState = (randomState + 0x6d2b79f5) | 0
  let value = Math.imul(randomState ^ (randomState >>> 15), 1 | randomState)
  value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value

  return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296
}

type Weighted<T extends string | null> = [T, number][]

function pick<T extends string | null>(options: Weighted<T>) {
  let roll = random() * sumBy(options, ([, weight]) => weight)

  for (const [value, weight] of options) {
    roll -= weight

    if (roll < 0) {
      return value
    }
  }

  // Only reached through rounding, so the last option is as good as any.
  const last = options.at(-1)

  if (!last) {
    throw new Error("pick needs at least one option")
  }

  return last[0]
}

/** Rounds a fractional count up or down at random, so small numbers still add up. */
function roundCount(value: number) {
  const whole = Math.floor(value)

  return whole + (random() < value - whole ? 1 : 0)
}

const COUNTRIES: Weighted<string> = [
  ["US", 34],
  ["GB", 9],
  ["DE", 8],
  ["CA", 6],
  ["IN", 6],
  ["NL", 4],
  ["FR", 4],
  ["AU", 4],
  ["PL", 3],
  ["BR", 3],
  ["ES", 3],
  ["SE", 2],
  ["JP", 2],
  ["IE", 1],
  ["MX", 1],
  ["SG", 1],
]

const BROWSERS: Record<"desktop" | "mobile" | "tablet", Weighted<string>> = {
  desktop: [
    ["Chrome", 58],
    ["Safari", 17],
    ["Edge", 11],
    ["Firefox", 10],
    ["Opera", 2],
    ["Brave", 2],
  ],
  mobile: [
    ["Safari", 54],
    ["Chrome", 38],
    ["Samsung Internet", 6],
    ["Firefox", 2],
  ],
  tablet: [
    ["Safari", 76],
    ["Chrome", 24],
  ],
}

// Referrer mixes. A null referrer counts as direct traffic: email, apps and typed links.
const REFERRERS = {
  web: [
    [null, 30],
    ["https://www.google.com/", 28],
    ["https://duckduckgo.com/", 4],
    ["https://github.com/", 6],
    ["https://www.reddit.com/r/productivity/", 4],
    ["https://www.bing.com/", 3],
  ],
  social: [
    ["https://t.co/", 34],
    ["https://www.linkedin.com/", 22],
    ["https://bsky.app/", 12],
    ["https://www.threads.net/", 6],
    [null, 26],
  ],
  email: [
    [null, 70],
    ["https://substack.com/", 18],
    ["https://mail.google.com/", 12],
  ],
  podcast: [
    [null, 48],
    ["https://podcasts.apple.com/", 26],
    ["https://open.spotify.com/", 20],
    ["https://overcast.fm/", 6],
  ],
  docs: [
    [null, 32],
    ["https://www.google.com/", 30],
    ["https://github.com/", 24],
    ["https://stackoverflow.com/", 8],
    ["https://chatgpt.com/", 6],
  ],
  launch: [
    ["https://www.producthunt.com/", 58],
    ["https://t.co/", 16],
    ["https://www.linkedin.com/", 8],
    [null, 18],
  ],
  hackerNews: [
    ["https://news.ycombinator.com/", 82],
    [null, 18],
  ],
  talk: [
    ["https://www.youtube.com/", 46],
    ["https://t.co/", 18],
    ["https://www.linkedin.com/", 14],
    [null, 22],
  ],
} satisfies Record<string, Weighted<string | null>>

type ReferrerMix = keyof typeof REFERRERS

// How much of a link's traffic comes from phones.
const MOBILE_SHARE = { web: 0.32, social: 0.7, email: 0.45, podcast: 0.82, docs: 0.12 }

type Audience = keyof typeof MOBILE_SHARE

interface Burst {
  /** Days before today. */
  daysAgo: number
  /** Clicks on the first day. Each day after keeps `decay` of the day before. */
  peak: number
  decay: number
  referrers: ReferrerMix
}

interface ShowcaseLink {
  slug: string
  destination: string
  domain: "short" | "product" | "app" | "shared" | "second"
  tags?: string[]
  notes?: string
  status?: "archived" | "blocked"
  /** Days before today the link was made. Clicks start then. */
  createdDaysAgo: number
  /** Clicks on a weekday today. The days before scale down from this as the audience grew. */
  daily: number
  audience: Audience
  referrers: ReferrerMix
  bursts?: Burst[]
  importedClicks?: number
  workspace?: "second"
}

/** What `buildClicks` reads: when traffic starts, how much and from where. */
type TrafficPattern = Pick<
  ShowcaseLink,
  "createdDaysAgo" | "daily" | "audience" | "referrers" | "bursts"
>

/** Where a click lands: a link, or the domain's root when `linkId` is null. */
interface ClickTarget {
  domainId: string
  linkId: string | null
}

const LAUNCH_DAYS_AGO = 20
const TALK_DAYS_AGO = 6

const TAGS = [
  { name: "launch", color: "orange" },
  { name: "newsletter", color: "blue" },
  { name: "podcast", color: "violet" },
  { name: "social", color: "pink" },
  { name: "docs", color: "teal" },
  { name: "partners", color: "green" },
  { name: "events", color: "amber" },
  { name: "hiring", color: "gray" },
] as const

/** A newsletter issue or podcast episode: a burst on the day it went out, then a long tail. */
function release(daysAgo: number, peak: number, referrers: ReferrerMix): Burst[] {
  return [{ daysAgo, peak, decay: 0.42, referrers }]
}

const LINKS: ShowcaseLink[] = [
  // The launch, about three weeks ago.
  {
    slug: "launch",
    destination: "https://www.producthunt.com/products/ferrowly",
    domain: "short",
    tags: ["launch"],
    notes:
      "Product Hunt launch for Ferrowly 2.0. Shared in the maker comment and the launch email.",
    createdDaysAgo: LAUNCH_DAYS_AGO + 3,
    daily: 6,
    audience: "web",
    referrers: "launch",
    bursts: [{ daysAgo: LAUNCH_DAYS_AGO, peak: 280, decay: 0.42, referrers: "launch" }],
  },
  {
    slug: "hn",
    destination: "https://news.ycombinator.com/item?id=46218874",
    domain: "short",
    tags: ["launch"],
    notes: "Show HN thread. Reply to comments from the founders' accounts only.",
    createdDaysAgo: LAUNCH_DAYS_AGO,
    daily: 5,
    audience: "web",
    referrers: "hackerNews",
    bursts: [{ daysAgo: LAUNCH_DAYS_AGO - 1, peak: 150, decay: 0.35, referrers: "hackerNews" }],
  },
  {
    slug: "2.0",
    destination:
      "https://ferrowly.com/blog/ferrowly-2?utm_source=fwly.link&utm_medium=short-link&utm_campaign=launch-2-0",
    domain: "short",
    tags: ["launch"],
    notes: "The 2.0 announcement post.",
    createdDaysAgo: LAUNCH_DAYS_AGO + 1,
    daily: 14,
    audience: "web",
    referrers: "social",
    bursts: [{ daysAgo: LAUNCH_DAYS_AGO, peak: 130, decay: 0.45, referrers: "social" }],
  },
  {
    slug: "ios",
    destination: "https://apps.apple.com/us/app/ferrowly-calm-planning/id6478201934",
    domain: "app",
    tags: ["launch"],
    createdDaysAgo: 88,
    daily: 22,
    audience: "social",
    referrers: "social",
    bursts: [{ daysAgo: LAUNCH_DAYS_AGO, peak: 80, decay: 0.5, referrers: "launch" }],
    importedClicks: 1940,
  },
  {
    slug: "android",
    destination: "https://play.google.com/store/apps/details?id=com.ferrowly.app",
    domain: "app",
    tags: ["launch"],
    createdDaysAgo: 88,
    daily: 11,
    audience: "social",
    referrers: "social",
    bursts: [{ daysAgo: LAUNCH_DAYS_AGO, peak: 36, decay: 0.5, referrers: "launch" }],
    importedClicks: 812,
  },

  // The product's own pages.
  {
    slug: "pricing",
    destination: "https://ferrowly.com/pricing",
    domain: "short",
    createdDaysAgo: 118,
    daily: 26,
    audience: "web",
    referrers: "web",
    bursts: [{ daysAgo: LAUNCH_DAYS_AGO, peak: 60, decay: 0.45, referrers: "launch" }],
    importedClicks: 3218,
  },
  {
    slug: "changelog",
    destination: "https://ferrowly.com/changelog",
    domain: "short",
    tags: ["docs"],
    createdDaysAgo: 118,
    daily: 15,
    audience: "web",
    referrers: "web",
    importedClicks: 1477,
  },
  {
    slug: "roadmap",
    destination: "https://ferrowly.com/roadmap",
    domain: "short",
    createdDaysAgo: 64,
    daily: 7,
    audience: "web",
    referrers: "social",
  },
  {
    slug: "demo",
    destination: "https://cal.com/ferrowly/product-demo",
    domain: "short",
    notes: "Books a 20 minute call with sales. Used in the pricing page and in outbound email.",
    createdDaysAgo: 96,
    daily: 8,
    audience: "web",
    referrers: "email",
  },
  {
    slug: "feedback",
    destination: "https://form.typeform.com/to/Hx7Pq2Lw",
    domain: "short",
    notes: "In-app feedback form. Answers land in #feedback in Slack.",
    createdDaysAgo: 75,
    daily: 5,
    audience: "web",
    referrers: "email",
  },

  // Docs and developer links, on the product domain.
  {
    slug: "docs",
    destination: "https://docs.ferrowly.com/getting-started",
    domain: "product",
    tags: ["docs"],
    createdDaysAgo: 118,
    daily: 34,
    audience: "docs",
    referrers: "docs",
    bursts: [{ daysAgo: LAUNCH_DAYS_AGO, peak: 45, decay: 0.55, referrers: "launch" }],
    importedClicks: 5230,
  },
  {
    slug: "api",
    destination: "https://docs.ferrowly.com/api/reference",
    domain: "product",
    tags: ["docs"],
    createdDaysAgo: 118,
    daily: 19,
    audience: "docs",
    referrers: "docs",
    importedClicks: 2604,
  },
  {
    slug: "github",
    destination: "https://github.com/ferrowly/ferrowly-js",
    domain: "product",
    tags: ["docs"],
    notes: "The open source SDK. Pinned in the docs sidebar.",
    createdDaysAgo: 118,
    daily: 21,
    audience: "docs",
    referrers: "docs",
    bursts: [{ daysAgo: LAUNCH_DAYS_AGO - 1, peak: 40, decay: 0.4, referrers: "hackerNews" }],
    importedClicks: 8412,
  },
  {
    slug: "status",
    destination: "https://ferrowly.instatus.com",
    domain: "product",
    createdDaysAgo: 110,
    daily: 6,
    audience: "docs",
    referrers: "docs",
  },
  {
    slug: "raycast",
    destination: "https://www.raycast.com/ferrowly/ferrowly",
    domain: "product",
    tags: ["partners"],
    createdDaysAgo: 52,
    daily: 6,
    audience: "docs",
    referrers: "web",
  },

  // Newsletter issues, every two weeks.
  {
    slug: "newsletter",
    destination: "https://ferrowly.substack.com",
    domain: "short",
    tags: ["newsletter"],
    createdDaysAgo: 118,
    daily: 12,
    audience: "email",
    referrers: "social",
    importedClicks: 3377,
  },
  ...[
    { issue: 41, daysAgo: 53, topic: "the-quiet-calendar" },
    { issue: 42, daysAgo: 39, topic: "planning-for-small-teams" },
    { issue: 43, daysAgo: 25, topic: "what-we-cut-from-2-0" },
    { issue: 44, daysAgo: 11, topic: "launch-week-numbers" },
  ].map(({ issue, daysAgo, topic }): ShowcaseLink => ({
    slug: `issue-${issue}`,
    destination: `https://ferrowly.substack.com/p/${topic}`,
    domain: "short",
    tags: ["newsletter"],
    createdDaysAgo: daysAgo + 1,
    daily: 6,
    audience: "email",
    referrers: "email",
    bursts: release(daysAgo, 70 + issue * 2, "email"),
  })),

  // Podcast episodes, every two weeks.
  {
    slug: "podcast",
    destination: "https://podcasts.apple.com/us/podcast/slow-is-fast/id1712093384",
    domain: "short",
    tags: ["podcast"],
    createdDaysAgo: 118,
    daily: 9,
    audience: "podcast",
    referrers: "podcast",
    importedClicks: 1126,
  },
  ...[
    { episode: 18, daysAgo: 42, id: "4bQ2kXv9WcN7d1Lm0aZrTe" },
    { episode: 19, daysAgo: 28, id: "7tYp3HnB5sQ8fK2jR6uWxC" },
    { episode: 20, daysAgo: 14, id: "1mVd8LzE4gP0aH7cS3yNqJ" },
  ].map(({ episode, daysAgo, id }): ShowcaseLink => ({
    slug: `ep-${episode}`,
    destination: `https://open.spotify.com/episode/${id}`,
    domain: "short",
    tags: ["podcast"],
    createdDaysAgo: daysAgo + 2,
    daily: 5,
    audience: "podcast",
    referrers: "podcast",
    bursts: release(daysAgo, 46 + episode, "podcast"),
  })),

  // The conference talk, last week.
  {
    slug: "talk",
    destination: "https://www.youtube.com/watch?v=q8XmT3vLp2E",
    domain: "short",
    tags: ["events"],
    notes: "Recording of Maya's talk, Calendars Are a Product Decision.",
    createdDaysAgo: TALK_DAYS_AGO + 1,
    daily: 6,
    audience: "web",
    referrers: "talk",
    bursts: [{ daysAgo: TALK_DAYS_AGO, peak: 170, decay: 0.5, referrers: "talk" }],
  },
  {
    slug: "slides",
    destination: "https://www.figma.com/deck/Lk2v9QfT/calendars-are-a-product-decision",
    domain: "short",
    tags: ["events"],
    notes: "Linked from the last slide of the talk.",
    createdDaysAgo: TALK_DAYS_AGO + 1,
    daily: 6,
    audience: "web",
    referrers: "talk",
    bursts: [{ daysAgo: TALK_DAYS_AGO, peak: 70, decay: 0.45, referrers: "talk" }],
  },
  {
    slug: "meetup",
    destination: "https://lu.ma/ferrowly-nyc-dec",
    domain: "short",
    tags: ["events"],
    createdDaysAgo: 4,
    daily: 14,
    audience: "social",
    referrers: "social",
  },

  // Social bios.
  {
    slug: "x",
    destination: "https://x.com/ferrowlyhq",
    domain: "short",
    tags: ["social"],
    createdDaysAgo: 118,
    daily: 7,
    audience: "social",
    referrers: "social",
    importedClicks: 2104,
  },
  {
    slug: "linkedin",
    destination: "https://www.linkedin.com/company/ferrowly",
    domain: "short",
    tags: ["social", "hiring"],
    createdDaysAgo: 118,
    daily: 6,
    audience: "social",
    referrers: "social",
    importedClicks: 918,
  },
  {
    slug: "bsky",
    destination: "https://bsky.app/profile/ferrowly.com",
    domain: "short",
    tags: ["social"],
    createdDaysAgo: 70,
    daily: 5,
    audience: "social",
    referrers: "social",
  },
  {
    slug: "youtube",
    destination: "https://www.youtube.com/@ferrowly",
    domain: "short",
    tags: ["social"],
    createdDaysAgo: 104,
    daily: 4,
    audience: "social",
    referrers: "social",
  },
  {
    slug: "discord",
    destination: "https://discord.com/invite/ferrowly",
    domain: "short",
    tags: ["social"],
    notes: "Community server. The invite never expires.",
    createdDaysAgo: 118,
    daily: 10,
    audience: "web",
    referrers: "docs",
    importedClicks: 1388,
  },

  // Partners.
  {
    slug: "notion",
    destination: "https://www.notion.com/integrations/ferrowly",
    domain: "short",
    tags: ["partners"],
    notes: "Our listing in the Notion integrations gallery.",
    createdDaysAgo: 81,
    daily: 6,
    audience: "web",
    referrers: "web",
  },
  {
    slug: "zapier",
    destination: "https://zapier.com/apps/ferrowly/integrations",
    domain: "short",
    tags: ["partners"],
    createdDaysAgo: 67,
    daily: 4,
    audience: "web",
    referrers: "web",
  },

  // Hiring.
  {
    slug: "jobs",
    destination: "https://jobs.ashbyhq.com/ferrowly",
    domain: "short",
    tags: ["hiring"],
    notes: "Two open roles: product designer and senior backend engineer.",
    createdDaysAgo: 33,
    daily: 9,
    audience: "social",
    referrers: "social",
  },

  // Past campaigns, kept for their history.
  {
    slug: "black-friday",
    destination: "https://ferrowly.com/pricing?promo=BF2025&utm_source=email&utm_campaign=bf-2025",
    domain: "short",
    status: "archived",
    notes: "The 2025 offer. Ended December 2.",
    createdDaysAgo: 118,
    daily: 0,
    audience: "email",
    referrers: "email",
    importedClicks: 4062,
  },
  {
    slug: "beta",
    destination: "https://ferrowly.com/beta",
    domain: "short",
    status: "archived",
    notes: "Waitlist for the 2.0 beta. Closed at launch.",
    createdDaysAgo: 118,
    daily: 0,
    audience: "web",
    referrers: "social",
    importedClicks: 2731,
  },

  // The second workspace, with every state a link can be in, kept out of Ferrowly's screens.
  {
    slug: "welcome",
    destination: "https://example.com/lowtide",
    domain: "second",
    workspace: "second",
    createdDaysAgo: 110,
    daily: 4,
    audience: "web",
    referrers: "web",
  },
  {
    slug: "demo-shared",
    destination: "https://example.com/shared",
    domain: "shared",
    workspace: "second",
    createdDaysAgo: 60,
    daily: 3,
    audience: "social",
    referrers: "social",
  },
  {
    slug: "old-offer",
    destination: "https://example.com/old-offer",
    domain: "second",
    workspace: "second",
    status: "archived",
    createdDaysAgo: 100,
    daily: 0,
    audience: "web",
    referrers: "web",
    importedClicks: 146,
  },
  {
    slug: "blocked",
    destination: "https://example.com/blocked",
    domain: "second",
    workspace: "second",
    status: "blocked",
    createdDaysAgo: 40,
    daily: 0,
    audience: "web",
    referrers: "web",
  },
  {
    slug: "imported-only",
    destination: "https://example.com/imported",
    domain: "second",
    workspace: "second",
    createdDaysAgo: 90,
    daily: 0,
    audience: "web",
    referrers: "web",
    importedClicks: 12_345,
  },
  {
    slug: "brand-new",
    destination: "https://example.com/new",
    domain: "second",
    workspace: "second",
    createdDaysAgo: 0,
    daily: 0,
    audience: "web",
    referrers: "web",
  },
]

// Weekdays bring more traffic than weekends. Sunday first, as `getUTCDay` counts.
const WEEKDAY_FACTORS = [0.55, 1, 1.08, 1.05, 1, 0.86, 0.58]

// Today's traffic against the start of the range: the audience grew over the period.
const START_LEVEL = 0.55

/** The instant a calendar day starts in `TIME_ZONE`, to within 15 minutes. */
function getDayStart(day: string) {
  const midnight = Date.parse(`${day}T00:00:00Z`)
  const step = 15 * MINUTE_MS

  for (let time = midnight - 14 * HOUR_MS; time <= midnight + 14 * HOUR_MS; time += step) {
    if (dayIn(time, TIME_ZONE) === day) {
      return time
    }
  }

  return midnight
}

/** Expected clicks for a link on a day, before noise. */
function getExpectedClicks(link: TrafficPattern, daysAgo: number, weekday: number) {
  const growth = 1 - (1 - START_LEVEL) * (daysAgo / DAYS)
  const steady = link.daily * growth * (WEEKDAY_FACTORS[weekday] ?? 1)
  const bursts = (link.bursts ?? []).map(burst => ({
    burst,
    clicks: daysAgo <= burst.daysAgo ? burst.peak * burst.decay ** (burst.daysAgo - daysAgo) : 0,
  }))

  return { steady, bursts }
}

/** A device for a click. A phone is sometimes a tablet. */
function pickDevice(audience: Audience) {
  if (random() >= MOBILE_SHARE[audience]) {
    return "desktop"
  }

  return random() < 0.9 ? "mobile" : "tablet"
}

function buildClick(
  target: ClickTarget,
  audience: Audience,
  referrers: ReferrerMix,
  clickedAt: Date,
): Prisma.ClickCreateManyInput {
  // A share of the traffic is bots, which every total must leave out.
  if (random() < 0.04) {
    return { ...target, clickedAt, isBot: true, browser: "Googlebot", device: null }
  }

  const device = pickDevice(audience)

  return {
    ...target,
    clickedAt,
    isBot: false,
    country: random() < 0.01 ? null : pick(COUNTRIES),
    device,
    browser: pick(BROWSERS[device]),
    referrer: pick(REFERRERS[referrers]),
  }
}

/** Builds every click of one link, day by day, ending with all of today. */
function buildClicks(target: ClickTarget, link: TrafficPattern, today: string) {
  const clicks: Prisma.ClickCreateManyInput[] = []

  for (let daysAgo = Math.min(link.createdDaysAgo, DAYS - 1); daysAgo >= 0; daysAgo--) {
    const day = shiftDayKey(today, -daysAgo)
    const start = getDayStart(day)
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay()
    const { steady, bursts } = getExpectedClicks(link, daysAgo, weekday)
    const noise = 0.85 + random() * 0.3
    const batches: [number, ReferrerMix][] = [
      [steady * noise, link.referrers],
      ...bursts.map(({ burst, clicks }): [number, ReferrerMix] => [
        clicks * noise,
        burst.referrers,
      ]),
    ]

    for (const [expected, referrers] of batches) {
      for (let index = roundCount(expected); index > 0; index--) {
        const clickedAt = new Date(start + random() * DAY_MS)

        clicks.push(buildClick(target, link.audience, referrers, clickedAt))
      }
    }
  }

  return clicks
}

/** The account behind `email`, written the way `better-auth` sign-up writes it. */
async function upsertUser(name: string, email: string, password: string) {
  const existing = await db.user.findFirst({ where: { email } })

  // A rerun renames the account, so an older database picks up a new name.
  if (existing) {
    return db.user.update({ where: { id: existing.id }, data: { name } })
  }

  const user = await db.user.create({ data: { name, email, emailVerified: true } })

  await db.account.create({
    data: { userId: user.id, accountId: user.id, providerId: "credential", password },
  })

  return user
}

if (IS_PRODUCTION) {
  throw new Error("The seed replaces demo data, so it refuses to run in production.")
}

const password = await hashPassword(PASSWORD)
const demo = await upsertUser("Maya Okafor", "demo@example.com", password)
const ada = await upsertUser("Ada Lindqvist", "ada@example.com", password)
const bo = await upsertUser("Bo Chen", "bo@example.com", password)
const priya = await upsertUser("Priya Raman", "priya@example.com", password)

await db.domain.deleteMany({ where: { hostname: SHARED_HOSTNAME } })
await db.workspace.deleteMany({
  where: {
    OR: [
      { id: { in: [DEMO_WORKSPACE_ID, SECOND_WORKSPACE_ID] } },
      { slug: { in: ["demo", "acme", "ferrowly", "lowtide"] } },
    ],
  },
})

const founded = new Date(Date.now() - (DAYS + 40) * DAY_MS)

await db.workspace.create({
  data: {
    id: DEMO_WORKSPACE_ID,
    name: "Ferrowly",
    slug: "ferrowly",
    timezone: TIME_ZONE,
    createdAt: founded,
    memberships: {
      create: [
        { userId: demo.id, role: "owner", createdAt: founded },
        { userId: ada.id, role: "admin", createdAt: new Date(founded.getTime() + DAY_MS) },
        { userId: priya.id, role: "member", createdAt: new Date(Date.now() - 74 * DAY_MS) },
        { userId: bo.id, role: "member", createdAt: new Date(Date.now() - 31 * DAY_MS) },
      ],
    },
  },
})

// Someone else owns this one, so the demo user sees the screens the way a plain member does.
await db.workspace.create({
  data: {
    id: SECOND_WORKSPACE_ID,
    name: "Lowtide Studio",
    slug: "lowtide",
    createdAt: new Date(founded.getTime() + 2 * DAY_MS),
    memberships: {
      create: [
        { userId: ada.id, role: "owner" },
        { userId: demo.id, role: "member", createdAt: new Date(founded.getTime() + 2 * DAY_MS) },
      ],
    },
  },
})

const verified = {
  verificationStatus: "verified",
  verifiedAt: new Date(Date.now() - 2 * DAY_MS),
  lastCheckedAt: NEXT_CHECK,
} as const

const domains = {
  short: await db.domain.create({
    data: {
      ...verified,
      workspaceId: DEMO_WORKSPACE_ID,
      hostname: "fwly.link",
      rootUrl: "https://ferrowly.com",
      notFoundUrl: "https://ferrowly.com/404",
      importedClicks: 1284,
      position: 0,
      createdAt: founded,
    },
  }),
  product: await db.domain.create({
    data: {
      ...verified,
      workspaceId: DEMO_WORKSPACE_ID,
      hostname: "go.ferrowly.com",
      rootUrl: "https://docs.ferrowly.com",
      position: 1,
      createdAt: new Date(founded.getTime() + 9 * DAY_MS),
    },
  }),
  app: await db.domain.create({
    data: {
      ...verified,
      workspaceId: DEMO_WORKSPACE_ID,
      hostname: "get.ferrowly.com",
      rootUrl: "https://ferrowly.com/download",
      position: 2,
      createdAt: new Date(Date.now() - 90 * DAY_MS),
    },
  }),
  shared: await db.domain.create({
    data: { ...verified, hostname: SHARED_HOSTNAME, shared: true, createdAt: founded },
  }),
  second: await db.domain.create({
    data: { ...verified, workspaceId: SECOND_WORKSPACE_ID, hostname: "lowtide.localhost" },
  }),
}

// Waiting for its DNS record.
await db.domain.create({
  data: {
    workspaceId: SECOND_WORKSPACE_ID,
    hostname: "pending.localhost",
    lastCheckedAt: NEXT_CHECK,
  },
})

// Proved once, then lost its DNS record, so the dashboard warns the owner.
await db.domain.create({
  data: {
    workspaceId: SECOND_WORKSPACE_ID,
    hostname: "lost.localhost",
    verifiedAt: new Date(Date.now() - 30 * DAY_MS),
    lastCheckedAt: NEXT_CHECK,
  },
})

const tags = await db.tag.createManyAndReturn({
  // Added over the workspace's first weeks, so the Created column has more than one date.
  data: TAGS.map((tag, index) => ({
    workspaceId: DEMO_WORKSPACE_ID,
    ...tag,
    createdAt: new Date(founded.getTime() + (3 + index * 11) * DAY_MS),
  })),
})
const tagIds = new Map(tags.map(tag => [tag.name, tag.id]))

const today = dayIn(Date.now(), TIME_ZONE)
const clicks: Prisma.ClickCreateManyInput[] = []

for (const link of LINKS) {
  const domain = domains[link.domain]
  const created = await db.link.create({
    data: {
      workspaceId: link.workspace === "second" ? SECOND_WORKSPACE_ID : DEMO_WORKSPACE_ID,
      domainId: domain.id,
      slug: link.slug,
      destination: link.destination,
      notes: link.notes,
      status: link.status ?? "active",
      importedClicks: link.importedClicks ?? 0,
      // Mid-morning on the day it was made, so the newest link is not dated later today.
      createdAt: new Date(getDayStart(shiftDayKey(today, -link.createdDaysAgo)) + 10 * HOUR_MS),
      tags: {
        create: (link.tags ?? []).map(name => {
          const tagId = tagIds.get(name)

          if (!tagId) {
            throw new Error(`Unknown tag ${name}`)
          }

          return { tagId }
        }),
      },
    },
  })

  clicks.push(...buildClicks({ domainId: domain.id, linkId: created.id }, link, today))
}

// Visits to fwly.link itself, which go to the home page.
clicks.push(
  ...buildClicks(
    { domainId: domains.short.id, linkId: null },
    { createdDaysAgo: DAYS, daily: 9, audience: "web", referrers: "web" },
    today,
  ),
)

for (const batch of chunk(clicks, CLICK_BATCH_SIZE)) {
  await db.click.createMany({ data: batch })
}

for (const { scopes, domainId, lastUsedAt, ...key } of [
  {
    ownerId: ada.id,
    name: "Website build",
    scopes: ["links:read", "links:write", "tags:read"],
    createdAt: new Date(Date.now() - 96 * DAY_MS),
  },
  {
    ownerId: demo.id,
    name: "Newsletter automation",
    lastUsedAt: new Date(Date.now() - 3 * HOUR_MS),
    scopes: ["links:read", "links:write", "tags:read", "tags:write"],
    createdAt: new Date(Date.now() - 58 * DAY_MS),
  },
  {
    ownerId: priya.id,
    domainId: domains.product.id,
    name: "Docs dashboard, read only",
    scopes: ["links:read"],
    createdAt: new Date(Date.now() - 23 * DAY_MS),
  },
]) {
  const { hashedKey, prefix } = generateApiKey()
  await db.credential.create({
    data: {
      ...key,
      apiKey: { create: { hashedKey, prefix, lastUsedAt } },
      grants: { create: { workspaceId: DEMO_WORKSPACE_ID, scopes, domainId } },
    },
  })
}

console.log(`Seeded ${LINKS.length} links and ${clicks.length} clicks across ${DAYS} days.`)
console.log(`Sign in: demo@example.com / ${PASSWORD}`)
console.log("Also: ada@example.com, bo@example.com and priya@example.com, with the same password.")
process.exit(0)
