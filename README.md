# StockBoard

React and Vite serve a static dashboard. Supabase Auth verifies email links and PostgreSQL row-level security isolates holdings by owner. The browser sends only symbols to a public Supabase Edge Function. It computes valuations, history, the simulated risk/return cloud and allocation recommendations locally. No Render process or Python runtime is required.

## Development

Use Node 24 and npm in `User_Interface`. Run `npm ci`, copy `.env.example` to `.env.local`, then set the project URL and **publishable** key. Never put a service-role key, database URL or private provider credential in Vite variables. Start with `npm run dev`. The default base path is `/`. Set `VITE_BASE_PATH` for a subdirectory.

For offline checks with synthetic quotes and mocked Auth sessions, no project credentials are needed.

```sh
cd User_Interface
npm ci
npm run lint
npm test
npm run build
npx playwright install chromium
npm run test:browser
```

Alternatively set CHROMIUM_PATH to an installed Chromium executable. Use Deno 2 from the repo root for `deno check supabase/functions/market-data/index.ts`. The tests compare return, volatility and Sharpe against the former Python implementation on fixed data. The browser suite exercises workers, guest persistence, account import, missing prices, currency switching and mobile layout. Mocked sessions do not exercise email delivery or hosted authorization.

## Staging and cutover

1. Back up the database. Start with a separate Supabase staging project. Review `supabase/migrations` and apply the holdings migration. It leaves any legacy users and stocks untouched. Run `supabase/tests.sql` as an administrator in an isolated test database with Supabase Auth. Its test records roll back. Verify both allowed and denied operations with two real accounts before launch.
2. Enable email sign-in, configure SMTP and restrict Supabase Site URL and redirect URLs to the intended frontend paths. Set the function secret DASHBOARD_ORIGIN to the exact browser origin including scheme and port. Prefer separate local and production projects. The updated function also accepts comma-separated trusted origins. Deploy `supabase functions deploy market-data` against the intended project using the supplied config.
3. Configure the static host with root `User_Interface`, build command `npm run build`, output `dist` and the two public Supabase variables. Register the same URL in Auth. Rebuild after changing frontend configuration. No VITE_API_BASE_URL is used.
4. Verify the live provider from the deployed function. Check AAPL, a supported CAD listing, CAD=X, a missing ticker, an exchange holiday, and a split against independent price data. Confirm adjusted history, prior close, timestamps, FX direction, guest reload, account sign-out, concurrent adds, deletion and isolation. Test quota and failure handling before opening access.
5. Freeze legacy writes for the final copy. The old username is not proof of ownership. Verify each legacy owner independently and map their numeric ID to an authenticated UUID. Run the reviewed import below once per mapping, reconcile counts and shares, and keep unresolved accounts private. Disable the old API and revoke public access to legacy tables after validating dependencies. Rotate any database credential previously committed to Git and review access logs. Removing files from this branch leaves earlier commits intact.
6. Keep backups and a staging export of the prior deployment. For rollback, pause writes, export new holdings and reconcile changes before restoring an earlier release. Do not expose username-only access to private data.

### Troubleshoot the Vercel deployment

Check that Vercel's VITE_SUPABASE_URL and publishable key belong to the project being edited. Redeploy the frontend after changing build variables.

- In Supabase Edge Functions secrets set `DASHBOARD_ORIGIN=https://portfolio-metrics-analyzer.vercel.app` (no trailing slash). This single value also works with the original handler. Deploy the updated function before using multiple origins. A localhost-only value blocks every production quote before the ticker is read.
- Under Authentication → URL Configuration add `https://portfolio-metrics-analyzer.vercel.app/` to Redirect URLs. For a dedicated project set Site URL to that URL too. For a shared project preserve the other site's default and allow the dashboard explicitly. Include the deployed base path if using VITE_BASE_PATH.
- Check both Magic Link and Confirm signup templates. The standard confirmation link uses `{{ .ConfirmationURL }}`. A hard-coded site link or `{{ .SiteURL }}` alone bypasses the requested destination. Request a fresh email and inspect the OTP request's `redirect_to` in DevTools. If it is correct but the browser lands elsewhere, check the allowlist, template and any downstream redirects. Keep emailed tokens private.

Verify CORS using the public project URL in VITE_SUPABASE_URL. Expect HTTP 204 and an Access-Control-Allow-Origin equal to the Vercel origin. Then refresh a ticker and inspect the POST separately for provider errors.

```sh
curl -i -X OPTIONS "$VITE_SUPABASE_URL/functions/v1/market-data" \
  -H 'Origin: https://portfolio-metrics-analyzer.vercel.app' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: authorization,apikey,content-type,x-client-info'
```

### Example legacy import

Run only as a trusted database operator after verifying both IDs. Bind parameters through a SQL client. A conflicting position aborts the import for manual reconciliation. Do not silently overwrite or sum previously migrated shares.

```sql
begin;
insert into public.holdings (owner_id, ticker, broker, shares)
select :verified_uuid, upper(trim(ticker)), trim(broker), shares::numeric
from public.stocks where user_id = :verified_legacy_id;
-- Compare rows and share totals with the original before committing.
commit;
```

## Data and security boundaries

- Guests keep holdings in localStorage on the current device. Signing in never automatically uploads guest data. Explicit import adds shares by symbol and broker in a single transaction, then clears local positions. If a request times out, verify account contents before retrying. Clear guest data and browser caches on shared devices.
- IndexedDB stores per-symbol quotes and one year of adjusted prices. Cache freshness is two minutes in the browser and separately in each edge instance. Refresh bypasses browser cache. The oldest market timestamp is shown. Missing quotes suppress portfolio totals and simulations. USD and CAD listings are supported. CAD display uses the latest conversion rate across the chart. Underlying CAD histories use historical FX. Daily change is the USD change translated at the displayed rate.
- The anonymous function validates symbols and limits upstream calls per instance. CORS is not authentication. Set project-wide request budgets, monitoring and abuse protection before public traffic. The unofficial Yahoo chart endpoint may be unavailable, delayed or restricted. Confirm licensing for the intended audience or replace the adapter with a permitted feed before distributing data.
- Historical values assume today's quantities. Series are forward-filled after their first price and restricted to overlapping history. Models use annualized mean log returns, sample covariance, 252 sessions and a 2% risk-free rate. Estimates are illustrative, exclude costs and taxes and may be unreliable with short history.
- The worker evaluates 20,000 seeded long-only samples, displaying a subset for chart performance. Tight caps use interpolation toward equal weight after bounded rejection sampling. A cap of 1/N admits only equal weights. The minimum-volatility, maximum-Sharpe, target-return and risk-preset selections are simulated estimates, not guaranteed optima. The conservative preset minimizes volatility among the top 30% by Sharpe. Balanced and aggressive target 18–25% and 25–35% volatility. Results need not match individual random draws in the Python version.

### Diagnosing a failed quote

On HTTP localhost, the Vite development server retries a Supabase 502 or 504 through a local, loopback-only handler. It sends only the ticker to Yahoo via the same chart adapter. It skips explicit upstream 401, 403 and 429 responses. The dashboard labels locally recovered data. Both paths depend on Yahoo. The local retry is absent from static production builds.

Redeploy with `npx supabase functions deploy market-data` from the linked repository root to enable structured errors. In the function logs, NETWORK and PROVIDER_TIMEOUT indicate transport failures. PROVIDER_HTTP includes the upstream HTTP status. INVALID_JSON, MISSING_CHART and INVALID_CHART indicate unusable responses. A legacy empty 502 cannot identify which occurred. Avoid logging credentials or response bodies.
