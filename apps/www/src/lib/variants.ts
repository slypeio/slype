import { MERGE_CONFIG } from "@underpin/ui/variants"
import { createCn } from "cn/config"
import { createTV } from "tailwind-variants/config"

/**
 * The `text-site-*` sizes in `styles.css`. Without them both merges read `text-site-label` as a
 * colour and drop it next to `text-ink`. A new size goes in both places, and a test checks that
 * the two lists match.
 */
export const SITE_TEXT_SIZES = [
  "site-display",
  "site-display-mobile",
  "site-heading",
  "site-heading-mobile",
  "site-subheading",
  "site-title",
  "site-title-small",
  "site-lead",
  "site-lead-section",
  "site-prose",
  "site-body",
  "site-body-card",
  "site-note",
  "site-small",
  "site-label",
  "site-button",
  "site-button-large",
  "site-caption",
  "site-caption-strong",
  "site-code",
]

// The theme's own sizes, such as `text-2xs` in the dashboard mocks, stay known too.
const SITE_MERGE_CONFIG = {
  extend: { theme: { text: [...MERGE_CONFIG.extend.theme.text, ...SITE_TEXT_SIZES] } },
}

export const cn = createCn(SITE_MERGE_CONFIG)
export const variants = createTV({ twMergeConfig: SITE_MERGE_CONFIG })
export type { VariantProps } from "tailwind-variants"
