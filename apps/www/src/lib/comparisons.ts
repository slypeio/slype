import type { COMPARISONS } from "~/lib/links"

interface Comparison {
  summary: string
  rows: [feature: string, slype: string, competitor: string][]
  chooseSlype: string
  chooseCompetitor: string
  migration: string[]
  reviewed: string
  sources: [label: string, url: string][]
}

type Slug = (typeof COMPARISONS)[number]["slug"]

export const COMPARISON_DETAILS: Record<Slug, Comparison> = {
  dub: {
    summary:
      "You can self-host both link shorteners. Slype keeps links and clicks in Postgres. Dub also tracks sales and runs affiliate programs.",
    rows: [
      [
        "Self-hosting",
        "One Docker container and Postgres",
        "MySQL, Upstash Redis and Tinybird, among other services",
      ],
      ["Click storage", "Postgres", "Tinybird"],
      ["Custom domains", "Yes", "Yes"],
      ["Conversion tracking", "No", "Yes"],
      ["Affiliate programs", "No", "Yes"],
    ],
    chooseSlype:
      "You want to see which links people click and where they come from. You can back up your links and click history together in one Postgres database.",
    chooseCompetitor:
      "You need to know which clicks turn into sales. Dub can credit a purchase to a partner and track the commission you owe.",
    migration: [
      "Preview the import with a read-only Dub key. The report flags links that need attention, including those with passwords or expiry dates.",
      "Import your own domains, tags, links and lifetime click totals. The totals have no dates, so they won’t appear in daily charts. Links on domains Dub owns stay with Dub.",
      "Verify each domain in Slype and check the imported destinations before you point traffic at your server.",
    ],
    reviewed: "2026-12-16",
    sources: [
      ["Dub self-hosting guide", "https://dub.co/docs/self-hosting"],
      ["Dub features", "https://dub.co/"],
      ["Dub Partners", "https://dub.co/partners"],
    ],
  },
  bitly: {
    summary:
      "Slype lets you keep links and click history on your server. Bitly hosts your links and lets you build landing pages and QR codes alongside them.",
    rows: [
      ["Hosting", "Your server", "Bitly"],
      ["Short domains", "Your own domains", "bit.ly or a custom domain on eligible plans"],
      ["New links per month", "No plan limit", "Depends on the plan"],
      ["Click history", "In your Postgres database", "History varies by plan"],
      ["QR code generator", "No", "Yes"],
      ["Landing page builder", "No", "Yes"],
    ],
    chooseSlype:
      "You want to store click history on your own server. You decide how long to keep the data and who can access the backups.",
    chooseCompetitor:
      "You run print campaigns and need a place to send visitors. Bitly lets you build a landing page, print a QR code for it and track scans in the same account.",
    migration: [
      "If your Bitly plan includes exports, download your links from the Links page. Keep a copy of the report for historical stats.",
      "Check the domain on each printed QR code. A code that points to bit.ly still depends on Bitly. You can keep a code that points to a domain you control if you recreate the same path.",
    ],
    reviewed: "2026-12-16",
    sources: [
      ["Bitly features by plan", "https://bitly.com/pages/pricing/"],
      [
        "Bitly link exports",
        "https://support.bitly.com/hc/en-us/articles/115000268051-How-do-I-export-all-data-from-the-Links-page",
      ],
    ],
  },
  tly: {
    summary:
      "Self-host Slype to create links without a monthly quota. T.LY runs the service for you and includes tools for QR codes and link-in-bio pages.",
    rows: [
      ["Hosting", "Your server", "T.LY"],
      ["New links per month", "No plan limit", "Depends on the plan"],
      ["Custom domains", "No plan limit", "Included on paid plans"],
      ["API access", "Included", "Included on paid plans"],
      ["Browser extensions", "No", "Yes"],
      ["QR code generator", "No", "Yes"],
    ],
    chooseSlype:
      "Your app creates a short link for every order or message. With Slype, your server capacity determines how many links you can create each month.",
    chooseCompetitor:
      "You shorten links as you browse or share several destinations from one social profile. T.LY has browser extensions and a page builder called OneLinks.",
    migration: [
      "Separate links on t.ly from links on your own domains. Leave t.ly links with T.LY and update the places where you share them if you want to switch domains.",
      "Check for OneLinks pages. Each Slype link sends visitors to one destination, so you’ll need a page of your own to keep a list of links.",
    ],
    reviewed: "2026-12-16",
    sources: [["T.LY features and plans", "https://t.ly/"]],
  },
  rebrandly: {
    summary:
      "Self-hosted Slype has no plan limit on custom domains. Rebrandly lets you buy domains and manage branded links in the same account.",
    rows: [
      ["Hosting", "Your server", "Rebrandly"],
      ["Custom domains", "No plan limit", "Depends on the plan"],
      ["Domain registration", "Use your own registrar", "Buy through Rebrandly or bring your own"],
      ["Workspaces", "No plan limit", "Depends on the plan"],
      ["Traffic routing", "One destination per link", "Dynamic routing on select plans"],
    ],
    chooseSlype:
      "You manage several brands and already own their domains. You can give each team a workspace and set a different home page and error page for every domain.",
    chooseCompetitor:
      "You’d like one provider to handle registration and setup for new domains. Rebrandly also lets you send visitors to different destinations from one link.",
    migration: [
      "Group links by domain. If you bought a domain through Rebrandly, confirm you can change its DNS records before moving any links.",
      "Use Rebrandly’s API to export links. Check which ones use routing rules and pick a single destination for each link you move.",
    ],
    reviewed: "2026-12-16",
    sources: [
      ["Rebrandly features by plan", "https://www.rebrandly.com/pricing"],
      [
        "Rebrandly domain setup",
        "https://support.rebrandly.com/en/articles/469568-how-do-i-get-a-custom-domain",
      ],
      [
        "Rebrandly link exports",
        "https://support.rebrandly.com/en/articles/469598-can-i-move-my-links-to-a-new-domain",
      ],
    ],
  },
  tinyurl: {
    summary:
      "TinyURL lets you shorten a link without signing up. Slype gives your team a shared workspace and keeps click stats on your server.",
    rows: [
      ["Hosting", "Your server", "TinyURL"],
      ["First link", "Set up Slype and sign in", "No account needed"],
      ["Short domains", "Your own domains", "tinyurl.com or a branded domain on paid plans"],
      ["Edit a destination", "Included", "Requires a paid account"],
      ["Domain registration", "Use your own registrar", "Buy through TinyURL or bring your own"],
    ],
    chooseSlype:
      "You publish links that colleagues need to update later. Invite them to the workspace so they can edit destinations and check clicks by country, device, browser and referrer.",
    chooseCompetitor:
      "You have one long address to share and want a short link right away. You can use tinyurl.com without setting up a domain or running a server.",
    migration: [
      "If you made links without an account, open TinyURL in the same browser on the same device. Save your recent links and destinations before clearing browser data.",
      "Links on tinyurl.com stay with TinyURL. To replace them, create links on your own domain and update the pages or messages you can still edit.",
    ],
    reviewed: "2026-12-16",
    sources: [
      [
        "TinyURL links without an account",
        "https://tinyurl.com/blog/i-created-tinyurl-link-without-account-how-edit-delete/",
      ],
      ["TinyURL branded domains", "https://tinyurl.com/blog/what-is-branded-domain/"],
    ],
  },
}
