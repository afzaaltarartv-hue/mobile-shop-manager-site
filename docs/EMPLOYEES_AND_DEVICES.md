# Employees and Devices

## Owner account

There is one owner/administrator account, created on first run with the initial setup code `tarar1234`. The code is a Supabase Auth password and is stored only as a hash. The app forces a new private code immediately after setup. Change it later from **Settings → Administrator code**.

The owner can do everything: products and prices, wholesale costs, profits and reports, stock, suppliers, customer khata, expenses, cash closing, employee management, device approval and backups.

## Adding a cashier

1. Go to **Employees & Devices**.
2. Tap **Add cashier**, enter the full name and choose permissions:
   - **Collect customer payments** — allows this cashier to open Customer Khata and record payments against udhaar/installment accounts.
   - **Give discounts** — optionally set a maximum percentage. The limit is enforced on the server for every sale, not just hidden in the UI.
3. Save. The cashier immediately appears in the team list.

Cashiers do not need a personal code. Their identity is:

- the employee record created by the owner, and
- the specific browser/device approved and assigned to them by the owner.

## Approving a cashier device

1. On the shop phone/tablet, open the app and tap **Continue as Cashier**.
2. If required, enter the cloud connection (URL and anon/publishable key). The browser creates a secure anonymous Supabase session and registers a pending device.
3. The device shows **Waiting for administrator approval** and polls every five seconds.
4. On the owner's device, the pending device appears at the top of **Employees & Devices** or in the Shop devices list.
5. Tap **Approve device**, select an active cashier and confirm.
6. The waiting page automatically switches to the cashier dashboard. From then on, the approved device has a large **Continue as Cashier** button with no code needed.

Only one employee is assigned to a device at a time. If a phone is shared between shifts, re-approve it for the correct employee or use separate approved devices per cashier.

## What a cashier can and cannot do

Cashiers can search products, check retail prices and stock, process sales, record cash/Easypaisa/JazzCash/bank payments, view and print their own receipts, and collect customer payments only if permitted.

They cannot see wholesale prices, unit costs, profit, margins, vendors, expenses, cash closing, profit reports, other employees' sales, CNIC data or audit logs. These restrictions are enforced by PostgreSQL Row Level Security and security-definer RPCs, so they also apply to direct API calls, not only to hidden buttons.

## Revoking a device

In **Employees & Devices**, tap **Revoke** on an approved device. The device's next check returns "Device access revoked" and it can no longer read products, create sales or collect payments. Historical sales and audit records remain intact.

Revoking does not delete the employee. Re-approving the device later assigns it again to an active cashier.

## Disabling an employee

Edit the cashier and turn **Employee active** off. Any approved device assigned to that cashier stops working because the employee check fails. Existing sales and audit history remain. Re-enable the employee to allow the device again.

## Activity and audit history

For any employee, tap **View sales & activity** to see the last 30 days: total sales, bills, units, gross profit, average bill, recent bills and recent audit actions. The owner's audit list is append-only at the database privilege level; cashiers cannot read or erase it.

## Removing a cashier

There is no delete button, to preserve foreign-key and audit history. Disable the employee, revoke their devices, and rename them if needed. Old sales continue to show the employee name snapshot in reports.
