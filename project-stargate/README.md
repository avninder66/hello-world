# Project Stargate

A read-only finance dashboard on top of Xero, for an accountancy practice and its clients: client list, 13-week cash forecast with what-ifs, alerts, plain-English questions answered by Claude, board packs, and a combined view.

| Part | Where | What it does |
|---|---|---|
| `web/` | GoDaddy (any plain web hosting) | The screens. Static files, no secrets |
| `supabase/functions/api/` | Supabase Edge Function | Checks every request, talks to Xero and Claude |
| `supabase/migrations/` | Supabase Postgres | Tables, daily sync schedule, generated keys |
| `supabase/functions/_shared/` | Both | Finance calculations |

## Put the screens on GoDaddy

`npm install && npm run build`, then upload everything inside `web/dist` (including the hidden `.htaccess`) to the folder for the site, such as `public_html/cfo`. It works in any folder on any domain.

The address must match `app_url`, or the browser will be refused. To change it, run this in the Supabase SQL editor:

```sql
update stargate.config set value = 'https://example.co.uk/cfo' where key = 'app_url';
```

## Supabase settings

- **Authentication:** switch off "Allow new users to sign up". People join by invite link only. A stranger who signed up would still see nothing.
- **Edge Function secrets:** `XERO_CLIENT_ID`, `XERO_CLIENT_SECRET`, `ANTHROPIC_API_KEY`. Optional: `CLAUDE_MODEL`, `XERO_SCOPES`.
- **Vault:** `stargate_token_key` encrypts the Xero tokens and `stargate_cron_secret` protects the scheduler. The migration generates both. If the first is lost, reconnect Xero.

## Connect Xero

Create a **Web app** at developer.xero.com with the redirect address shown on the Practice page, save its keys as above, then choose **Connect Xero organisations**. Clients refresh daily. Xero limits how many organisations an app may connect, so check the current plans.

## Who sees what

| Role | Sees |
|---|---|
| Administrator | Every client, people, connections, activity log |
| Staff | Clients assigned to them |
| Client | Their own businesses, without bookkeeping alerts, and published packs only |

`requireClient` in `api/auth.ts` is the single check for client data. The tables sit in a private schema that the browser cannot query. Everyone must use an authenticator app, and sessions end after 12 hours. The AI's tools take no client ID, so a question cannot reach another client.

A new sign-in link resets someone's password and authenticator app. If the only administrator is locked out, run this in the SQL editor with a long random token of your own, then open `<app_url>/#/invite/<token>`:

```sql
insert into stargate.invites select encode(extensions.digest('<token>', 'sha256'), 'hex'), id, now() + interval '1 day' from stargate.people where role = 'admin' order by id limit 1;
```

## Before real client data goes in

- Compare one client's figures with Xero's own reports after the first live sync.
- Check the VAT quarter in each client's settings.
- Cover the use of Xero, Supabase and Anthropic in your engagement terms and privacy notice. Questions send the figures needed, including customer and supplier names, to Anthropic. The default Claude model requires 30-day data retention there.

## Limits

One sync has about six minutes and two seconds of processor time, which is Supabase's cap. A very large ledger could exceed that; the client page then says the sync did not finish and keeps the older figures.

## Tests

`npm test`, `npm run typecheck`, and `npm run test:api` with `SUPABASE_DB_URL` pointing at an empty local Postgres database.
