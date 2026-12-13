# Univer Purchasing Workbench

[![Application checks](https://github.com/shun00200/univer-purchasing-workbench/actions/workflows/ci.yml/badge.svg)](https://github.com/shun00200/univer-purchasing-workbench/actions/workflows/ci.yml)

A local purchasing comparison app built with **Univer Sheets, Vite, Node.js and SQLite**. Compare supplier prices, lot sizes, delivery dates and shipping conditions, then save purchasing proposals and export confirmed proposals as CSV.

Self-directed portfolio project with fictional products and suppliers. The UI is Japanese. This is a purchasing planning tool; stock balances and inventory movements are outside its scope.

## Run

Use Node.js 22.13 or later (CI uses 22.22.3). From this repository root:

```sh
npm ci
npm start
```

Open [the local application](http://127.0.0.1:4317). Stop with Ctrl+C. The server accepts loopback connections only. `npm start` builds the frontend first; `npm run build` creates `dist/` without starting the server.

Application data lives in ignored `data/workbench.sqlite`. To change the port, use `PORT=4318 npm start`. Back up the entire `data/` directory with the app stopped. Dependencies require an initial internet connection; frontend assets are bundled locally.

## Features

- Compare six fictional products across three suppliers, with lot rounding, surplus, shipping and delivery checks.
- Edit a Univer spreadsheet, add analysis columns and enter formulas directly into cells.
- Save working data, analysis formulas and independent proposal snapshots in SQLite.
- Filter, compare, confirm and delete saved proposals. Confirmation requires complete valid conditions and a selection reason.
- Download supplier CSV files from confirmed proposals.

No authentication, collaborative editing, actual ordering or automatic supplier optimization is implemented. This demo is intended for local use on one computer.

## Quality checks

```sh
npm test
npm run check:public
```

Domain and HTTP API tests live here. **Eight browser E2E cases live in the separate [Playwright QA Automation repository](https://github.com/shun00200/playwright-qa-automation)**. Application CI also runs that suite against the current application checkout, using a pinned QA revision.

- [Architecture](architecture.md)
- [Japanese usage guide](docs/usage-ja.md)
- [QA test cases and independently calculated expectations](https://github.com/shun00200/playwright-qa-automation/blob/main/specs/purchasing.md)
- [GitHub Actions](.github/workflows/ci.yml) and [pinned QA revision](qa-suite.json)

Only reviewed source files are published. Databases, credentials, generated reports and local recordings are excluded. See [MIT license](LICENSE) and [dependency notices](THIRD_PARTY_NOTICES.md).
