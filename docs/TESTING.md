# Testing and Quality Assurance

This project is tested at two levels: automated tests run in GitHub Actions on every push, and a live end-to-end smoke test against the real Supabase cloud project after deployment.

## 1. Automated checks (GitHub Actions)

Workflow: `.github/workflows/ci.yml`. It runs on every push to `main` and on pull requests.

### 1.1 Frontend type check and production build

- Installs the exact dependencies with `npm install`.
- Runs `npm run build` (`tsc --noEmit` followed by `vite build`).
- Uploads the built `dist/` as a workflow artifact.

### 1.2 PostgreSQL 16 migrations and shop tests

- Starts a clean PostgreSQL 16 service container.
- Creates the Supabase `auth` stubs (`auth.users`, `auth.uid()`) and the `anon`, `authenticated`, `service_role` roles with `supabase/tests/00_auth_stub.sql`.
- Applies every migration in `supabase/migrations/` in numeric order (`0001`–`0007`).
- Runs `supabase/tests/shop_tests.sql`, which fails the job on the first failed assertion (`tests.ok(...)`).

What `shop_tests.sql` proves:

| Area | Checks |
| --- | --- |
| Owner setup | No admin on a fresh project, `bootstrap_admin` succeeds, forced code change flag is set and cleared by `complete_password_change()` |
| TEST 1 — product and profit | Data Cable: wholesale 300, selling 500, quantity 12 → profit/unit 200, margin 40%, stock cost 3,600, retail value 6,000. Sale of 2 → stock 10, units sold 2, revenue 1,000, gross profit 400 |
| TEST 2 — purchase and sale | Purchase 5 → stock 15. Sale of 3 → stock 12, total units 5, revenue 2,500, gross profit 1,000; historical cost snapshot untouched |
| TEST 3 — installments | Sale 60,000 with 15,000 advance → balance 45,000, 9 installments of 5,000 summing to 45,000. Collection of 5,000 → balance 40,000, first installment paid and allocated. Duplicate request ID returns the same receipt without reducing the balance twice |
| TEST 4 — vendor khata | Purchase 50,000 with 30,000 paid → vendor payable 20,000 and invoice balance 20,000 |
| TEST 5 — historical reports | Historical stock reconstructed from movements (today = 12, before opening = 0), single-item report buckets (initial/purchased/sold/closing), daily sales summary totals 62,500 and gross profit 16,000, category report contains the product |
| TEST 6 — devices and security | Pending device has no role and sees no catalog rows; approved device becomes a cashier; cashier cannot read admin catalog view, wholesale costs, raw sales, vendors, CNIC or audit logs; cashier is refused dashboard/export/stock-adjustment/product-update calls; cashier sale is visible in `cashier_sales` and reduces admin stock |
| Unapproved device | A second, unapproved device sees no products, no sales and has no role |
| TEST 8 — persistence and cash | Sales, customers and khata balance persist; cash day opens with opening 10,000, expected drawer cash computes to 1,500 and closes with zero difference; the audit log records all 4 sales |

On success the job prints `ALL SHOP TESTS PASSED`.

## 2. Live cloud verification (after deployment)

The application was connected to a real Supabase project (`qtenxkwiftqqotweijlb`) with all seven migrations applied, Anonymous Sign-Ins enabled and email confirmation disabled for the internal owner account. The deployed PWA preview was then exercised end to end in a browser against the live cloud database.

Verified live on 29 December 2026:

1. **Owner access** — first unlock with the initial code `tarar1234` forced a new administrator code before the dashboard opened. The dashboard loaded with live database figures (all zeros in a clean shop).
2. **TEST 1 (live)** — created `Data Cable` (wholesale 300, selling 500, quantity 12, threshold 5). Products page showed stock cost Rs 3,600, retail value Rs 6,000, profit/unit Rs 200 and margin 40%. Sold 2 for cash; receipt showed Bill #1, cashier, items, total Rs 1,000 and payment method. Stock became 10 immediately. Dashboard showed today: sales Rs 1,000, bills 1, gross profit Rs 400, COGS Rs 600, units 2, cash received Rs 1,000.
3. **TEST 2 (live)** — created vendor `Cable Vendor`, recorded purchase `INV-1` for 5 units at Rs 300 paid in cash (Rs 1,500). POS then showed 15 in stock. Sold 3 for cash (Bill #2, Rs 1,500) and stock dropped to 12. Dashboard showed sales Rs 2,500, gross profit Rs 1,000, units 5, cash Rs 2,500, inventory value Rs 3,600, potential retail Rs 6,000.
4. **TEST 3 (live, sale side)** — created `Test Phone` (wholesale 45,000, selling 60,000, quantity 2) and customer `Fatima Customer`. Sold one phone with Rs 15,000 advance and 9 monthly installments. Receipt showed outstanding Rs 45,000, 9 installments of about Rs 5,000 and next due date. Customer Khata listed the account with sale total Rs 60,000, paid Rs 15,000, outstanding Rs 45,000, 0/9 paid.
5. **Clean-up** — every test record (products, sales, sale items, payments, stock movements, customer, customer account, installments, vendor, purchase, ledgers and audit rows) was removed with `TRUNCATE ... RESTART IDENTITY`, the owner's code was reset to the initial `tarar1234` and `must_change_password` was set back to true. Reference categories (12) and brands (14) and the owner account remain.

### Defects found during live verification and fixed

| Defect | Fix |
| --- | --- |
| Products page requested `balance` from the base `vendors` table (the column exists only on the `vendor_balances` view), so the page showed an error and the supplier list failed to load | Query `vendor_balances` instead (`src/pages/Products.tsx`) |
| "Add product" from the dashboard (`/products?new=1`) did nothing while the catalog was empty because the form-opening effect waited for loaded rows | Open the create form even with zero products and clear the `new`/`edit` URL parameters after opening (`src/pages/Products.tsx`) |
| "Previous week" date preset calculated an empty range (`from > to`) | Use the previous Monday through the Sunday before this week (`src/lib/format.ts`) |
| Money display rounded paisa away | Show two decimals whenever a value has paisa (`src/lib/format.ts`) |

Both fixes are included in the deployed build and verified live (the Products page and the Add product flow were re-tested after the fix).

### What was covered by automated tests rather than a manual live browser pass

The following flows are executed by `shop_tests.sql` on PostgreSQL and use the same RPCs and RLS policies as production, but were not manually re-run in the live browser before the shop was cleaned:

- Customer payment collection through the live UI (the `collect_customer_payment` RPC and duplicate protection are covered in TEST 3).
- Vendor payment, supplier return, expenses and cash closing through the live UI (covered by the SQL tests and the dashboard checks).
- Cashier device approval/revocation through the live UI (covered by TEST 6/7 on PostgreSQL; Anonymous Sign-Ins are enabled on the live project).

## 3. Manual smoke test checklist (for future changes)

Run after any change and before publishing:

1. `npm run build` — no TypeScript or Vite errors.
2. Push to GitHub and wait for both CI jobs to pass.
3. Open the deployed app. Confirm the Administrator sign-in screen appears (no connection screen).
4. Unlock as owner, add a product with wholesale/selling prices and stock, verify profit and margin on the Products page and Check Price.
5. Make a cash sale in New Sale and confirm the receipt and reduced stock.
6. Make an installment sale with advance and check Customer Khata shows the outstanding balance and schedule.
7. Record a supplier purchase with part payment and check Vendor Khata payable.
8. Open Stock Reports (complete + historical), Sales Reports (today, last week, custom range) and Analytics — no errors.
9. Open Cash Closing, start the day and check expected cash.
10. Sign in on a second device as cashier (Continue as Cashier), approve it from Employees & Devices, sell from the cashier device and confirm stock updates on the owner device.
11. Remove test records before going live (ask the owner first; use the app's real products once the shop is live).
