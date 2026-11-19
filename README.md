# Wend

Wend is an open source link shortener. Self-hosting is the first-class option: one Docker container plus Postgres. A paid cloud version will run the same code.

One workspace can hold many custom domains, each with its own root and 404 URLs. Every link counts its clicks by country, device, browser and referrer, and Wend never stores a raw IP address. You can bring your links and their click totals from Dub.

## Docs

- [Self-hosting](docs/self-hosting.md)
- [Custom domains](docs/custom-domains.md)
- [Importing from Dub](docs/importing-from-dub.md)
- [Design](docs/plans/2026-11-06-wend-design.md)

## The name

To wend is to travel your own way, as in "wend your way home". That's what a redirect does: a short link sends each visitor on to where they're going.

The word comes from Old English *wendan*, "to turn" or "to go". Its old past tense was *went*, which English later lent to *go*.

## License

Wend is licensed under the [GNU Affero General Public License v3.0](LICENSE). If you run a modified version as a network service, you must offer its source to the people who use it.
