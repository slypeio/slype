# Slype

Slype is an open source link shortener. Self-hosting is the first-class option: one Docker container plus Postgres. A paid cloud version will run the same code.

One workspace can hold many custom domains, each with its own root and 404 URLs. Every link counts its clicks by country, device, browser and referrer, and Slype never stores a raw IP address. You can bring your links and their click totals from Dub.

## Docs

- [Self-hosting](docs/self-hosting.md)
- [Custom domains](docs/custom-domains.md)
- [Importing from Dub](docs/importing-from-dub.md)
- [Design](docs/plans/2026-11-06-slype-design.md)

## The name

A slype is a covered passage in a cathedral or abbey, often between the transept and the chapter house. Monks used it as a shortcut, which is what a short link is: a quick way through to where you're going.

The project was called Wend until November 2026.

## License

Slype is licensed under the [GNU Affero General Public License v3.0](LICENSE). If you run a modified version as a network service, you must offer its source to the people who use it.
