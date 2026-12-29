-- Complete business export, receipt hardening and explicit function privileges

create or replace function sale_receipt(p_sale_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'sale_id', s.id, 'bill_no', s.bill_no, 'transaction_id', s.transaction_id, 'created_at', s.created_at,
    'cashier_name', e.full_name, 'customer_name', c.full_name, 'customer_phone', c.phone,
    'subtotal', s.subtotal, 'discount', s.discount, 'total', s.total, 'amount_paid', s.amount_paid,
    'credit_amount', s.credit_amount, 'payment_status', s.payment_status::text, 'sale_type', s.sale_type, 'status', s.status::text,
    'items', coalesce((select jsonb_agg(jsonb_build_object('product_name', si.product_name_snapshot, 'quantity', si.quantity, 'unit_price', si.unit_price, 'line_total', si.line_total) order by si.created_at)
                       from sale_items si where si.sale_id = s.id), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('method', p.method::text, 'amount', p.amount, 'reference', p.reference) order by p.created_at)
                          from payments p where p.sale_id = s.id and p.direction = 'in'), '[]'::jsonb),
    'account', (select jsonb_build_object('type', ca.account_type::text, 'balance', ca.balance,
        'next_due_date', (select min(i.due_date) from installments i where i.account_id = ca.id and i.amount_paid < i.amount_due),
        'installment_count', (select count(*) from installments i where i.account_id = ca.id),
        'installment_amount', (select round(avg(i.amount_due), 2) from installments i where i.account_id = ca.id))
      from customer_accounts ca where ca.sale_id = s.id),
    'shop', (select jsonb_build_object('name', ss.shop_name, 'address', ss.address, 'phone', ss.phone, 'footer', ss.receipt_footer) from shop_settings ss where ss.id = 1)
  )
  from sales s join employees e on e.id = s.cashier_id left join customers c on c.id = s.customer_id
  where s.id = p_sale_id and (is_admin() or s.cashier_id = current_employee_id())
$$;

create or replace function payment_receipt(p_payment_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'payment_id', p.id, 'account_id', p.customer_account_id, 'customer_name', c.full_name, 'customer_phone', c.phone,
    'amount', p.amount, 'method', p.method::text, 'reference', p.reference, 'paid_at', p.paid_at,
    'remaining_balance', ca.balance, 'account_status', ca.status::text, 'received_by', e.full_name,
    'allocations', coalesce((select jsonb_agg(jsonb_build_object('seq', i.seq, 'due_date', i.due_date, 'amount', ia.amount) order by i.seq)
                             from installment_allocations ia join installments i on i.id = ia.installment_id where ia.payment_id = p.id), '[]'::jsonb),
    'shop', (select jsonb_build_object('name', ss.shop_name, 'address', ss.address, 'phone', ss.phone, 'footer', ss.receipt_footer) from shop_settings ss where ss.id = 1)
  )
  from payments p join customer_accounts ca on ca.id = p.customer_account_id join customers c on c.id = ca.customer_id
  left join employees e on e.id = p.received_by
  where p.id = p_payment_id and (is_admin() or staff_can_collect())
$$;

create or replace function export_business_data() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_emp uuid := require_admin();
begin
  return jsonb_build_object(
    'exported_at', now(),
    'exported_by', (select full_name from employees where id = v_emp),
    'schema_version', 1,
    'shop_settings', coalesce((select jsonb_agg(to_jsonb(x) order by x.id) from (select * from shop_settings) x), '[]'::jsonb),
    'categories', coalesce((select jsonb_agg(to_jsonb(x) order by x.name) from (select * from categories) x), '[]'::jsonb),
    'brands', coalesce((select jsonb_agg(to_jsonb(x) order by x.name) from (select * from brands) x), '[]'::jsonb),
    'employees', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from
      (select id, full_name, role::text as role, active, can_collect_payments, can_discount, max_discount_pct, created_at, updated_at from employees) x), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from
      (select p.*, pc.wholesale_price, ps.quantity from products p left join product_costs pc on pc.product_id = p.id left join product_stock ps on ps.product_id = p.id) x), '[]'::jsonb),
    'product_costs', coalesce((select jsonb_agg(to_jsonb(x) order by x.product_id) from (select * from product_costs) x), '[]'::jsonb),
    'stock_movements', coalesce((select jsonb_agg(to_jsonb(x) order by x.occurred_at) from (select * from stock_movements) x), '[]'::jsonb),
    'sales', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from (select * from sales) x), '[]'::jsonb),
    'sale_items', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from (select * from sale_items) x), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from (select * from payments) x), '[]'::jsonb),
    'purchases', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from (select * from purchases) x), '[]'::jsonb),
    'purchase_items', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from (select * from purchase_items) x), '[]'::jsonb),
    'purchase_returns', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from (select * from purchase_returns) x), '[]'::jsonb),
    'customers', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from
      (select c.*, cp.cnic from customers c left join customer_private cp on cp.customer_id = c.id) x), '[]'::jsonb),
    'customer_accounts', coalesce((select jsonb_agg(to_jsonb(x) order by x.opened_at) from (select * from customer_accounts) x), '[]'::jsonb),
    'installments', coalesce((select jsonb_agg(to_jsonb(x) order by x.account_id, x.seq) from (select * from installments) x), '[]'::jsonb),
    'installment_allocations', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from (select * from installment_allocations) x), '[]'::jsonb),
    'customer_ledger', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from (select * from customer_ledger) x), '[]'::jsonb),
    'vendors', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from (select * from vendors) x), '[]'::jsonb),
    'vendor_ledger', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from (select * from vendor_ledger) x), '[]'::jsonb),
    'vendor_payment_allocations', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from (select * from vendor_payment_allocations) x), '[]'::jsonb),
    'expenses', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from (select * from expenses) x), '[]'::jsonb),
    'refunds', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from (select * from refunds) x), '[]'::jsonb),
    'cash_sessions', coalesce((select jsonb_agg(to_jsonb(x) order by x.business_date) from (select * from cash_sessions) x), '[]'::jsonb),
    'cash_adjustments', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from (select * from cash_adjustments) x), '[]'::jsonb),
    'audit_logs', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at) from (select * from audit_logs) x), '[]'::jsonb)
  );
end;
$$;

-- Remove default PUBLIC execute rights from every function in the public schema.
revoke execute on all functions in schema public from public;
revoke execute on all functions in schema public from anon;
revoke execute on all functions in schema public from authenticated;

-- Only these functions are callable without a session.
grant execute on function system_status() to anon, authenticated;

-- Row Level Security helper functions must be callable by signed-in roles.
grant execute on function karachi_today() to authenticated;
grant execute on function local_day_start(date) to authenticated;
grant execute on function current_employee_id() to authenticated;
grant execute on function is_admin() to authenticated;
grant execute on function is_cashier() to authenticated;
grant execute on function is_staff() to authenticated;
grant execute on function staff_can_collect() to authenticated;

-- Authenticated business RPCs. Every function performs its own role checks.
grant execute on function current_identity() to authenticated;
grant execute on function bootstrap_admin(text) to authenticated;
grant execute on function complete_password_change() to authenticated;
grant execute on function register_device(text, text) to authenticated;
grant execute on function save_product(uuid, text, text, uuid, uuid, text, numeric, numeric, integer, integer, uuid, text, boolean) to authenticated;
grant execute on function adjust_stock(uuid, integer, text, text, numeric) to authenticated;
grant execute on function create_customer(text, text, text, text, text, text) to authenticated;
grant execute on function create_sale(uuid, jsonb, numeric, jsonb, uuid, text, integer, text, integer, date, text) to authenticated;
grant execute on function sale_receipt(uuid) to authenticated;
grant execute on function payment_receipt(uuid) to authenticated;
grant execute on function collect_customer_payment(uuid, numeric, text, text, uuid, uuid) to authenticated;
grant execute on function adjust_customer_balance(uuid, numeric, text) to authenticated;
grant execute on function customer_khata_dashboard(date) to authenticated;
grant execute on function create_vendor(text, text, text, text, numeric) to authenticated;
grant execute on function create_purchase(uuid, text, date, jsonb, numeric, text, text, text, uuid) to authenticated;
grant execute on function pay_vendor(uuid, uuid, numeric, text, text, uuid) to authenticated;
grant execute on function create_purchase_return(uuid, uuid, integer, text) to authenticated;
grant execute on function record_expense(text, numeric, date, text, text) to authenticated;
grant execute on function cash_summary(date) to authenticated;
grant execute on function open_cash_session(date, numeric) to authenticated;
grant execute on function close_cash_session(date, numeric, text) to authenticated;
grant execute on function record_cash_adjustment(date, text, numeric, text) to authenticated;
grant execute on function process_refund(uuid, numeric, text, boolean, text, uuid) to authenticated;
grant execute on function stock_as_of(date) to authenticated;
grant execute on function stock_item_report(uuid, date, date) to authenticated;
grant execute on function sales_report_summary(date, date) to authenticated;
grant execute on function cashier_sales_summary(date, date) to authenticated;
grant execute on function dashboard_summary(date) to authenticated;
grant execute on function analytics_summary(date, date, date) to authenticated;
grant execute on function create_employee(text, boolean, boolean, numeric) to authenticated;
grant execute on function update_employee(uuid, text, boolean, boolean, boolean, numeric) to authenticated;
grant execute on function approve_device(uuid, uuid) to authenticated;
grant execute on function revoke_device(uuid) to authenticated;
grant execute on function employee_activity(uuid, integer) to authenticated;
grant execute on function update_shop_settings(text, text, text, text, integer) to authenticated;
grant execute on function export_business_data() to authenticated;
