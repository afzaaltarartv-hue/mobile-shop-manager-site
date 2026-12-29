# Architecture and Accounting Rules

## Data model

The schema is normalized around documents, movements and ledgers:

- **People/devices** — `employees`, `devices`.
- **Catalog** — `products`, `product_costs`, `product_stock`, `categories`, `brands`, `stock_movements`.
- **Sales** — `sales`, `sale_items` (historical price/cost snapshots), `payments`, `refunds`.
- **Customer credit** — `customers`, `customer_private` (CNIC), `customer_accounts`, `installments`, `installment_allocations`, `customer_ledger`.
- **Vendors/purchasing** — `vendors`, `purchases`, `purchase_items`, `purchase_returns`, `vendor_payment_allocations`, `vendor_ledger`.
- **Operations** — `expenses`, `cash_sessions`, `cash_adjustments`, `audit_logs`, `shop_settings`.

Money columns are `numeric(14,2)`, never floating point. React formats values for display only; calculations that matter (totals, cost, profit, balances, allocations) are recalculated by PostgreSQL functions inside transactions.

## Stock integrity

`stock_movements` is append-only. A `BEFORE INSERT` trigger locks the product's `product_stock` row, checks that the resulting quantity cannot go below zero, and updates the cached quantity. A `BEFORE UPDATE OR DELETE` trigger rejects any change to stock history.

Every stock change is represented: initial stock, purchase, sale, customer return, supplier return, damage, loss, manual adjustment and refund restock. Historical stock reports sum movements up to the selected Karachi business-day boundary; they never use today's quantity as a shortcut.

## Sale atomicity and idempotency

`create_sale` runs as one database transaction:

1. Acquire a transaction-scoped advisory lock on the client transaction UUID and return the existing receipt if it was already processed.
2. Lock product, cost and stock rows in a deterministic product order.
3. Validate active products, available stock, selling price, discount permission and totals.
4. Post the sale, line items, stock movements and payments.
5. For credit sales, create the customer account, ledger entries and installment schedule.
6. Write the audit entry.
7. Return a receipt from committed data.

Repeated taps reuse the same transaction UUID, so the second request returns the same bill instead of selling twice. A network error leaves the UUID in place for a safe retry. The cashier ID, product name/SKU/brand snapshots, unit selling price and unit wholesale cost are stored on the bill; later product edits never alter historical profit.

## Customer credit

- A credit sale reduces inventory immediately because goods leave the shop.
- Unpaid money is a receivable. It is never counted as cash received or available stock.
- `customer_accounts` stores the original sale total, advance at sale, financed amount, later payments and outstanding balance.
- `customer_ledger` records sale debit, advance credit, each payment credit and owner adjustments with a running balance.
- Installment schedules sum exactly to the financed amount. Equal installments are rounded to paisa; the final installment absorbs the rounding difference. Partial payments are allocated to the selected installment or to the oldest unpaid installments first.
- `collect_customer_payment` locks the account, rejects overpayment, uses a unique client request ID to block duplicates, and allocates money in the same transaction.
- Only the owner can adjust a customer balance; the reason and old/new balance are audited.

## Vendor khata

A purchase increases stock and posts a positive vendor ledger entry. Only the amount actually paid creates a cash-out payment; unpaid money remains a payable and is not treated as an immediate expense. Supplier returns reduce stock and vendor payable at the original purchase cost; they do not erase the purchase history. Vendor payments allocate to a specific invoice or FIFO across outstanding invoices.

## Cash closing

Expected drawer cash is calculated from posted transactions, not typed in:

```
opening cash
+ cash sale payments
+ cash customer collections
+ cash additions/deposits
− cash paid to vendors / at purchase
− cash expenses
− cash refunds
− owner withdrawals
= expected closing cash
```

Digital receipts (Easypaisa, JazzCash, bank) are shown separately and do not increase drawer cash. Closing stores a snapshot of expected, counted and difference. A non-zero difference requires a written explanation, and the closed day cannot be edited through the UI.

## Refunds

Owner-approved refunds are currently **full-bill refunds** for non-credit sales. The original sale remains in history with status `refunded`; refund amount, method, approver, reason and restock choice are stored in `refunds`. Stock is restored only when the owner explicitly marks the goods resellable. Damaged/used goods stay out of sellable stock. Credit-sale refunds are blocked until the khata account is settled, avoiding incorrect receivable adjustments.

## Roles and security

- Owner API operations check `require_admin()` inside each RPC. Cashier sale/payment operations check `require_staff()` or `require_collect()`, plus discount limits in the function.
- RLS on base tables ensures cashiers cannot read costs, vendors, other sales, ledgers, expenses, cash sessions, CNIC or audit logs directly.
- Safe read models (`product_catalog`, `cashier_sales`, `cashier_sale_items`, `product_catalog_admin`, etc.) expose only intended columns and filter by role.
- `anon` can call only `system_status`; all other functions are explicitly granted to `authenticated`.
- Service-role credentials never appear in the frontend. The restore script is a separate computer-side tool and requires the service-role key only through its environment.

## Realtime and consistency

Supabase Realtime publishes the main operational tables. `useGlobalRealtime` subscribes to changes and refreshes the current screen; focus/visibility events provide a fallback. Every mutation is still validated by the server, so an optimistic UI can never overrule database constraints.

## PWA caching

The service worker caches only static app-shell assets and the manifest/logo. Requests to Supabase and all authenticated API responses are explicitly excluded. Offline sale finalization is disabled in the POS UI and also rejected by the server when unreachable.
