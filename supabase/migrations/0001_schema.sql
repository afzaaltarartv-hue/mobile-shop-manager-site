-- Mobile Shop Manager — core relational schema
-- All money uses numeric(14,2); no floating point is used for financial balances.

create extension if not exists pgcrypto;

create type user_role as enum ('admin', 'cashier');
create type device_status as enum ('pending', 'approved', 'revoked');
create type stock_movement_type as enum ('initial', 'purchase', 'sale', 'customer_return', 'supplier_return', 'damage', 'loss', 'adjustment', 'refund');
create type payment_direction as enum ('in', 'out');
create type payment_method as enum ('cash', 'easypaisa', 'jazzcash', 'bank_transfer', 'other');
create type sale_status as enum ('completed', 'refunded', 'reversed');
create type payment_status as enum ('paid', 'partial', 'credit');
create type account_type as enum ('udhaar', 'installment');
create type account_status as enum ('active', 'settled', 'written_off');
create type cash_session_status as enum ('open', 'closed');
create type refund_status as enum ('approved', 'rejected', 'cancelled');
create type cash_adjustment_type as enum ('withdrawal', 'deposit');

-- ---------------------------------------------------------------------------
-- People and devices
-- ---------------------------------------------------------------------------
create table employees (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  full_name text not null check (length(trim(full_name)) > 0),
  role user_role not null default 'cashier',
  active boolean not null default true,
  can_collect_payments boolean not null default false,
  can_discount boolean not null default false,
  max_discount_pct numeric(5,2) not null default 0 check (max_discount_pct >= 0 and max_discount_pct <= 100),
  must_change_password boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index employees_single_admin_idx on employees (role) where role = 'admin';
create index employees_auth_idx on employees (auth_user_id);

create table devices (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null unique references auth.users(id) on delete cascade,
  device_key_hash text,
  device_label text not null default 'Shop device',
  status device_status not null default 'pending',
  employee_id uuid references employees(id) on delete set null,
  approved_by uuid references employees(id) on delete set null,
  approved_at timestamptz,
  revoked_at timestamptz,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index devices_status_idx on devices (status);
create index devices_employee_idx on devices (employee_id);

-- ---------------------------------------------------------------------------
-- Catalog and vendors
-- ---------------------------------------------------------------------------
create table categories (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index categories_name_unique_idx on categories (lower(name));

create table brands (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index brands_name_unique_idx on brands (lower(name));

create table vendors (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  company text,
  phone text,
  address text,
  opening_balance numeric(14,2) not null default 0 check (opening_balance >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table shop_settings (
  id integer primary key check (id = 1),
  shop_name text not null default 'My Mobile Shop',
  address text,
  phone text,
  receipt_footer text default 'Thank you for shopping with us.',
  low_stock_coverage_days integer not null default 14 check (low_stock_coverage_days between 1 and 365),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
insert into shop_settings (id) values (1) on conflict (id) do nothing;

create table products (
  id uuid primary key default gen_random_uuid(),
  sku text not null check (length(trim(sku)) > 0),
  name text not null check (length(trim(name)) > 0),
  category_id uuid not null references categories(id) on delete restrict,
  brand_id uuid not null references brands(id) on delete restrict,
  model text,
  selling_price numeric(14,2) not null default 0 check (selling_price >= 0),
  low_stock_threshold integer not null default 5 check (low_stock_threshold >= 0),
  supplier_id uuid references vendors(id) on delete set null,
  description text,
  track_imei boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index products_sku_unique_idx on products (lower(sku));
create index products_name_idx on products (lower(name));
create index products_category_idx on products (category_id);
create index products_brand_idx on products (brand_id);
create index products_active_idx on products (active);

create table product_costs (
  product_id uuid primary key references products(id) on delete cascade,
  wholesale_price numeric(14,2) not null default 0 check (wholesale_price >= 0),
  updated_at timestamptz not null default now()
);

create table product_stock (
  product_id uuid primary key references products(id) on delete cascade,
  quantity integer not null default 0 check (quantity >= 0),
  updated_at timestamptz not null default now()
);

create table stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products(id) on delete restrict,
  qty_delta integer not null check (qty_delta <> 0),
  movement_type stock_movement_type not null,
  unit_cost numeric(14,2) check (unit_cost is null or unit_cost >= 0),
  reason text,
  employee_id uuid references employees(id) on delete set null,
  reference_type text,
  reference_id uuid,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb
);
create index stock_movements_product_time_idx on stock_movements (product_id, occurred_at);
create index stock_movements_time_idx on stock_movements (occurred_at);
create index stock_movements_reference_idx on stock_movements (reference_id);

-- ---------------------------------------------------------------------------
-- Customers, sales and customer credit
-- ---------------------------------------------------------------------------
create table customers (
  id uuid primary key default gen_random_uuid(),
  full_name text not null check (length(trim(full_name)) > 0),
  phone text not null check (length(trim(phone)) > 0),
  phone2 text,
  address text,
  notes text,
  created_by uuid references employees(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index customers_name_idx on customers (lower(full_name));
create index customers_phone_idx on customers (phone);

create table customer_private (
  customer_id uuid primary key references customers(id) on delete cascade,
  cnic text,
  updated_at timestamptz not null default now()
);

create table sales (
  id uuid primary key default gen_random_uuid(),
  bill_no bigint generated by default as identity unique,
  transaction_id uuid not null unique,
  cashier_id uuid not null references employees(id) on delete restrict,
  customer_id uuid references customers(id) on delete set null,
  subtotal numeric(14,2) not null check (subtotal >= 0),
  discount numeric(14,2) not null default 0 check (discount >= 0),
  total numeric(14,2) not null check (total >= 0),
  cost_total numeric(14,2) not null default 0 check (cost_total >= 0),
  gross_profit numeric(14,2) not null default 0,
  amount_paid numeric(14,2) not null default 0 check (amount_paid >= 0),
  credit_amount numeric(14,2) not null default 0 check (credit_amount >= 0),
  payment_status payment_status not null,
  sale_type text not null default 'cash' check (sale_type in ('cash', 'credit')),
  status sale_status not null default 'completed',
  notes text,
  business_date date not null default ((now() at time zone 'Asia/Karachi')::date),
  created_at timestamptz not null default now(),
  check (total = subtotal - discount),
  check (amount_paid + credit_amount = total)
);
create index sales_business_date_idx on sales (business_date, created_at);
create index sales_cashier_idx on sales (cashier_id);
create index sales_customer_idx on sales (customer_id);
create index sales_status_idx on sales (status);
create index sales_created_idx on sales (created_at);

create table sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references sales(id) on delete cascade,
  product_id uuid not null references products(id) on delete restrict,
  product_name_snapshot text not null,
  sku_snapshot text not null,
  brand_snapshot text,
  quantity integer not null check (quantity > 0),
  unit_price numeric(14,2) not null check (unit_price >= 0),
  unit_cost numeric(14,2) not null check (unit_cost >= 0),
  line_total numeric(14,2) not null check (line_total >= 0),
  cost_total numeric(14,2) not null check (cost_total >= 0),
  profit numeric(14,2) not null,
  created_at timestamptz not null default now()
);
create index sale_items_sale_idx on sale_items (sale_id);
create index sale_items_product_idx on sale_items (product_id);

create table customer_accounts (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers(id) on delete restrict,
  sale_id uuid not null unique references sales(id) on delete restrict,
  account_type account_type not null,
  sale_total numeric(14,2) not null check (sale_total >= 0),
  advance numeric(14,2) not null default 0 check (advance >= 0),
  financed_amount numeric(14,2) not null check (financed_amount >= 0),
  paid_since numeric(14,2) not null default 0 check (paid_since >= 0),
  balance numeric(14,2) not null check (balance >= 0),
  status account_status not null default 'active',
  opened_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  settled_at timestamptz,
  check (financed_amount = sale_total - advance),
  check (balance >= 0)
);
create index customer_accounts_customer_idx on customer_accounts (customer_id);
create index customer_accounts_status_idx on customer_accounts (status);

create table installments (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references customer_accounts(id) on delete cascade,
  seq integer not null check (seq > 0),
  due_date date not null,
  amount_due numeric(14,2) not null check (amount_due > 0),
  amount_paid numeric(14,2) not null default 0 check (amount_paid >= 0),
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  unique (account_id, seq),
  check (amount_paid <= amount_due)
);
create index installments_account_idx on installments (account_id, seq);
create index installments_due_idx on installments (due_date);

-- ---------------------------------------------------------------------------
-- Purchases, payments and ledgers
-- ---------------------------------------------------------------------------
create table purchases (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references vendors(id) on delete restrict,
  invoice_no text,
  purchase_date date not null default ((now() at time zone 'Asia/Karachi')::date),
  subtotal numeric(14,2) not null check (subtotal >= 0),
  discount numeric(14,2) not null default 0 check (discount >= 0),
  total numeric(14,2) not null check (total >= 0),
  amount_paid numeric(14,2) not null default 0 check (amount_paid >= 0),
  notes text,
  created_by uuid references employees(id) on delete set null,
  client_request_id uuid unique,
  created_at timestamptz not null default now(),
  check (total = subtotal - discount),
  check (amount_paid <= total)
);
create index purchases_vendor_idx on purchases (vendor_id, purchase_date);
create index purchases_date_idx on purchases (purchase_date);

create table purchase_items (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references purchases(id) on delete cascade,
  product_id uuid not null references products(id) on delete restrict,
  product_name_snapshot text not null,
  sku_snapshot text not null,
  quantity integer not null check (quantity > 0),
  unit_cost numeric(14,2) not null check (unit_cost >= 0),
  line_total numeric(14,2) not null check (line_total >= 0),
  created_at timestamptz not null default now(),
  unique (purchase_id, product_id)
);
create index purchase_items_purchase_idx on purchase_items (purchase_id);
create index purchase_items_product_idx on purchase_items (product_id);

create table purchase_returns (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references purchases(id) on delete restrict,
  product_id uuid not null references products(id) on delete restrict,
  quantity integer not null check (quantity > 0),
  unit_cost numeric(14,2) not null check (unit_cost >= 0),
  total numeric(14,2) not null check (total >= 0),
  reason text,
  return_date date not null default ((now() at time zone 'Asia/Karachi')::date),
  created_by uuid references employees(id) on delete set null,
  created_at timestamptz not null default now()
);
create index purchase_returns_purchase_idx on purchase_returns (purchase_id);
create index purchase_returns_product_idx on purchase_returns (product_id);

create table payments (
  id uuid primary key default gen_random_uuid(),
  direction payment_direction not null,
  method payment_method not null,
  amount numeric(14,2) not null check (amount > 0),
  sale_id uuid references sales(id) on delete restrict,
  purchase_id uuid references purchases(id) on delete restrict,
  customer_id uuid references customers(id) on delete restrict,
  customer_account_id uuid references customer_accounts(id) on delete restrict,
  installment_id uuid references installments(id) on delete set null,
  vendor_id uuid references vendors(id) on delete restrict,
  received_by uuid references employees(id) on delete set null,
  reference text,
  notes text,
  client_request_id uuid unique,
  paid_at timestamptz not null default now(),
  business_date date not null default ((now() at time zone 'Asia/Karachi')::date),
  created_at timestamptz not null default now()
);
create index payments_sale_idx on payments (sale_id);
create index payments_purchase_idx on payments (purchase_id);
create index payments_customer_account_idx on payments (customer_account_id);
create index payments_vendor_idx on payments (vendor_id);
create index payments_business_date_idx on payments (business_date);
create index payments_paid_at_idx on payments (paid_at);

create table installment_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references payments(id) on delete cascade,
  installment_id uuid not null references installments(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  unique (payment_id, installment_id)
);
create index installment_allocations_installment_idx on installment_allocations (installment_id);

create table vendor_payment_allocations (
  id uuid primary key default gen_random_uuid(),
  payment_id uuid not null references payments(id) on delete cascade,
  purchase_id uuid not null references purchases(id) on delete cascade,
  amount numeric(14,2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  unique (payment_id, purchase_id)
);
create index vendor_payment_allocations_purchase_idx on vendor_payment_allocations (purchase_id);

create table vendor_ledger (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references vendors(id) on delete restrict,
  entry_type text not null check (entry_type in ('opening', 'purchase', 'payment', 'return', 'adjustment')),
  amount numeric(14,2) not null check (amount <> 0),
  balance_after numeric(14,2) not null,
  purchase_id uuid references purchases(id) on delete set null,
  payment_id uuid references payments(id) on delete set null,
  return_id uuid references purchase_returns(id) on delete set null,
  notes text,
  created_by uuid references employees(id) on delete set null,
  created_at timestamptz not null default now()
);
create index vendor_ledger_vendor_idx on vendor_ledger (vendor_id, created_at);

create table customer_ledger (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references customers(id) on delete restrict,
  account_id uuid not null references customer_accounts(id) on delete restrict,
  entry_type text not null check (entry_type in ('sale', 'advance', 'payment', 'adjustment', 'refund', 'writeoff')),
  debit numeric(14,2) not null default 0 check (debit >= 0),
  credit numeric(14,2) not null default 0 check (credit >= 0),
  balance_after numeric(14,2) not null check (balance_after >= 0),
  sale_id uuid references sales(id) on delete set null,
  payment_id uuid references payments(id) on delete set null,
  notes text,
  created_by uuid references employees(id) on delete set null,
  created_at timestamptz not null default now(),
  check (debit > 0 or credit > 0)
);
create index customer_ledger_account_idx on customer_ledger (account_id, created_at);
create index customer_ledger_customer_idx on customer_ledger (customer_id, created_at);

-- ---------------------------------------------------------------------------
-- Refunds, expenses, cash and audit
-- ---------------------------------------------------------------------------
create table refunds (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references sales(id) on delete restrict,
  amount numeric(14,2) not null check (amount > 0),
  reason text not null,
  status refund_status not null default 'approved',
  restock boolean not null default false,
  method payment_method not null default 'cash',
  approved_by uuid references employees(id) on delete set null,
  requested_by uuid references employees(id) on delete set null,
  client_request_id uuid unique,
  refund_date date not null default ((now() at time zone 'Asia/Karachi')::date),
  created_at timestamptz not null default now()
);
create index refunds_sale_idx on refunds (sale_id);
create index refunds_date_idx on refunds (refund_date);

create table expenses (
  id uuid primary key default gen_random_uuid(),
  category text not null check (length(trim(category)) > 0),
  amount numeric(14,2) not null check (amount > 0),
  expense_date date not null default ((now() at time zone 'Asia/Karachi')::date),
  description text,
  payment_method payment_method not null default 'cash',
  recorded_by uuid references employees(id) on delete set null,
  created_at timestamptz not null default now()
);
create index expenses_date_idx on expenses (expense_date);

create table cash_sessions (
  id uuid primary key default gen_random_uuid(),
  business_date date not null unique,
  opening_cash numeric(14,2) not null default 0 check (opening_cash >= 0),
  expected_cash numeric(14,2),
  counted_cash numeric(14,2) check (counted_cash is null or counted_cash >= 0),
  difference numeric(14,2),
  notes text,
  status cash_session_status not null default 'open',
  opened_by uuid references employees(id) on delete set null,
  closed_by uuid references employees(id) on delete set null,
  opened_at timestamptz not null default now(),
  closed_at timestamptz
);
create index cash_sessions_date_idx on cash_sessions (business_date desc);

create table cash_adjustments (
  id uuid primary key default gen_random_uuid(),
  business_date date not null,
  adjustment_type cash_adjustment_type not null,
  amount numeric(14,2) not null check (amount > 0),
  reason text not null,
  recorded_by uuid references employees(id) on delete set null,
  created_at timestamptz not null default now()
);
create index cash_adjustments_date_idx on cash_adjustments (business_date);

create table audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  employee_id uuid references employees(id) on delete set null,
  actor_name text,
  action text not null,
  entity text not null,
  entity_id uuid,
  old_values jsonb,
  new_values jsonb,
  details text,
  created_at timestamptz not null default now()
);
create index audit_logs_created_idx on audit_logs (created_at desc);
create index audit_logs_employee_idx on audit_logs (employee_id, created_at desc);
create index audit_logs_entity_idx on audit_logs (entity, entity_id);

-- ---------------------------------------------------------------------------
-- Derived-data triggers
-- ---------------------------------------------------------------------------
create or replace function set_updated_at() returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger employees_updated_at before update on employees for each row execute function set_updated_at();
create trigger products_updated_at before update on products for each row execute function set_updated_at();
create trigger vendors_updated_at before update on vendors for each row execute function set_updated_at();
create trigger categories_updated_at before update on categories for each row execute function set_updated_at();
create trigger brands_updated_at before update on brands for each row execute function set_updated_at();
create trigger customers_updated_at before update on customers for each row execute function set_updated_at();
create trigger customer_accounts_updated_at before update on customer_accounts for each row execute function set_updated_at();
create trigger shop_settings_updated_at before update on shop_settings for each row execute function set_updated_at();

create function init_product_stock() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into product_stock (product_id, quantity) values (new.id, 0) on conflict (product_id) do nothing;
  return new;
end;
$$;
create trigger products_init_stock after insert on products for each row execute function init_product_stock();

create function apply_stock_movement() returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_qty integer;
begin
  select quantity into v_qty from product_stock where product_id = new.product_id for update;
  if not found then
    insert into product_stock (product_id, quantity) values (new.product_id, 0) on conflict (product_id) do nothing;
    v_qty := 0;
  end if;
  if v_qty + new.qty_delta < 0 then
    raise exception 'Insufficient stock for product %: available %, requested change %', new.product_id, v_qty, new.qty_delta
      using errcode = '23514';
  end if;
  update product_stock set quantity = v_qty + new.qty_delta, updated_at = now() where product_id = new.product_id;
  return new;
end;
$$;
create trigger stock_movements_apply before insert on stock_movements for each row execute function apply_stock_movement();

create function prevent_stock_movement_change() returns trigger language plpgsql as $$
begin
  raise exception 'Stock movement history is append-only and cannot be changed or deleted.' using errcode = '42501';
end;
$$;
create trigger stock_movements_immutable before update or delete on stock_movements for each row execute function prevent_stock_movement_change();

-- Realtime publication (Supabase provides the publication; plain PostgreSQL tests skip it).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      products, product_stock, categories, brands, sales, payments, customer_accounts, installments,
      customers, vendors, purchases, expenses, devices, employees, shop_settings, refunds,
      cash_sessions, cash_adjustments;
  end if;
exception when duplicate_object then
  null;
end;
$$;
