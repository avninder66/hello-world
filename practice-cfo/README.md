# Practice CFO

A read-only finance dashboard on top of Xero, for an accountancy practice and its clients.

- **Clients:** every client's cash, forecast low point, overdue debt and alerts, most urgent first
- **Cash forecast:** 13 weeks, with live what-if sliders and every assumption listed
- **Alerts:** cash, late payers, VAT and corporation tax dates, plus practice-only bookkeeping checks (miscoding, duplicates, suspense, unallocated receipts, control account differences)
- **Ask:** plain-English questions answered by Claude from the Xero figures, showing which figures it used
- **Board packs:** monthly pack with editable commentary, published to the client and saved as PDF from the browser
- **Combined:** adds up several businesses (no intercompany elimination)

## Run it

Needs Node 22.13 or later.

```
cp .env.example .env     # fill in ADMIN_EMAIL, ADMIN_PASSWORD, ENCRYPTION_KEY
npm install
npm run build && npm start
```

It starts with four invented clients. Remove them on the Practice page.

## Connect Xero

1. At developer.xero.com create a **Web app** with redirect URI `<APP_URL>/api/xero/callback`.
2. Put its client ID and secret in `.env` and restart.
3. On the Practice page choose **Connect Xero organisations**.

Clients refresh daily. Xero's plans limit how many organisations an app may connect, so check the current limits first. One sync makes about 16 requests, more for large ledgers.

## Connect Claude

Set `ANTHROPIC_API_KEY`. The default model is `claude-opus-5-6`, which requires 30-day data retention at Anthropic; `CLAUDE_MODEL` changes it. Asking a question sends the figures needed to answer it to Anthropic, including customer and supplier names.

## Who sees what

| Role | Sees |
|---|---|
| Administrator | Every client, people, connections, activity log |
| Staff | Clients assigned to them |
| Client | Their own businesses, without bookkeeping alerts, and published packs only |

`requireClient` in `src/lib/auth.ts` is the single check for client data. The AI's tools take no client ID, so a question cannot reach another client.

## Hosting

Use one always-on server or container with a persistent disk, over HTTPS (a `Dockerfile` is included). The database is a single SQLite file at `DATABASE_PATH`, so do not run several copies at once or use serverless hosting. Back up that file. Xero tokens in it are encrypted with `ENCRYPTION_KEY`; the figures themselves are not, so use an encrypted disk.

## Before real client data goes in

- Add two-step sign-in. It is not built yet.
- Compare one client's figures with Xero's own reports after the first live sync.
- Check the VAT quarter in each client's settings.
- Cover the use of Xero and Anthropic in your engagement terms and privacy notice.

## Tests

`npm test` and `npm run typecheck`
