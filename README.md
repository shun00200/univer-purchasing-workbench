# Univer Purchasing Workbench

[![Application checks](https://github.com/shun00200/univer-purchasing-workbench/actions/workflows/ci.yml/badge.svg)](https://github.com/shun00200/univer-purchasing-workbench/actions/workflows/ci.yml)

A local purchasing comparison app built with **Univer Sheets, Vite, Node.js and SQLite**. Compare supplier prices, lot sizes, delivery dates and shipping conditions, then save purchasing proposals and export confirmed proposals as CSV.

![Purchasing plan with supplier conditions, a ROUND formula and calculated gross profit](docs/media/purchasing-plan.png)

*Latest local UI preview, captured 2026-12-15 with fictional demo data. The public source currently uses the earlier navigation layout.*

**Edit visually or automate from the terminal.** Use spreadsheet cells and formulas in the browser, or update the same purchasing data through the local HTTP API with `curl` and scripts.

Self-directed portfolio project with fictional products and suppliers. The UI is Japanese. This is a purchasing planning tool; stock balances and inventory movements are outside its scope.

## Run

From this repository root:

```sh
npm ci
npm start
```

Open [the local application](http://127.0.0.1:4317). Stop with Ctrl+C. The server accepts loopback connections only. `npm start` builds the frontend first; `npm run build` creates `dist/` without starting the server.

Application data lives in ignored `data/workbench.sqlite`. To change the port, use `PORT=4318 npm start`. Back up the entire `data/` directory with the app stopped. Dependencies require an initial internet connection; frontend assets are bundled locally.

## Edit in the browser or from the terminal

| Browser UI | Terminal / HTTP API |
| --- | --- |
| Edit quantities, supplier conditions and spreadsheet formulas. | Read and update the same workspace with `curl` or a script. |
| Add analysis columns and save proposals interactively. | Automate data updates and proposal creation through the API. |

Both paths save to the same SQLite database. Reload the browser after an API update to see it in the sheet. Univer evaluates analysis formulas in the browser when the workbook loads.

[Try a terminal update](docs/api.md) · [UI usage guide](docs/usage-ja.md)

<details>
<summary>Example: calculate estimated gross profit with ROUND</summary>

The screenshot above selects M2, showing its formula in the formula bar and the calculated result in the cell.

```excel
=ROUND((L2-F2)*H2,0)
```

A selling price of JPY 1,000 (L2), purchase price of JPY 580 (F2), and order quantity of 24 (H2) produce estimated gross profit of **JPY 10,080**, rounded to whole yen. This assumes the entire order quantity is sold and excludes shipping. The six product rows use the same calculation. Inputs and formulas can be saved and restored with the workspace.

</details>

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

Domain and HTTP API tests live here. **Eight browser E2E cases live in the separate [Playwright QA Automation repository](https://github.com/shun00200/playwright-qa-automation)**. Application CI also runs that suite against the application being changed.

- [Architecture](architecture.md)
- [Japanese usage guide](docs/usage-ja.md)
- [QA test cases and independently calculated expectations](https://github.com/shun00200/playwright-qa-automation/blob/main/specs/purchasing.md)
- [GitHub Actions](.github/workflows/ci.yml)

Only reviewed source files are published. Databases, credentials, generated reports and local recordings are excluded. See [MIT license](LICENSE) and [dependency notices](THIRD_PARTY_NOTICES.md).
