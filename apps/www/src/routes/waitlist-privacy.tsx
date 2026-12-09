import { createFileRoute } from "@tanstack/react-router"
import { WaitlistPrivacyPage } from "~/components/waitlist-privacy-page"
import { SITE_URL, WAITLIST_PRIVACY_PATH } from "~/lib/links"

export const Route = createFileRoute("/waitlist-privacy")({
  head: () => ({
    meta: [{ title: "Waitlist privacy · Slype" }],
    links: [{ rel: "canonical", href: `${SITE_URL}${WAITLIST_PRIVACY_PATH}` }],
  }),
  component: WaitlistPrivacyPage,
})
