# Deployment Guide

## Live deployment (already configured)

A live cloud database and frontend have already been provisioned for this shop:

| Item | Value |
| --- | --- |
| Live app (FreeMilk preview) | <https://mobile-shop-manager-sjv0--preview.freemilk.app> |
| Supabase project | `mobile-shop-manager` (ref `qtenxkwiftqqotweijlb`) |
| Supabase URL | `https://qtenxkwiftqqotweijlb.supabase.co` |
| Publishable (browser) key | embedded as the built-in default in `src/lib/supabase.ts` |
| Owner login | internal email `owner@shop.local` with the initial code `tarar1234` |
| Cashier devices | Anonymous Sign-Ins enabled in Supabase Auth |
| Migrations installed | `0001`–`0008` |
| Test records | removed; only the owner account and the 12 suggested categories / 14 brands remain |

Open the live app, enter the initial administrator code `tarar1234`, and the app forces the owner to choose a new private code before the dashboard opens.

Keep the project's database password in a password manager (it is not stored in this repository). If you ever connect a new device, the app already knows the cloud URL and publishable key; the "Change cloud connection" screen is only needed when moving to a different Supabase project.

The remaining sections describe the full setup from scratch (or for a new Supabase project after a migration of hosting).

## 1. Prerequisites

- A free Supabase account and project (<https://supabase.com>).
- A GitHub repository containing this project (already at `tripglobepk-sketch/mobile-shop-manager`).
- Any HTTPS static host. The FreeMilk project preview is enough for shops; Cloudflare Pages or GitHub Pages also work.

## 2. Create the Supabase database

1. Create a project in Supabase. Save the database password in a password manager.
2. Open **Project Settings → API**. Copy:
   - **Project URL** (for example `https://abcdefgh.supabase.co`)
   - **anon / publishable key**
   Never copy the `service_role` / secret key into this app or any browser-side setting.
3. Open the **SQL Editor**. Run every SQL file in `supabase/migrations/` in numeric order:
   1. `0001_schema.sql`
   2. `0002_security.sql`
   3. `0003_products_sales_customers.sql`
   4. `0004_vendors_purchases_cash.sql`
   5. `0005_reports_people.sql`
   6. `0006_export_grants.sql`
   7. `0007_seed_reference_data.sql`
   8. `0008_pos_docs.sql`

   The last file seeds editable category and brand suggestions only, and `0008` creates the shared `pos_docs` store used by the standalone Electronics POS and Flex Printing Shop POS pages. No migration contains sales or demo financial records.
4. Alternatively, with the Supabase CLI installed on a computer:

   ```bash
   supabase link --project-ref YOUR_PROJECT_REF
   supabase db push
   ```

   If a migration fails, stop and read the error before continuing. The CI workflow applies all migrations to PostgreSQL 16 on every push.

## 3. Configure Supabase Authentication

### Owner login (administrator code)

The app has one owner account. The UI asks for an "Administrator code"; under the hood this is a Supabase Auth password for an internal email (default `owner@shop.local`, configurable on the connection screen and at build time via `VITE_ADMIN_EMAIL`).

**Option A — first-run signup (simplest)**

1. Go to **Authentication → Providers → Email** and temporarily turn off **Confirm email** for the project (or at minimum ensure the internal owner email is auto-confirmed).
2. Keep Email provider enabled. Do not enable public social sign-ups.
3. On the app's first-run screen, enter the owner name and the initial setup code `tarar1234`. The app creates the Supabase Auth user and immediately forces a new private code before the dashboard opens.

**Option B — pre-created owner user (email confirmation can stay on)**

1. In **Authentication → Users → Add user**, create the internal owner email (for example `owner@shop.local`) with the initial password `tarar1234` and mark it auto-confirmed.
2. Open the app, choose first-time owner setup, enter the same email configuration and code. If signup reports that the user exists, the app signs in with it and links the owner employee profile.

After setup, `system_status()` reports that an admin exists, so the setup path closes. Only the owner code can unlock the dashboard. The code is stored by Supabase Auth as a secure hash; it never enters the database as plaintext.

**Password/code recovery:** sign in to the shop's Supabase dashboard as the project owner → **Authentication → Users** → select the internal owner user → reset password. Then unlock the app with the new code. No recovery secret is stored in the app database. Keep the Supabase account itself protected with MFA.

### Cashier devices

1. Go to **Authentication → Sign In / Providers** (the exact menu name varies slightly by Supabase version) and enable **Anonymous Sign-Ins**.
2. Keep email signups restricted to the owner; cashiers use anonymous sessions tied to approved devices.
3. On a cashier phone/browser, open the deployed app and tap **Continue as Cashier**. The browser creates an anonymous Supabase session and a pending device registration.
4. On the owner's device, open **Employees & Devices**, assign the pending device to an active cashier and tap **Approve device**. The cashier page polls every five seconds, and Realtime updates the owner's list.
5. Revoke a lost or replaced phone from the same screen. Revocation takes effect on the next authorization check and blocks both direct API access and UI access.

### URL configuration

In **Authentication → URL Configuration**, set the Site URL to the deployed app URL. The app uses `detectSessionInUrl: false` and does not rely on email redirects, but keeping this correct prevents accidental redirects.

## 4. Build-time environment variables (optional)

The app can be configured entirely at runtime on its connection screen. For managed deployments, copy `.env.example` to `.env` locally and set:

```bash
VITE_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_ANON_OR_PUBLISHABLE_KEY
VITE_ADMIN_EMAIL=owner@shop.local
```

Only the anon/publishable key belongs in a static build. Never expose `service_role` or database passwords. Build-time values can be overridden per browser on the connection screen.

## 5. Deploy the static PWA

```bash
npm install
npm run build
```

The finished site is in `dist/`. It uses relative asset paths (`base: "./"`) and hash routing, so it works from a subfolder as well as a domain root.

### FreeMilk preview

The repository is tagged as a web app. After the app files are present and the build passes, tap **Run** in the chat/project. FreeMilk builds and uploads to the private preview link. Relay the exact preview link to the owner; the app's connection screen appears if no build-time Supabase config was provided.

### Cloudflare Pages (optional)

1. Push the repository to GitHub.
2. In Cloudflare Pages, connect the repository.
3. Build command: `npm run build`; output directory: `dist`.
4. Add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and optionally `VITE_ADMIN_EMAIL` as build environment variables.
5. Deploy and use the generated HTTPS URL.

### GitHub Pages (optional, public repositories)

Use a workflow that builds `dist/` and deploys it with `actions/deploy-pages`. The relative Vite base and hash router avoid SPA rewrite issues. Private-repository Pages availability depends on the GitHub plan; Cloudflare Pages or FreeMilk is simpler for a private business app.

## 6. Install as a PWA

See [PWA_INSTALL.md](PWA_INSTALL.md). HTTPS is required. Cashier devices must be approved after installation; clearing site data or reinstalling creates a new anonymous device identity that the owner must approve again.

## 7. First-run checklist

1. Unlock owner mode; change the setup code when forced.
2. Open **Settings**, set shop name, address, phone, receipt footer and low-stock coverage days.
3. Review categories and brands in **Products**.
4. Add products with real wholesale price, selling price, opening stock and low-stock threshold.
5. Add suppliers in **Vendor Khata**.
6. Add cashiers in **Employees & Devices**; approve each shop device.
7. Open today's cash day in **Cash Closing** with the physical opening drawer balance.
8. Process a small real or test sale, print a receipt, collect a customer payment, and download a complete backup from **Settings**.
9. Remove any training records before going live. The app contains no demo sales; only the editable category/brand seed lists are preloaded.

## 8. Updating the app

- Frontend changes: push to the repository and let the host rebuild (FreeMilk Run or Cloudflare Pages).
- Database changes: add a **new** migration file; never edit an applied migration on a live database. Apply it to Supabase before releasing frontend code that depends on it.
- Service worker updates: after a new deployment the browser fetches the new shell on next navigation; an installed PWA may need one reopen to activate the new version.

## 9. Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| "Database setup is not complete" | Migrations were not all run, or the URL/key points to another project. Run migrations `0001`–`0008`. |
| "Email confirmation is enabled" during first setup | Disable email confirmation temporarily, or pre-create the owner user as auto-confirmed (Option B). |
| Anonymous sign-in error | Enable Anonymous Sign-Ins in Supabase Auth settings. |
| Cashier stuck on "Waiting for approval" | The owner must approve the device in **Employees & Devices** and assign an active cashier. |
| Cashier sees "Device access revoked" | The device was revoked or its employee was disabled. Re-approve or choose another active cashier. |
| Network banner / sale blocked offline | The internet connection is down. Reconnect; offline finalization is intentionally blocked to prevent double-selling. |
| No backups | Supabase Free does not guarantee automatic backups. Use Settings → Download complete backup regularly. See [BACKUP_RESTORE.md](BACKUP_RESTORE.md). |

## 10. Free-tier limits

Consult Supabase's current pricing page because quotas change. At the time of writing, the free tier has a single project, a 500 MB database allowance, monthly auth/egress limits, no guaranteed automatic backups/PITR and project pausing after inactivity. Reaching the database storage limit stops writes; reaching egress/auth limits restricts requests until the cycle resets. The application itself does not cap the number of products or transactions. For a busy shop, upgrade Supabase or archive older data with exports.
