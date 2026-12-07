# Security policy

## Report a vulnerability

Report it privately through GitHub: open the repo's [Security tab](https://github.com/slypeio/slype/security) and choose "Report a vulnerability", or go straight to the [report form](https://github.com/slypeio/slype/security/advisories/new). Only the maintainers can read it.

Don't open a public issue, discussion or pull request for a vulnerability.

Include what you can of the following:

- The affected part, such as the redirect handler, auth, the REST API or the Docker image
- The version or commit, and whether you found it on a self-hosted install or on Slype Cloud
- Steps to reproduce it, or a proof of concept
- What an attacker gains

You'll get a reply within 3 working days. Once a fix ships, the advisory is published with credit to you, unless you'd rather stay anonymous.

## Supported versions

Fixes ship in the newest release and in `ghcr.io/slypeio/slype:latest`, which follows `main`. Older releases get no fixes, so upgrade to the newest one, as [self-hosting](docs/self-hosting.md#migrations-and-upgrades) explains. The [releases page](https://github.com/slypeio/slype/releases) lists every version.

## In scope

Problems in this repo's code and in the published image. Examples for a link shortener:

- Reading or changing another workspace's links, domains, stats or API keys
- Taking over a domain that another workspace has verified
- Getting a certificate issued for a hostname that isn't verified
- Bypassing sign-in, the invite rules or an API key's scopes
- Server-side request forgery, such as making the server fetch an internal address
- Storing or leaking a visitor's raw IP address

## Out of scope

- A short link that points at a malicious site. That is abuse, not a vulnerability. On a self-hosted install, report it to whoever runs that install.
- Missing security headers or best practices with no working attack
- Denial of service through request volume
- Problems in a self-hosted install caused by its own configuration, such as a missing `TRUSTED_PROXIES` behind a proxy
