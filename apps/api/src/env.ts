import { createEnv } from "@t3-oss/env-core"
import { z } from "zod"
import { countryEnv } from "./country-env"
import { parseHostname } from "./lib/hostname"
import { SIGN_UP_MODES } from "./lib/sign-up"

// A comma-separated list. Unset or empty means no entries.
const list = z
  .string()
  .optional()
  .transform(value =>
    (value ?? "")
      .split(",")
      .map(entry => entry.trim())
      .filter(Boolean),
  )

// A comma-separated list of hostnames, stored the way the database compares them.
const hostnameList = list.transform((entries, context) =>
  entries.map(entry => {
    const hostname = parseHostname(entry)

    if (!hostname) {
      context.addIssue({
        code: "custom",
        message: `${entry} is not a hostname, such as slype.link.`,
      })
    }

    return hostname ?? entry
  }),
)

/**
 * The server's settings, checked once at boot. Only the app's own secrets are required: every
 * integration is optional, and a missing one turns its feature off rather than stopping the boot.
 */
export const env = createEnv({
  extends: [countryEnv],
  server: {
    // Left unconstrained, so an install that names its own stage still boots.
    NODE_ENV: z.string().default("development"),
    // The default dev port. A second checkout sets another one to run beside the first.
    API_PORT: z.coerce.number().int().positive().default(6771),
    BETTER_AUTH_SECRET: z.string({
      error: "BETTER_AUTH_SECRET is not set. Generate one with `openssl rand -base64 32`.",
    }),
    BETTER_AUTH_URL: z.url({
      protocol: /^https?$/,
      hostname: /^[^.\s][^\s]*$/,
      error: issue =>
        issue.input === undefined
          ? "BETTER_AUTH_URL is not set. Use the address the dashboard is served from."
          : "BETTER_AUTH_URL must be a full URL, such as https://links.example.com.",
    }),
    // Proxy IPs or CIDR ranges, and `cloudflare` to trust `cf-connecting-ip` from Cloudflare.
    // Empty means clients reach the app directly.
    TRUSTED_PROXIES: list,
    // The built dashboard's folder. The image sets it. In development Vite serves the dashboard.
    DASHBOARD_PATH: z.string().optional(),
    // Who may create an account. `invite` needs an invite link, except for the instance's first user.
    SIGN_UP: z.enum(SIGN_UP_MODES).default("open"),
    // Hostnames every workspace can create links on, such as `slype.link`. At boot the server makes
    // each one a verified shared domain. The operator points it at the server, or at the Worker in
    // the cloud. Unset, nothing changes.
    SHARED_DOMAINS: hostnameList,
    // Cloudflare for SaaS, for the cloud instance. Without all three, custom domains use Caddy.
    CLOUDFLARE_SAAS_API_TOKEN: z.string().optional(),
    CLOUDFLARE_SAAS_ZONE_ID: z.string().optional(),
    CLOUDFLARE_SAAS_CNAME_TARGET: z.string().optional(),
    // The cloud version only. The shared secret the Worker in `apps/edge` sends to `/api/edge/*`.
    // Unset, those routes answer 404.
    EDGE_API_SECRET: z
      .string()
      .min(32, "EDGE_API_SECRET must be at least 32 characters. Use `openssl rand -base64 32`.")
      .optional(),
    // The cloud version only. With all three set, the app copies link and domain changes to the
    // Worker's KV namespace. A token needs the "Workers KV Storage: Edit" permission.
    CLOUDFLARE_KV_ACCOUNT_ID: z.string().optional(),
    CLOUDFLARE_KV_API_TOKEN: z.string().optional(),
    CLOUDFLARE_KV_NAMESPACE_ID: z.string().optional(),
    // The Highseat site id and its site secret, for product analytics in the dashboard. Tracking is
    // off unless both are set and `NODE_ENV` is `production`.
    HIGHSEAT_SITE: z.string().optional(),
    HIGHSEAT_SECRET: z.string().optional(),
    // The commit the image was built from, which `/api/health` reports. The image sets it from the
    // `REVISION` build argument, so CI can tell when a deploy runs the new build.
    REVISION: z.string().optional(),
    // The release version, such as 0.2.0. The release image sets it from the `VERSION` build
    // argument. Without it, as in development and in `main` builds, the update check is off.
    VERSION: z.string().optional(),
    // `off` stops the weekly update check, which sends slype.io a random install id and `VERSION`.
    SLYPE_UPDATE_CHECK: z.enum(["on", "off"]).default("on"),
    // The cross-tool opt-out (https://consoledonottrack.com). `1` or `true` stops the update check too.
    DO_NOT_TRACK: z.string().optional(),
  },
  runtimeEnv: process.env,
  emptyStringAsUndefined: true,
})

export const IS_PRODUCTION = env.NODE_ENV === "production"

/** The running release while the update check is on, or undefined when it is off. */
export const UPDATE_CHECK_VERSION =
  env.SLYPE_UPDATE_CHECK === "on" && !["1", "true"].includes(env.DO_NOT_TRACK ?? "")
    ? env.VERSION
    : undefined
