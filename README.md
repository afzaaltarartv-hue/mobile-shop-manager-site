# Mobile Shop Manager

A cloud-based retail management system for a mobile phones and electronics shop. It is a mobile-first React PWA backed by Supabase (PostgreSQL, Auth, Realtime and Row Level Security). Every approved device works from the same database.

## Live app

- **URL:** <https://mobile-shop-manager-sjv0--preview.freemilk.app>
- **Cloud database:** Supabase project `mobile-shop-manager` (ref `qtenxkwiftqqotweijlb`, URL `https://qtenxkwiftqqotweijlb.supabase.co`), migrations `0001`–`0008` applied, Anonymous Sign-Ins enabled, email confirmation off for the internal owner account.
- **First unlock:** choose **Administrator**, enter the initial setup code `tarar1234`, then immediately choose your own private code. The initial code stops working after that.
- **Cashier devices:** tap **Continue as Cashier** on the shop phone, then approve the waiting device in **Employees & Devices** from the owner's device.
- The publishable Supabase URL and key are built into `src/lib/supabase.ts` as defaults, so the deployed app connects with no setup screen. `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and `VITE_ADMIN_EMAIL` still override them at build time.
- The live shop is clean: no demo products, sales or customers — only the owner account and the editable category/brand suggestions.

## Electronics Shop POS (standalone, GitHub Pages)

A second single-file POS lives in `public/pos/index.html` and is published by the same GitHub Pages build at:

- **https://afzaaltarartv-hue.github.io/mobile-shop-manager-site/pos/** (also reachable as `/pos/index.html`)

It is the compact English/Urdu "Al-Noor Electronics" POS. Its original Claude-hosted storage was replaced with the same Supabase cloud used by this app: migration `0008_pos_docs.sql` creates the `pos_docs` document table, intentionally open to the `anon` role (no login) so the page works in any browser with just the publishable key. Its records are kept separately from the shop manager's own tables.

## Flex Printing Shop POS (standalone, GitHub Pages)

The Urdu "Flex Printing Shop POS & Stock" app (v20.26) lives in `public/flex/index.html` and is published by the same GitHub Pages build at:

- **https://afzaaltarartv-hue.github.io/mobile-shop-manager-site/flex/** (also reachable as `/flex/index.html`)

It keeps the whole shop (stock, bills, customers, vendors, cash/bank, expenses and reports) in one JSON document and syncs it through the same Supabase cloud: collection `flex_docs`, document `state` in `pos_docs`, with the same publishable key and no login. Every device that opens the page loads the shared cloud copy, follows further changes in real time and keeps a local copy for offline use. Admin and Manager PINs are salted hashes stored in the shared state, so the same PINs work on every device.

## What is included

- **POS** — fast product search, cart, exact money arithmetic, split payments (Cash, Easypaisa, JazzCash, Bank transfer), discounts with per-cashier limits, customer credit, installment schedules and atomic sale posting.
- **Products & stock** — categories and brands, wholesale/selling prices, margins, low-stock thresholds, append-only stock movements, stock adjustments, supplier returns.
- **Check Price** — cashier view shows only retail price and stock; owner view adds wholesale cost, unit profit, margin and units sold.
- **Customer Khata** — simple udhaar and installment plans, automatic schedule generation, payment allocation, receipts, statements, overdue tracking and owner-only balance adjustments.
- **Vendor Khata & purchasing** — supplier payables, purchase invoices, FIFO payment allocation, supplier returns and vendor statements.
- **Sales history** — date presets, exact dates and custom ranges; bill detail, receipt reprint, CSV/Excel/print export and owner-approved full refunds.
- **Stock reports** — complete, single-item movement history, category, brand, low stock, out of stock, valuation and historical stock reconstruction for any date.
- **Cash closing** — opening cash, cash movement breakdown, digital receipts, counted cash, variance explanation; owner withdrawals/deposits.
- **Expenses & analytics** — expense records kept separate from gross profit; net profit only after recorded expenses; revenue, gross profit, net profit, cash collected and receivables are clearly separated.
- **Employees & devices** — individual cashier identities, per-device approval/revocation, payment-collection and discount permissions, activity summaries and audit log.
- **Backup/export** — complete JSON backup plus per-table CSV/JSON exports.
- **PWA** — installable on Android/iPhone, responsive layout, large touch targets, safe-area support and a network status indicator.

## Stack

| Layer | Choice |
| --- | --- |
| Frontend | React 18, TypeScript, Vite, Tailwind CSS |
| PWA | Web App Manifest + service worker (app-shell caching only; no Supabase responses cached) |
| Database | Supabase PostgreSQL with `numeric(14,2)` money, constraints, triggers and transactions |
| Identity | Supabase Auth password for owner; Supabase anonymous auth for approved cashier devices |
| Authorization | Row Level Security + `SECURITY DEFINER` RPCs with server-side role checks |
| Realtime | Supabase Realtime postgres changes + refresh-on-focus fallback |
| Hosting | Any static HTTPS host (FreeMilk preview, Cloudflare Pages, GitHub Pages, etc.) |

## Repository layout

```
src/                         React PWA
  components/                UI, layout, receipts, payment modal
  lib/                       Supabase connection, auth context, realtime hooks, formatting
  pages/                     All business modules
supabase/migrations/         Apply in numeric order
supabase/tests/              Auth stubs and end-to-end SQL tests
docs/                        Deployment, backup/restore, PWA and employee guides
.github/workflows/ci.yml     Frontend build + PostgreSQL 16 migration and test run
```

## Cloud setup from scratch (new project)

The live shop is already configured; follow these steps only if you move to a different Supabase project.

1. Create a free Supabase project.
2. In **Project Settings → API**, copy the Project URL and the **anon / publishable** key. Never put the `service_role` key in the frontend.
3. In the Supabase SQL Editor, run every file in `supabase/migrations/` in order (`0001` through `0008`). With the Supabase CLI, `supabase link` then `supabase db push` applies them too.
4. In **Authentication → Sign In / Providers**, enable **Anonymous Sign-Ins** for cashier devices and turn **Confirm email** off for the internal owner account.
5. Update the `DEFAULT_CLOUD` values in `src/lib/supabase.ts` (or set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_ADMIN_EMAIL` at build time) and publish.
6. On the first connection screen enter the Project URL, the anon/publishable key, and optionally the internal owner email (default `owner@shop.local`).
7. First-run setup asks for the owner's name and the initial setup code **`tarar1234`**. The code is sent directly to Supabase Auth, stored only as a password hash, and the app immediately forces the owner to choose a new private code. The old setup code then stops working.

The initial code is documented here for first installation only; it is not stored in the database or in frontend source. After the forced change, the owner changes the code from **Settings**. Recovery requires signing in to the shop's own Supabase dashboard (owner account only); see `docs/DEPLOYMENT.md`.

## Build and test

```bash
npm install
npm run build       # TypeScript check + production build
```

The database is tested in GitHub Actions on PostgreSQL 16: all migrations are applied, then `supabase/tests/shop_tests.sql` runs through products, sales, purchases, installments, vendor payables, historical reports, cash closing, device approval, cashier RLS restrictions and duplicate submission protection. See [docs/TESTING.md](docs/TESTING.md), which also records the live cloud verification and the defects found and fixed during it.

## Free-tier reality check

Free plans change; verify current limits on each provider's pricing page before relying on them.

- **Supabase Free** typically includes one project, a 500 MB database, limited monthly active users, egress/storage quotas and projects pausing after about a week of inactivity. When the database reaches its storage quota, writes fail; when egress is exhausted, requests may be restricted until the next cycle. The Free plan does **not** guarantee automatic backups or point-in-time recovery. Download a full JSON backup from **Settings** regularly.
- **The app imposes no product/transaction count limits of its own.** Practical limits are those of the chosen free hosting/database plan. Export and archive older data if the free database approaches its quota; upgrade the Supabase plan for more headroom.
- **Static hosting** (for example FreeMilk preview or Cloudflare Pages Free) has its own build/bandwidth quotas but serves the SPA cheaply. A static host cannot hold the database; Supabase remains the central cloud.
- No paid API is required. There are no barcode-scanner dependencies.

## Important operating notes

- The app requires an internet connection to finalize sales and payments. The UI blocks finalization while offline rather than risk double-selling; there is no offline sale queue.
- Receipts and reports use the browser's print dialog, where **Save as PDF** creates a PDF. Receipts can also be shared to WhatsApp and copied as text.
- Refunds are **full-bill refunds** for non-credit sales, approved by the owner. Stock is restored only when the owner explicitly marks the items sellable. Credit-bill refunds must first be settled through Customer Khata.
- Customer CNIC is stored in a separate owner-only table; cashiers never receive it.
- Historical sale prices and wholesale costs are snapshotted into `sale_items`; editing a product never rewrites past profit.

## Documentation

- [Deployment guide](docs/DEPLOYMENT.md)
- [Backup and restoration](docs/BACKUP_RESTORE.md)
- [Testing and QA](docs/TESTING.md)
- [PWA installation](docs/PWA_INSTALL.md)
- [Employees and devices](docs/EMPLOYEES_AND_DEVICES.md)
- [Architecture and accounting rules](docs/ARCHITECTURE.md)
