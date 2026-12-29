-- Mobile Shop Manager — access helpers, secure views and Row Level Security

create or replace function karachi_today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Karachi')::date $$;

create or replace function local_day_start(p_date date) returns timestamptz
language sql stable as $$ select (p_date::timestamp at time zone 'Asia/Karachi') $$;

create or replace function current_employee_id() returns uuid
language sql security definer set search_path = public, auth as $$
  select coalesce(
    (select e.id from employees e
      where e.auth_user_id = auth.uid() and e.role = 'admin' and e.active
      limit 1),
    (select d.employee_id from devices d
      join employees e on e.id = d.employee_id
      where d.auth_user_id = auth.uid() and d.status = 'approved' and d.revoked_at is null
        and e.role = 'cashier' and e.active
      limit 1)
  )
$$;

create or replace function is_admin() returns boolean
language sql security definer set search_path = public, auth as $$
  select exists(select 1 from employees e where e.auth_user_id = auth.uid() and e.role = 'admin' and e.active)
$$;

create or replace function is_cashier() returns boolean
language sql security definer set search_path = public, auth as $$
  select exists(
    select 1 from devices d join employees e on e.id = d.employee_id
    where d.auth_user_id = auth.uid() and d.status = 'approved' and d.revoked_at is null
      and e.role = 'cashier' and e.active
  )
$$;

create or replace function is_staff() returns boolean
language sql security definer set search_path = public, auth as $$
  select is_admin() or is_cashier()
$$;

create or replace function staff_can_collect() returns boolean
language sql security definer set search_path = public, auth as $$
  select is_admin() or exists(
    select 1 from devices d join employees e on e.id = d.employee_id
    where d.auth_user_id = auth.uid() and d.status = 'approved' and d.revoked_at is null
      and e.role = 'cashier' and e.active and e.can_collect_payments
  )
$$;

create or replace function require_admin() returns uuid
language plpgsql security definer set search_path = public, auth as $$
declare v_id uuid;
begin
  if auth.uid() is null or not is_admin() then
    raise exception 'Administrator access is required for this operation.' using errcode = '42501';
  end if;
  v_id := current_employee_id();
  if v_id is null then raise exception 'Active administrator profile not found.' using errcode = '42501'; end if;
  return v_id;
end;
$$;

create or replace function require_staff() returns uuid
language plpgsql security definer set search_path = public, auth as $$
declare v_id uuid;
begin
  v_id := current_employee_id();
  if v_id is null then raise exception 'An approved staff device or owner login is required.' using errcode = '42501'; end if;
  return v_id;
end;
$$;

create or replace function require_collect() returns uuid
language plpgsql security definer set search_path = public, auth as $$
declare v_id uuid;
begin
  if not staff_can_collect() then
    raise exception 'This employee is not permitted to collect customer payments.' using errcode = '42501';
  end if;
  v_id := current_employee_id();
  if v_id is null then raise exception 'Approved staff profile not found.' using errcode = '42501'; end if;
  return v_id;
end;
$$;

create or replace function write_audit(
  p_employee_id uuid, p_action text, p_entity text, p_entity_id uuid,
  p_old jsonb default null, p_new jsonb default null, p_details text default null
) returns void
language plpgsql security definer set search_path = public, auth as $$
declare v_name text;
begin
  select full_name into v_name from employees where id = p_employee_id;
  insert into audit_logs (user_id, employee_id, actor_name, action, entity, entity_id, old_values, new_values, details)
  values (auth.uid(), p_employee_id, coalesce(v_name, 'System'), p_action, p_entity, p_entity_id, p_old, p_new, p_details);
end;
$$;

create or replace function system_status() returns jsonb
language sql security definer set search_path = public as $$
  select jsonb_build_object(
    'has_admin', exists(select 1 from employees where role = 'admin' and active),
    'shop_name', coalesce((select shop_name from shop_settings where id = 1), 'Shop Manager'),
    'schema_version', 1
  )
$$;

create or replace function current_identity() returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare
  v_uid uuid := auth.uid();
  v_emp employees%rowtype;
  v_dev devices%rowtype;
  v_dev_emp employees%rowtype;
  v_role text := null;
  v_status text := null;
  v_emp_id uuid := null;
  v_name text := null;
  v_must boolean := false;
  v_collect boolean := false;
  v_discount boolean := false;
  v_max numeric := 0;
begin
  if v_uid is null then
    return jsonb_build_object('authenticated', false, 'role', null, 'employee_id', null, 'full_name', null,
      'must_change_password', false, 'device_id', null, 'device_status', null,
      'can_collect_payments', false, 'can_discount', false, 'max_discount_pct', 0);
  end if;

  select * into v_emp from employees where auth_user_id = v_uid and role = 'admin' and active limit 1;
  if found then
    v_role := 'admin'; v_emp_id := v_emp.id; v_name := v_emp.full_name; v_must := v_emp.must_change_password;
    v_collect := true; v_discount := true; v_max := 100;
  else
    select * into v_dev from devices where auth_user_id = v_uid limit 1;
    if found then
      select * into v_dev_emp from employees where id = v_dev.employee_id limit 1;
      if v_dev.status = 'approved' and v_dev.revoked_at is null and v_dev_emp.id is not null
         and v_dev_emp.role = 'cashier' and v_dev_emp.active then
        v_role := 'cashier'; v_status := 'approved'; v_emp_id := v_dev_emp.id; v_name := v_dev_emp.full_name;
        v_collect := v_dev_emp.can_collect_payments; v_discount := v_dev_emp.can_discount; v_max := v_dev_emp.max_discount_pct;
      elsif v_dev.status = 'revoked' or v_dev.status = 'approved' then
        v_status := 'revoked';
      else
        v_status := 'pending';
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'authenticated', true,
    'role', v_role,
    'employee_id', v_emp_id,
    'full_name', v_name,
    'must_change_password', v_must,
    'device_id', v_dev.id,
    'device_status', v_status,
    'can_collect_payments', v_collect,
    'can_discount', v_discount,
    'max_discount_pct', v_max
  );
end;
$$;

create or replace function bootstrap_admin(p_full_name text) returns jsonb
language plpgsql security definer set search_path = public, auth as $$
declare v_emp employees%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in is required to create the owner account.' using errcode = '42501'; end if;
  if length(trim(coalesce(p_full_name, ''))) = 0 then raise exception 'Owner name is required.'; end if;
  if exists(select 1 from employees where role = 'admin') then
    raise exception 'The owner account already exists. Sign in with the administrator code.';
  end if;
  if exists(select 1 from employees where auth_user_id = auth.uid()) then
    raise exception 'This login is already linked to an employee profile.';
  end if;
  insert into employees (auth_user_id, full_name, role, active, can_collect_payments, can_discount, max_discount_pct, must_change_password)
  values (auth.uid(), trim(p_full_name), 'admin', true, true, true, 100, true)
  returning * into v_emp;
  perform write_audit(v_emp.id, 'owner_account_created', 'employees', v_emp.id, null, jsonb_build_object('full_name', v_emp.full_name), 'Initial owner setup');
  return jsonb_build_object('id', v_emp.id, 'full_name', v_emp.full_name, 'role', 'admin', 'must_change_password', true);
end;
$$;

create or replace function complete_password_change() returns void
language plpgsql security definer set search_path = public, auth as $$
begin
  update employees set must_change_password = false, updated_at = now()
  where auth_user_id = auth.uid() and role = 'admin' and active;
  if not found then raise exception 'Owner profile not found.' using errcode = '42501'; end if;
end;
$$;

create or replace function register_device(p_device_key text, p_device_label text) returns jsonb
language plpgsql security definer set search_path = public, auth, extensions as $$
declare v_uid uuid := auth.uid(); v_dev devices%rowtype;
begin
  if v_uid is null then raise exception 'A secure device session is required.' using errcode = '42501'; end if;
  if exists(select 1 from employees where auth_user_id = v_uid and role = 'admin') then
    raise exception 'The owner login cannot be registered as a cashier device.';
  end if;
  select * into v_dev from devices where auth_user_id = v_uid limit 1;
  if found then
    update devices set device_label = coalesce(nullif(trim(p_device_label), ''), device_label), last_seen_at = now()
    where id = v_dev.id returning * into v_dev;
  else
    insert into devices (auth_user_id, device_key_hash, device_label, status)
    values (v_uid, encode(digest(coalesce(p_device_key, ''), 'sha256'), 'hex'), coalesce(nullif(trim(p_device_label), ''), 'Shop device'), 'pending')
    returning * into v_dev;
  end if;
  return jsonb_build_object('id', v_dev.id, 'status', v_dev.status, 'device_label', v_dev.device_label, 'employee_id', v_dev.employee_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Read models. Views run as owner and deliberately restrict rows and columns.
-- ---------------------------------------------------------------------------
create view product_catalog as
select p.id, p.sku, p.name, p.category_id, c.name as category_name, p.brand_id, b.name as brand_name,
       p.model, p.selling_price, p.low_stock_threshold, p.supplier_id, p.description, p.track_imei,
       p.active, coalesce(ps.quantity, 0)::integer as quantity, p.created_at, p.updated_at
from products p
join categories c on c.id = p.category_id
join brands b on b.id = p.brand_id
left join product_stock ps on ps.product_id = p.id
where is_staff();

create view product_catalog_admin as
select p.id, p.sku, p.name, p.category_id, c.name as category_name, p.brand_id, b.name as brand_name,
       p.model, p.selling_price, p.low_stock_threshold, p.supplier_id, p.description, p.track_imei,
       p.active, coalesce(ps.quantity, 0)::integer as quantity, p.created_at, p.updated_at,
       coalesce(pc.wholesale_price, 0)::numeric as wholesale_price,
       (p.selling_price - coalesce(pc.wholesale_price, 0))::numeric as profit_per_unit,
       case when p.selling_price > 0
            then round(((p.selling_price - coalesce(pc.wholesale_price, 0)) / p.selling_price * 100)::numeric, 2)
            else 0 end as profit_margin,
       coalesce((select sum(si.quantity) from sale_items si join sales s on s.id = si.sale_id
                 where si.product_id = p.id and s.status = 'completed'), 0)::bigint as units_sold,
       round(coalesce(ps.quantity, 0) * coalesce(pc.wholesale_price, 0), 2) as stock_cost,
       round(coalesce(ps.quantity, 0) * p.selling_price, 2) as retail_value
from products p
join categories c on c.id = p.category_id
join brands b on b.id = p.brand_id
left join product_costs pc on pc.product_id = p.id
left join product_stock ps on ps.product_id = p.id
where is_admin();

create view customer_balances as
select c.id, c.full_name, c.phone, c.phone2, c.address, c.notes, c.created_at,
       coalesce(sum(ca.balance) filter (where ca.status = 'active'), 0)::numeric as balance,
       count(ca.id) filter (where ca.status = 'active')::bigint as active_credit_accounts
from customers c
left join customer_accounts ca on ca.customer_id = c.id
where is_staff()
group by c.id;

create view customer_accounts_view as
select ca.id, ca.customer_id, c.full_name as customer_name, c.phone as customer_phone,
       ca.sale_id, s.bill_no, ca.account_type::text, ca.sale_total, ca.advance, ca.financed_amount,
       ca.paid_since, ca.balance, ca.status::text, ca.opened_at, ca.settled_at,
       (select min(i.due_date) from installments i where i.account_id = ca.id and i.amount_paid < i.amount_due) as next_due_date,
       (select count(*) from installments i where i.account_id = ca.id)::bigint as installments_total,
       (select count(*) from installments i where i.account_id = ca.id and i.amount_paid >= i.amount_due)::bigint as installments_paid,
       (select count(*) from installments i where i.account_id = ca.id and i.amount_paid < i.amount_due and i.due_date < karachi_today())::bigint as overdue_count,
       (select string_agg(si.product_name_snapshot || ' × ' || si.quantity::text, ', ' order by si.created_at)
        from sale_items si where si.sale_id = ca.sale_id) as product_summary
from customer_accounts ca
join customers c on c.id = ca.customer_id
join sales s on s.id = ca.sale_id
where is_admin() or staff_can_collect();

create view installments_view as
select i.id, i.account_id, i.seq, i.due_date, i.amount_due, i.amount_paid,
       case
         when i.amount_paid >= i.amount_due then 'paid'
         when i.due_date < karachi_today() then 'overdue'
         when i.due_date = karachi_today() then 'due_today'
         when i.amount_paid > 0 then 'partial'
         else 'upcoming'
       end::text as status,
       greatest(0, i.amount_due - i.amount_paid)::numeric as remaining
from installments i
where is_admin() or staff_can_collect();

create view customer_payment_history as
select p.id, p.customer_id, p.customer_account_id as account_id, p.amount, p.method::text,
       p.reference, p.paid_at, p.received_by, e.full_name as received_by_name
from payments p
left join employees e on e.id = p.received_by
where p.customer_account_id is not null and (is_admin() or staff_can_collect());

create view vendor_balances as
select v.id, v.name, v.company, v.phone, v.address, v.opening_balance, v.active, v.created_at,
       coalesce(sum(l.amount) filter (where l.entry_type = 'purchase'), 0)::numeric as total_purchases,
       coalesce(-sum(l.amount) filter (where l.entry_type = 'payment'), 0)::numeric as total_payments,
       coalesce(sum(l.amount), 0)::numeric as balance
from vendors v
left join vendor_ledger l on l.vendor_id = v.id
where is_admin()
group by v.id;

create view purchases_view as
select p.id, p.vendor_id, v.name as vendor_name, p.invoice_no, p.purchase_date, p.subtotal, p.discount, p.total,
       coalesce((select sum(a.amount) from vendor_payment_allocations a where a.purchase_id = p.id), 0)::numeric as amount_paid,
       (p.total
        - coalesce((select sum(a.amount) from vendor_payment_allocations a where a.purchase_id = p.id), 0)
        - coalesce((select sum(r.total) from purchase_returns r where r.purchase_id = p.id), 0))::numeric as balance,
       p.notes, p.created_by, p.created_at
from purchases p
join vendors v on v.id = p.vendor_id
where is_admin();

create view purchase_items_view as
select pi.id, pi.purchase_id, pi.product_id, pi.product_name_snapshot as product_name, pi.sku_snapshot as sku,
       pi.quantity, pi.unit_cost, pi.line_total, pi.created_at,
       coalesce((select sum(pr.quantity) from purchase_returns pr where pr.purchase_id = pi.purchase_id and pr.product_id = pi.product_id), 0)::bigint as returned_quantity
from purchase_items pi
where is_admin();

create view purchase_returns_view as
select pr.id, pr.purchase_id, pr.product_id, pi.product_name_snapshot as product_name, pr.quantity,
       pr.unit_cost, pr.total, pr.reason, pr.return_date, pr.created_by, pr.created_at
from purchase_returns pr
join purchase_items pi on pi.purchase_id = pr.purchase_id and pi.product_id = pr.product_id
where is_admin();

create view purchase_payments_view as
select a.id, a.payment_id, a.purchase_id, a.amount, p.method::text, p.reference, p.paid_at, p.created_at
from vendor_payment_allocations a
join payments p on p.id = a.payment_id
where is_admin();

create view vendor_payment_history as
select p.id, p.vendor_id, p.amount, p.method::text, p.reference, p.paid_at, p.purchase_id,
       e.full_name as received_by_name
from payments p
left join employees e on e.id = p.received_by
where p.vendor_id is not null and p.direction = 'out' and is_admin();

create view sales_view as
select s.id, s.bill_no, s.transaction_id, s.created_at, s.cashier_id, e.full_name as cashier_name,
       s.customer_id, c.full_name as customer_name, s.subtotal, s.discount, s.total,
       s.cost_total, s.gross_profit, s.amount_paid, s.credit_amount, s.payment_status::text,
       s.sale_type, s.status::text, s.business_date, s.notes,
       coalesce((select string_agg(si.product_name_snapshot || ' × ' || si.quantity::text, ', ' order by si.created_at)
                 from sale_items si where si.sale_id = s.id), '') as items_summary,
       coalesce((select sum(si.quantity) from sale_items si where si.sale_id = s.id), 0)::bigint as total_qty,
       (select string_agg(distinct p.method::text, ',') from payments p where p.sale_id = s.id and p.direction = 'in') as payment_methods,
       coalesce((select sum(r.amount) from refunds r where r.sale_id = s.id and r.status = 'approved'), 0)::numeric as refund_amount
from sales s
join employees e on e.id = s.cashier_id
left join customers c on c.id = s.customer_id
where is_admin();

create view cashier_sales as
select s.id, s.bill_no, s.transaction_id, s.created_at, s.cashier_id, e.full_name as cashier_name,
       s.customer_id, c.full_name as customer_name, s.subtotal, s.discount, s.total,
       s.amount_paid, s.credit_amount, s.payment_status::text, s.sale_type, s.status::text,
       s.business_date, s.notes,
       coalesce((select string_agg(si.product_name_snapshot || ' × ' || si.quantity::text, ', ' order by si.created_at)
                 from sale_items si where si.sale_id = s.id), '') as items_summary,
       coalesce((select sum(si.quantity) from sale_items si where si.sale_id = s.id), 0)::bigint as total_qty,
       (select string_agg(distinct p.method::text, ',') from payments p where p.sale_id = s.id and p.direction = 'in') as payment_methods,
       coalesce((select sum(r.amount) from refunds r where r.sale_id = s.id and r.status = 'approved'), 0)::numeric as refund_amount
from sales s
join employees e on e.id = s.cashier_id
left join customers c on c.id = s.customer_id
where s.cashier_id = current_employee_id() and is_staff();

create view cashier_sale_items as
select si.id, si.sale_id, si.product_id, si.product_name_snapshot, si.sku_snapshot, si.brand_snapshot,
       si.quantity, si.unit_price, si.line_total, si.created_at
from sale_items si
join sales s on s.id = si.sale_id
where s.cashier_id = current_employee_id() and is_staff();

create view cashier_sale_payments as
select p.id, p.sale_id, p.method::text, p.amount, p.reference, p.paid_at
from payments p
join sales s on s.id = p.sale_id
where s.cashier_id = current_employee_id() and is_staff() and p.direction = 'in';

create view expenses_view as
select e.id, e.category, e.amount, e.expense_date, e.description, e.payment_method::text,
       e.recorded_by, e.created_at, emp.full_name as created_by_name
from expenses e
left join employees emp on emp.id = e.recorded_by
where is_admin();

create view devices_admin_view as
select d.id, d.device_label, d.status::text, d.employee_id, e.full_name as employee_name,
       d.created_at, d.approved_at, d.revoked_at, d.last_seen_at
from devices d
left join employees e on e.id = d.employee_id
where is_admin();

create view audit_logs_view as
select a.id, a.employee_id, e.full_name as employee_name, a.action, a.entity, a.entity_id,
       a.details, a.created_at
from audit_logs a
left join employees e on e.id = a.employee_id
where is_admin();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table employees enable row level security;
alter table devices enable row level security;
alter table categories enable row level security;
alter table brands enable row level security;
alter table vendors enable row level security;
alter table shop_settings enable row level security;
alter table products enable row level security;
alter table product_costs enable row level security;
alter table product_stock enable row level security;
alter table stock_movements enable row level security;
alter table customers enable row level security;
alter table customer_private enable row level security;
alter table sales enable row level security;
alter table sale_items enable row level security;
alter table customer_accounts enable row level security;
alter table installments enable row level security;
alter table purchases enable row level security;
alter table purchase_items enable row level security;
alter table purchase_returns enable row level security;
alter table payments enable row level security;
alter table installment_allocations enable row level security;
alter table vendor_payment_allocations enable row level security;
alter table vendor_ledger enable row level security;
alter table customer_ledger enable row level security;
alter table refunds enable row level security;
alter table expenses enable row level security;
alter table cash_sessions enable row level security;
alter table cash_adjustments enable row level security;
alter table audit_logs enable row level security;

create policy employees_select on employees for select to authenticated using (is_admin() or id = current_employee_id());
create policy devices_select on devices for select to authenticated using (is_admin() or auth_user_id = auth.uid());
create policy categories_select on categories for select to authenticated using (is_staff());
create policy categories_write on categories for all to authenticated using (is_admin()) with check (is_admin());
create policy brands_select on brands for select to authenticated using (is_staff());
create policy brands_write on brands for all to authenticated using (is_admin()) with check (is_admin());
create policy shop_settings_select on shop_settings for select to authenticated using (is_staff());
create policy products_select on products for select to authenticated using (is_staff());
create policy product_costs_select on product_costs for select to authenticated using (is_admin());
create policy product_stock_select on product_stock for select to authenticated using (is_staff());
create policy customers_select on customers for select to authenticated using (is_staff());

-- Admin-only tables: direct reads are further restricted by RLS; writes happen only through secure RPCs.
do $$
declare t text;
begin
  foreach t in array array[
    'vendors','stock_movements','customer_private','sales','sale_items','customer_accounts','installments',
    'purchases','purchase_items','purchase_returns','payments','installment_allocations',
    'vendor_payment_allocations','vendor_ledger','customer_ledger','refunds','expenses','cash_sessions',
    'cash_adjustments','audit_logs'
  ] loop
    execute format('create policy %I on %I for select to authenticated using (is_admin())', t || '_admin_select', t);
  end loop;
end;
$$;

-- Table privileges. RLS does the row filtering; writes are not granted except catalog management.
revoke all on all tables in schema public from anon, authenticated;
grant select on all tables in schema public to authenticated;
grant insert, update, delete on categories, brands to authenticated;

-- View privileges.
revoke all on product_catalog, product_catalog_admin, customer_balances, customer_accounts_view,
  installments_view, customer_payment_history, vendor_balances, purchases_view, purchase_items_view,
  purchase_returns_view, purchase_payments_view, vendor_payment_history, sales_view, cashier_sales,
  cashier_sale_items, cashier_sale_payments, expenses_view, devices_admin_view, audit_logs_view
  from anon, authenticated;
grant select on product_catalog, product_catalog_admin, customer_balances, customer_accounts_view,
  installments_view, customer_payment_history, vendor_balances, purchases_view, purchase_items_view,
  purchase_returns_view, purchase_payments_view, vendor_payment_history, sales_view, cashier_sales,
  cashier_sale_items, cashier_sale_payments, expenses_view, devices_admin_view, audit_logs_view
  to authenticated;
