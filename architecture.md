# Architecture

```mermaid
flowchart LR
  Browser[Browser: Univer spreadsheet + controls] -->|HTTP / JSON| Server[Node.js HTTP server: loopback only]
  Server --> Domain[Purchasing validation and calculations]
  Server --> DB[(Local SQLite)]
  Server --> Static[Vite output: dist]
  QA[Separate Playwright QA repository] -->|Browser and real API| Server
```

Vite follows imports from `index.html` and bundles `src/` and its dependencies into `dist/`. Node serves that output and implements the API in `server.mjs`; shared calculation rules live in `shared/domain.mjs`. The server recalculates purchasing totals rather than trusting spreadsheet analysis formulas.

The QA repository fetches this application at a pinned commit, builds it, then starts a fresh server and SQLite database for each case. Application CI checks out a pinned QA commit and tests the current app revision. No application source is duplicated in the QA repository.
