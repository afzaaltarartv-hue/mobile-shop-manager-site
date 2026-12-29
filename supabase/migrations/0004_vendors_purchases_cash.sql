-- Vendor khata, purchasing, expenses, daily cash and refunds

create or replace function vendor_balance(p_vendor_id uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(sum(amount), 0)::numeric from vendor_ledger where vendor_id = p_vendor_id
$$;

create or replace function purchase_outstanding(p_purchase_id uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select (p.total
    - coalesce((select sum(a.amount) from vendor_payment_allocations a where a.purchase_id = p.id), 0)
    - coalesce((select sum(r.total) from purchase_returns r where r.purchase_id = p.id), 0))::numeric
  from purchases p where p.id = p_purchase_id
$$;

create or replace function create_vendor(
  p_name text, p_company text default null, p_phone text default null, p_address text default null, p_opening_balance numeric default 0
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_emp uuid := require_admin(); v_v vendors%rowtype; v_open numeric := round(coalesce(p_opening_balance, 0), 2);
begin
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'Vendor name is required.'; end if;
  if v_open < 0 then raise exception 'Opening payable cannot be negative.'; end if;
  insert into vendors (name, company, phone, address, opening_balance)
  values (trim(p_name), nullif(trim(coalesce(p_company, '')), ''), nullif(trim(coalesce(p_phone, '')), ''),
          nullif(trim(coalesce(p_address, '')), ''), v_open)
  returning * into v_v;
  if v_open > 0 then
    insert into vendor_ledger (vendor_id, entry_type, amount, balance_after, notes, created_by)
    values (v_v.id, 'opening', v_open, v_open, 'Opening payable balance', v_emp);
  end if;
  perform write_audit(v_emp, 'vendor_created', 'vendors', v_v.id, null, jsonb_build_object('name', v_v.name, 'opening_balance', v_open), 'Vendor added');
  return jsonb_build_object('id', v_v.id, 'name', v_v.name, 'balance', v_open);
end;
$$;

create or replace function create_purchase(
  p_vendor_id uuid,
  p_invoice_no text default null,
  p_purchase_date date default null,
  p_items jsonb default null,
  p_amount_paid numeric default 0,
  p_payment_method text default 'cash',
  p_payment_reference text default null,
  p_notes text default null,
  p_client_request_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := require_admin();
  v_existing purchases%rowtype;
  v_vendor vendors%rowtype; v_purchase purchases%rowtype;
  v_item record; v_line record;
  v_qty integer; v_cost numeric; v_line_total numeric;
  v_subtotal numeric := 0; v_date date := coalesce(p_purchase_date, karachi_today());
  v_paid numeric; v_bal numeric; v_payment payments%rowtype; v_prod_name text; v_prod_sku text;
  v_seen uuid[] := array[]::uuid[]; v_lines jsonb := '[]'::jsonb;
begin
  if p_client_request_id is null then raise exception 'A unique purchase request ID is required.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client_request_id::text, 0));
  select * into v_existing from purchases where client_request_id = p_client_request_id;
  if found then return jsonb_build_object('id', v_existing.id, 'total', v_existing.total, 'amount_paid', v_existing.amount_paid); end if;

  if v_date > karachi_today() then raise exception 'Purchase date cannot be in the future.'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then raise exception 'Add at least one product to the purchase.'; end if;
  select * into v_vendor from vendors where id = p_vendor_id for update;
  if not found then raise exception 'Vendor not found.'; end if;
  if not v_vendor.active then raise exception 'This vendor is inactive.'; end if;

  for v_item in select * from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer, unit_cost numeric) order by product_id loop
    if v_item.product_id is null or v_item.quantity is null or v_item.quantity <= 0 then raise exception 'Every purchase line needs a product and a positive whole quantity.'; end if;
    if v_item.unit_cost is null or v_item.unit_cost < 0 then raise exception 'Wholesale cost cannot be negative.'; end if;
    if v_item.product_id = any(v_seen) then raise exception 'The same product appears twice. Combine it into one purchase line.'; end if;
    v_seen := array_append(v_seen, v_item.product_id);
    select p.name, p.sku into v_prod_name, v_prod_sku from products p where p.id = v_item.product_id for update;
    if not found then raise exception 'A product on this purchase does not exist.'; end if;
    v_qty := v_item.quantity; v_cost := round(v_item.unit_cost, 2); v_line_total := round(v_qty * v_cost, 2);
    v_subtotal := v_subtotal + v_line_total;
    v_lines := v_lines || jsonb_build_object('product_id', v_item.product_id, 'product_name', v_prod_name, 'sku', v_prod_sku,
      'quantity', v_qty, 'unit_cost', v_cost, 'line_total', v_line_total);
  end loop;
  v_subtotal := round(v_subtotal, 2);
  v_paid := round(coalesce(p_amount_paid, 0), 2);
  if v_paid < 0 or v_paid > v_subtotal + 0.009 then raise exception 'Amount paid must be between zero and the purchase total.'; end if;
  if v_paid > v_subtotal then v_paid := v_subtotal; end if;

  insert into purchases (vendor_id, invoice_no, purchase_date, subtotal, discount, total, amount_paid, notes, created_by, client_request_id)
  values (p_vendor_id, nullif(trim(coalesce(p_invoice_no, '')), ''), v_date, v_subtotal, 0, v_subtotal, v_paid,
          nullif(trim(coalesce(p_notes, '')), ''), v_emp, p_client_request_id)
  returning * into v_purchase;

  for v_item in select value from jsonb_array_elements(v_lines) loop
    insert into purchase_items (purchase_id, product_id, product_name_snapshot, sku_snapshot, quantity, unit_cost, line_total)
    values (v_purchase.id, (v_item.value->>'product_id')::uuid, v_item.value->>'product_name', v_item.value->>'sku',
            (v_item.value->>'quantity')::integer, (v_item.value->>'unit_cost')::numeric, (v_item.value->>'line_total')::numeric);
    insert into product_costs (product_id, wholesale_price, updated_at) values ((v_item.value->>'product_id')::uuid, (v_item.value->>'unit_cost')::numeric, now())
    on conflict (product_id) do update set wholesale_price = excluded.wholesale_price, updated_at = now();
    insert into stock_movements (product_id, qty_delta, movement_type, unit_cost, reason, employee_id, reference_type, reference_id)
    values ((v_item.value->>'product_id')::uuid, (v_item.value->>'quantity')::integer, 'purchase', (v_item.value->>'unit_cost')::numeric,
            'Purchase invoice ' || coalesce(nullif(trim(coalesce(p_invoice_no, '')), ''), '#' || v_purchase.id::text), v_emp, 'purchase', v_purchase.id);
  end loop;

  v_bal := vendor_balance(p_vendor_id);
  insert into vendor_ledger (vendor_id, entry_type, amount, balance_after, purchase_id, notes, created_by)
  values (p_vendor_id, 'purchase', v_subtotal, v_bal + v_subtotal, v_purchase.id, 'Purchase recorded', v_emp);

  if v_paid > 0 then
    if p_payment_method not in ('cash', 'easypaisa', 'jazzcash', 'bank_transfer', 'other') then raise exception 'Unsupported payment method.'; end if;
    insert into payments (direction, method, amount, purchase_id, vendor_id, received_by, reference, notes, business_date)
    values ('out', p_payment_method::payment_method, v_paid, v_purchase.id, p_vendor_id, v_emp, nullif(trim(coalesce(p_payment_reference, '')), ''),
            'Paid at purchase', v_date)
    returning * into v_payment;
    insert into vendor_payment_allocations (payment_id, purchase_id, amount) values (v_payment.id, v_purchase.id, v_paid);
    insert into vendor_ledger (vendor_id, entry_type, amount, balance_after, purchase_id, payment_id, notes, created_by)
    values (p_vendor_id, 'payment', -v_paid, v_bal + v_subtotal - v_paid, v_purchase.id, v_payment.id, 'Paid at purchase', v_emp);
  end if;

  perform write_audit(v_emp, 'purchase_created', 'purchases', v_purchase.id, null,
    jsonb_build_object('vendor_id', p_vendor_id, 'invoice_no', v_purchase.invoice_no, 'total', v_subtotal, 'amount_paid', v_paid), 'Purchase recorded and stock received');
  return jsonb_build_object('id', v_purchase.id, 'total', v_subtotal, 'amount_paid', v_paid, 'balance', v_subtotal - v_paid);
end;
$$;

create or replace function pay_vendor(
  p_vendor_id uuid,
  p_purchase_id uuid default null,
  p_amount numeric default null,
  p_method text default 'cash',
  p_reference text default null,
  p_client_request_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := require_admin();
  v_existing payments%rowtype; v_vendor vendors%rowtype; v_payment payments%rowtype;
  v_amount numeric; v_balance numeric; v_outstanding numeric; v_left numeric; v_take numeric; v_purch purchases%rowtype;
begin
  if p_client_request_id is null then raise exception 'A unique payment request ID is required.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client_request_id::text, 0));
  select * into v_existing from payments where client_request_id = p_client_request_id;
  if found then return jsonb_build_object('payment_id', v_existing.id, 'amount', v_existing.amount); end if;
  v_amount := round(coalesce(p_amount, 0), 2);
  if v_amount <= 0 then raise exception 'Payment amount must be greater than zero.'; end if;
  if p_method not in ('cash', 'easypaisa', 'jazzcash', 'bank_transfer', 'other') then raise exception 'Unsupported payment method.'; end if;
  select * into v_vendor from vendors where id = p_vendor_id for update;
  if not found then raise exception 'Vendor not found.'; end if;
  v_balance := vendor_balance(p_vendor_id);
  if v_balance <= 0 then raise exception 'This vendor has no outstanding payable.'; end if;
  if v_amount > v_balance + 0.009 then raise exception 'Payment cannot exceed the vendor payable of %.', v_balance; end if;

  if p_purchase_id is not null then
    select * into v_purch from purchases where id = p_purchase_id for update;
    if not found or v_purch.vendor_id <> p_vendor_id then raise exception 'Purchase invoice does not belong to this vendor.'; end if;
    v_outstanding := purchase_outstanding(p_purchase_id);
    if v_amount > v_outstanding + 0.009 then raise exception 'Payment exceeds this invoice balance of %.', v_outstanding; end if;
  end if;

  insert into payments (direction, method, amount, purchase_id, vendor_id, received_by, reference, notes, client_request_id, business_date)
  values ('out', p_method::payment_method, v_amount, p_purchase_id, p_vendor_id, v_emp, nullif(trim(coalesce(p_reference, '')), ''),
          'Vendor payment', p_client_request_id, karachi_today())
  returning * into v_payment;

  if p_purchase_id is not null then
    insert into vendor_payment_allocations (payment_id, purchase_id, amount) values (v_payment.id, p_purchase_id, v_amount);
  else
    v_left := v_amount;
    for v_purch in select p.* from purchases p where p.vendor_id = p_vendor_id and purchase_outstanding(p.id) > 0.009 order by p.purchase_date, p.id for update loop
      exit when v_left <= 0;
      v_take := least(v_left, purchase_outstanding(v_purch.id));
      if v_take > 0 then
        insert into vendor_payment_allocations (payment_id, purchase_id, amount) values (v_payment.id, v_purch.id, v_take);
        v_left := round(v_left - v_take, 2);
      end if;
    end loop;
  end if;

  insert into vendor_ledger (vendor_id, entry_type, amount, balance_after, purchase_id, payment_id, notes, created_by)
  values (p_vendor_id, 'payment', -v_amount, v_balance - v_amount, p_purchase_id, v_payment.id, 'Vendor payment', v_emp);
  perform write_audit(v_emp, 'vendor_payment_made', 'vendors', p_vendor_id,
    jsonb_build_object('balance', v_balance), jsonb_build_object('balance', v_balance - v_amount, 'amount', v_amount, 'payment_id', v_payment.id), 'Vendor paid');
  return jsonb_build_object('payment_id', v_payment.id, 'amount', v_amount, 'vendor_balance', v_balance - v_amount);
end;
$$;

create or replace function create_purchase_return(
  p_purchase_id uuid, p_product_id uuid, p_quantity integer, p_reason text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := require_admin();
  v_purch purchases%rowtype; v_item purchase_items%rowtype; v_ret purchase_returns%rowtype;
  v_returned integer; v_qty integer; v_total numeric; v_bal numeric;
begin
  if p_quantity is null or p_quantity <= 0 then raise exception 'Return quantity must be a whole number greater than zero.'; end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'A reason is required for a supplier return.'; end if;
  select * into v_purch from purchases where id = p_purchase_id;
  if not found then raise exception 'Purchase invoice not found.'; end if;
  perform 1 from vendors where id = v_purch.vendor_id for update;
  select * into v_item from purchase_items where purchase_id = p_purchase_id and product_id = p_product_id for update;
  if not found then raise exception 'This product is not on the selected purchase.'; end if;
  select coalesce(sum(quantity), 0) into v_returned from purchase_returns where purchase_id = p_purchase_id and product_id = p_product_id;
  if p_quantity > (v_item.quantity - v_returned) then raise exception 'Only % units of this item can still be returned.', v_item.quantity - v_returned; end if;
  v_qty := p_quantity; v_total := round(v_qty * v_item.unit_cost, 2);

  insert into purchase_returns (purchase_id, product_id, quantity, unit_cost, total, reason, created_by)
  values (p_purchase_id, p_product_id, v_qty, v_item.unit_cost, v_total, trim(p_reason), v_emp)
  returning * into v_ret;

  insert into stock_movements (product_id, qty_delta, movement_type, unit_cost, reason, employee_id, reference_type, reference_id)
  values (p_product_id, -v_qty, 'supplier_return', v_item.unit_cost, 'Supplier return: ' || trim(p_reason), v_emp, 'purchase_return', v_ret.id);

  v_bal := vendor_balance(v_purch.vendor_id);
  insert into vendor_ledger (vendor_id, entry_type, amount, balance_after, purchase_id, return_id, notes, created_by)
  values (v_purch.vendor_id, 'return', -v_total, v_bal - v_total, p_purchase_id, v_ret.id, trim(p_reason), v_emp);
  perform write_audit(v_emp, 'purchase_return_recorded', 'purchases', p_purchase_id,
    null, jsonb_build_object('product_id', p_product_id, 'quantity', v_qty, 'total', v_total, 'return_id', v_ret.id), trim(p_reason));
  return jsonb_build_object('return_id', v_ret.id, 'total', v_total);
end;
$$;

create or replace function record_expense(
  p_category text, p_amount numeric, p_expense_date date default null, p_description text default null, p_payment_method text default 'cash'
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_emp uuid := require_admin(); v_e expenses%rowtype; v_date date := coalesce(p_expense_date, karachi_today()); v_amount numeric := round(coalesce(p_amount, 0), 2);
begin
  if length(trim(coalesce(p_category, ''))) = 0 then raise exception 'Expense category is required.'; end if;
  if v_amount <= 0 then raise exception 'Expense amount must be greater than zero.'; end if;
  if v_date > karachi_today() then raise exception 'Expense date cannot be in the future.'; end if;
  if p_payment_method not in ('cash', 'easypaisa', 'jazzcash', 'bank_transfer', 'other') then raise exception 'Unsupported payment method.'; end if;
  insert into expenses (category, amount, expense_date, description, payment_method, recorded_by)
  values (trim(p_category), v_amount, v_date, nullif(trim(coalesce(p_description, '')), ''), p_payment_method::payment_method, v_emp)
  returning * into v_e;
  perform write_audit(v_emp, 'expense_recorded', 'expenses', v_e.id, null,
    jsonb_build_object('category', v_e.category, 'amount', v_e.amount, 'payment_method', p_payment_method, 'expense_date', v_e.expense_date), nullif(trim(coalesce(p_description, '')), ''));
  return jsonb_build_object('id', v_e.id);
end;
$$;

create or replace function cash_components(p_date date) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'cash_sales', coalesce((select sum(p.amount) from payments p join sales s on s.id = p.sale_id
                            where p.direction = 'in' and p.method = 'cash' and p.business_date = p_date and s.status <> 'reversed'), 0),
    'customer_collections', coalesce((select sum(p.amount) from payments p
                                      where p.direction = 'in' and p.method = 'cash' and p.customer_account_id is not null and p.business_date = p_date), 0),
    'vendor_payments', coalesce((select sum(p.amount) from payments p
                                 where p.direction = 'out' and p.method = 'cash' and (p.purchase_id is not null or p.vendor_id is not null) and p.business_date = p_date), 0),
    'cash_expenses', coalesce((select sum(e.amount) from expenses e where e.payment_method = 'cash' and e.expense_date = p_date), 0),
    'cash_refunds', coalesce((select sum(r.amount) from refunds r where r.status = 'approved' and r.method = 'cash' and r.refund_date = p_date), 0),
    'cash_withdrawals', coalesce((select sum(a.amount) from cash_adjustments a where a.adjustment_type = 'withdrawal' and a.business_date = p_date), 0),
    'cash_additions', coalesce((select sum(a.amount) from cash_adjustments a where a.adjustment_type = 'deposit' and a.business_date = p_date), 0),
    'digital_received', coalesce((select sum(p.amount) from payments p
                                  where p.direction = 'in' and p.method <> 'cash' and p.business_date = p_date
                                    and (p.sale_id is not null or p.customer_account_id is not null)), 0)
  )
$$;

create or replace function cash_summary(p_date date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_date date := coalesce(p_date, karachi_today());
  v_session cash_sessions%rowtype; v_comp jsonb; v_opening numeric := 0; v_expected numeric; v_status text := 'none';
  v_counted numeric := null; v_diff numeric := null; v_closed_by text := null;
begin
  perform require_admin();
  select * into v_session from cash_sessions where business_date = v_date;
  v_comp := cash_components(v_date);
  if found then
    v_opening := v_session.opening_cash; v_status := v_session.status::text;
    v_counted := v_session.counted_cash; v_diff := v_session.difference;
    select full_name into v_closed_by from employees where id = v_session.closed_by;
  end if;
  v_expected := v_opening + (v_comp->>'cash_sales')::numeric + (v_comp->>'customer_collections')::numeric + (v_comp->>'cash_additions')::numeric
                - (v_comp->>'vendor_payments')::numeric - (v_comp->>'cash_expenses')::numeric - (v_comp->>'cash_refunds')::numeric - (v_comp->>'cash_withdrawals')::numeric;
  if v_session.id is not null and v_session.status = 'closed' then
    v_expected := coalesce(v_session.expected_cash, v_expected);
  end if;
  return jsonb_build_object(
    'business_date', v_date, 'session_id', v_session.id, 'status', v_status,
    'opening_cash', v_opening, 'cash_sales', (v_comp->>'cash_sales')::numeric,
    'customer_collections', (v_comp->>'customer_collections')::numeric, 'cash_additions', (v_comp->>'cash_additions')::numeric,
    'vendor_payments', (v_comp->>'vendor_payments')::numeric, 'cash_expenses', (v_comp->>'cash_expenses')::numeric,
    'cash_refunds', (v_comp->>'cash_refunds')::numeric, 'cash_withdrawals', (v_comp->>'cash_withdrawals')::numeric,
    'digital_received', (v_comp->>'digital_received')::numeric, 'expected_cash', round(v_expected, 2),
    'counted_cash', v_counted, 'difference', case when v_counted is not null then round(v_counted - v_expected, 2) else null end,
    'notes', v_session.notes, 'closed_at', v_session.closed_at, 'closed_by_name', v_closed_by
  );
end;
$$;

create or replace function open_cash_session(p_date date default null, p_opening_cash numeric default 0) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_emp uuid := require_admin(); v_date date := coalesce(p_date, karachi_today()); v_s cash_sessions%rowtype; v_open numeric := round(coalesce(p_opening_cash, 0), 2);
begin
  if v_date > karachi_today() then raise exception 'A future cash day cannot be opened.'; end if;
  if v_open < 0 then raise exception 'Opening cash cannot be negative.'; end if;
  if exists(select 1 from cash_sessions where business_date = v_date) then raise exception 'A cash session already exists for this date.'; end if;
  insert into cash_sessions (business_date, opening_cash, status, opened_by) values (v_date, v_open, 'open', v_emp) returning * into v_s;
  perform write_audit(v_emp, 'cash_day_opened', 'cash_sessions', v_s.id, null, jsonb_build_object('business_date', v_date, 'opening_cash', v_open), 'Cash day started');
  return jsonb_build_object('session_id', v_s.id, 'business_date', v_date, 'opening_cash', v_open, 'status', 'open');
end;
$$;

create or replace function close_cash_session(p_date date default null, p_counted_cash numeric default null, p_notes text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := require_admin(); v_date date := coalesce(p_date, karachi_today());
  v_session cash_sessions%rowtype; v_comp jsonb; v_expected numeric; v_counted numeric := round(coalesce(p_counted_cash, 0), 2); v_diff numeric;
begin
  select * into v_session from cash_sessions where business_date = v_date for update;
  if not found then raise exception 'Start this cash day before closing it.'; end if;
  if v_session.status = 'closed' then raise exception 'This cash day is already closed.'; end if;
  if p_counted_cash is null or v_counted < 0 then raise exception 'Enter the actual counted cash as zero or greater.'; end if;
  v_comp := cash_components(v_date);
  v_expected := v_session.opening_cash + (v_comp->>'cash_sales')::numeric + (v_comp->>'customer_collections')::numeric + (v_comp->>'cash_additions')::numeric
                - (v_comp->>'vendor_payments')::numeric - (v_comp->>'cash_expenses')::numeric - (v_comp->>'cash_refunds')::numeric - (v_comp->>'cash_withdrawals')::numeric;
  v_expected := round(v_expected, 2); v_diff := round(v_counted - v_expected, 2);
  if abs(v_diff) > 0.005 and length(trim(coalesce(p_notes, ''))) = 0 then raise exception 'Explain the cash difference before closing the day.'; end if;
  update cash_sessions set expected_cash = v_expected, counted_cash = v_counted, difference = v_diff, notes = nullif(trim(coalesce(p_notes, '')), ''),
    status = 'closed', closed_by = v_emp, closed_at = now()
  where id = v_session.id;
  perform write_audit(v_emp, 'cash_day_closed', 'cash_sessions', v_session.id,
    jsonb_build_object('status', 'open'), jsonb_build_object('status', 'closed', 'expected_cash', v_expected, 'counted_cash', v_counted, 'difference', v_diff, 'notes', p_notes), 'Daily cash closed');
  return jsonb_build_object('session_id', v_session.id, 'expected_cash', v_expected, 'counted_cash', v_counted, 'difference', v_diff);
end;
$$;

create or replace function record_cash_adjustment(p_business_date date, p_adjustment_type text, p_amount numeric, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_emp uuid := require_admin(); v_date date := coalesce(p_business_date, karachi_today()); v_amount numeric := round(coalesce(p_amount, 0), 2); v_a cash_adjustments%rowtype;
begin
  if v_date > karachi_today() then raise exception 'Future cash adjustments are not allowed.'; end if;
  if p_adjustment_type not in ('withdrawal', 'deposit') then raise exception 'Adjustment must be a withdrawal or deposit.'; end if;
  if v_amount <= 0 then raise exception 'Adjustment amount must be greater than zero.'; end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'A reason is required for every cash adjustment.'; end if;
  if not exists(select 1 from cash_sessions where business_date = v_date and status = 'open') then raise exception 'The cash day must be open before adding or withdrawing cash.'; end if;
  insert into cash_adjustments (business_date, adjustment_type, amount, reason, recorded_by)
  values (v_date, p_adjustment_type::cash_adjustment_type, v_amount, trim(p_reason), v_emp) returning * into v_a;
  perform write_audit(v_emp, 'cash_adjustment_recorded', 'cash_adjustments', v_a.id, null,
    jsonb_build_object('type', p_adjustment_type, 'amount', v_amount, 'business_date', v_date), trim(p_reason));
  return jsonb_build_object('id', v_a.id);
end;
$$;

create or replace function process_refund(
  p_sale_id uuid, p_amount numeric, p_reason text, p_restock boolean default false, p_method text default 'cash', p_client_request_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := require_admin(); v_sale sales%rowtype; v_existing refunds%rowtype; v_refund refunds%rowtype;
  v_prior numeric; v_amount numeric := round(coalesce(p_amount, 0), 2); v_item sale_items%rowtype;
begin
  if p_client_request_id is not null then
    perform pg_advisory_xact_lock(hashtextextended(p_client_request_id::text, 0));
    select * into v_existing from refunds where client_request_id = p_client_request_id;
    if found then return jsonb_build_object('refund_id', v_existing.id, 'sale_id', v_existing.sale_id, 'amount', v_existing.amount); end if;
  end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'A refund reason is required.'; end if;
  if p_method not in ('cash', 'easypaisa', 'jazzcash', 'bank_transfer', 'other') then raise exception 'Unsupported refund method.'; end if;
  select * into v_sale from sales where id = p_sale_id for update;
  if not found then raise exception 'Sale not found.'; end if;
  if v_sale.status <> 'completed' then raise exception 'Only a completed sale can be refunded.'; end if;
  if v_sale.credit_amount > 0 then raise exception 'This is a credit sale. Settle the customer khata account first; credit refunds are not automatic.'; end if;
  select coalesce(sum(amount), 0) into v_prior from refunds where sale_id = p_sale_id and status = 'approved';
  if v_prior > 0 then raise exception 'This bill already has a refund recorded.'; end if;
  if abs(v_amount - v_sale.total) > 0.009 then raise exception 'Only a full refund of % is supported for this bill.', v_sale.total; end if;

  insert into refunds (sale_id, amount, reason, status, restock, method, approved_by, requested_by, client_request_id)
  values (p_sale_id, v_sale.total, trim(p_reason), 'approved', coalesce(p_restock, false), p_method::payment_method, v_emp, v_emp, p_client_request_id)
  returning * into v_refund;
  update sales set status = 'refunded' where id = p_sale_id;

  if p_restock then
    for v_item in select * from sale_items where sale_id = p_sale_id order by id loop
      insert into stock_movements (product_id, qty_delta, movement_type, unit_cost, reason, employee_id, reference_type, reference_id)
      values (v_item.product_id, v_item.quantity, 'refund', v_item.unit_cost, 'Refund restock bill #' || v_sale.bill_no, v_emp, 'refund', v_refund.id);
    end loop;
  end if;

  perform write_audit(v_emp, 'sale_refunded', 'sales', p_sale_id,
    jsonb_build_object('status', 'completed'), jsonb_build_object('status', 'refunded', 'refund_id', v_refund.id, 'amount', v_sale.total, 'restock', p_restock, 'method', p_method), trim(p_reason));
  return jsonb_build_object('refund_id', v_refund.id, 'sale_id', p_sale_id, 'bill_no', v_sale.bill_no, 'amount', v_sale.total, 'method', p_method, 'restock', p_restock);
end;
$$;
