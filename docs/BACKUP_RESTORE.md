# Backup and Restoration

## What the application backs up

Open **Settings → Backups & data export** as the owner.

- **Download complete backup** produces one JSON file containing the shop settings, categories, brands, employees, products and costs, stock movements, sales and sale items, payments, purchases and return records, customers (including owner-only CNIC), customer accounts, installment schedules and allocations, customer ledger, vendors and vendor ledger, expenses, refunds, cash sessions and adjustments, and audit logs.
- Each section also has a **CSV** and **JSON** export button for accounting or spreadsheet work.
- Exports are generated on demand from the live database. No demo or placeholder rows are added.

Treat a backup as confidential: it includes customer identity fields, payables and business financial history.

## Backup strategy (required on the free tier)

Supabase Free does **not** guarantee automatic backups or point-in-time recovery. The hosting provider of the frontend does not back up the database either.

Recommended routine:

1. Download a complete JSON backup **at least weekly**, and after any unusually busy day, price change or major data correction.
2. Keep at least **three copies**: one on the shop phone/computer, one in a separate cloud drive controlled by the owner, and one offline/encrypted copy.
3. Label copies with the date, for example `shop-manager-backup-2026-12-29.json`.
4. Test a restore into a separate free Supabase project before depending on the backup in an emergency.
5. Keep the Supabase account itself secure (strong password, MFA). The owner's Supabase login is the recovery path for the administrator code.

If Supabase is upgraded to a paid plan with provider-managed backups, keep the JSON exports as a second, provider-independent copy.

## How restoration works

The repository includes `scripts/restore.mjs`, a Node 18+ script that restores a complete JSON backup into a **fresh, empty** Supabase project using the project's `service_role` key. It is intended for a computer (or a private GitHub Actions workflow), never for the browser.

### Steps

1. Create a new Supabase project (for example if hosting changes or the old project is lost).
2. Run migrations `0001`–`0008` in order on the new project, exactly as in [DEPLOYMENT.md](DEPLOYMENT.md). The seed migration's reference categories/brands are removed by the script before the backup rows are restored.
3. On a computer with Node 18+:

   ```bash
   SUPABASE_URL="https://NEW-PROJECT.supabase.co" \
   SUPABASE_SERVICE_ROLE_KEY="NEW_PROJECT_SERVICE_ROLE_KEY" \
   OWNER_EMAIL="owner@shop.local" \
   OWNER_RESET_CODE="temporary-code-at-least-8-chars" \
   BACKUP_FILE="./shop-manager-backup-YYYY-MM-DD.json" \
   node scripts/restore.mjs
   ```

   - The script refuses to run if the new project already has employees.
   - It creates or updates the owner Supabase Auth user with `OWNER_RESET_CODE`, inserts all rows in foreign-key order, and rebuilds `product_stock` by replaying the append-only `stock_movements` through the database trigger.
   - It links the restored owner employee row to the new Auth user and sets `must_change_password = true`, so the app forces a new private code on first unlock.
   - It verifies current stock against the quantities recorded in the backup.
   - If the script reports a stock mismatch, stop and inspect `stock_movements` and `product_stock` before making sales.
4. Run the sequence-reset SQL printed by the script in the new project's SQL Editor:

   ```sql
   select setval(
     pg_get_serial_sequence('sales','bill_no'),
     greatest(coalesce((select max(bill_no) from sales), 1), 1),
     (select count(*) > 0 from sales)
   );
   ```

   This makes the next bill continue after the highest restored bill number.
5. Point the app at the new project (connection screen or rebuild with the new public URL/key). Unlock with the temporary owner code and immediately choose a new private code.
6. Cashier devices are intentionally **not** restored (their Supabase anonymous identities belong to the old project). On each shop phone, open Cashier mode and approve the new pending device from **Employees & Devices**.
7. Process a small test sale and compare stock and reports with the backup before going live.

### Billing/method notes for a professional restore

- `service_role` bypasses Row Level Security. Keep it only in the environment of the restore script; never paste it into the app, repository or chat.
- The restore script uses Supabase's REST API, so very large backups may take several minutes. Do not interrupt it halfway. If it fails, use a fresh project and rerun from the beginning.
- The backup is a logical export, not a PostgreSQL physical base backup. It restores all shop records, not Supabase Auth users or device registrations. The single owner account is recreated by the script; cashier devices are re-approved.
- If a backup file itself is lost or corrupted, the remaining copies are the recovery source. This is why multiple independent copies matter.

## Exporting for an accountant

Use **CSV** on Sales Reports, Stock Reports, Expenses or the per-table export buttons in Settings. CSV files open in Excel/Google Sheets. Excel export uses a spreadsheet-compatible `.xls` HTML table; CSV is preferable for strict accounting import. Amounts are PKR and dates use Asia/Karachi business dates.
