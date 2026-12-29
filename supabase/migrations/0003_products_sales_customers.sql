-- Products, stock adjustments, customers, customer khata and atomic POS sales

create or replace function save_product(
  p_id uuid default null,
  p_sku text default null,
  p_name text default null,
  p_category_id uuid default null,
  p_brand_id uuid default null,
  p_model text default null,
  p_wholesale_price numeric default null,
  p_selling_price numeric default null,
  p_initial_quantity integer default 0,
  p_low_stock_threshold integer default 5,
  p_supplier_id uuid default null,
  p_description text default null,
  p_track_imei boolean default false
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := require_admin();
  v_old products%rowtype;
  v_new products%rowtype;
  v_old_cost numeric := null;
  v_id uuid;
begin
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'Product name is required.'; end if;
  if p_category_id is null or not exists(select 1 from categories where id = p_category_id) then raise exception 'Choose a valid category.'; end if;
  if p_brand_id is null or not exists(select 1 from brands where id = p_brand_id) then raise exception 'Choose a valid company or brand.'; end if;
  if p_supplier_id is not null and not exists(select 1 from vendors where id = p_supplier_id) then raise exception 'Selected supplier does not exist.'; end if;
  if p_wholesale_price is null or p_wholesale_price < 0 then raise exception 'Wholesale price must be zero or greater.'; end if;
  if p_selling_price is null or p_selling_price < 0 then raise exception 'Selling price must be zero or greater.'; end if;
  if p_low_stock_threshold is null or p_low_stock_threshold < 0 then raise exception 'Low-stock threshold cannot be negative.'; end if;

  if p_id is null then
    if length(trim(coalesce(p_sku, ''))) = 0 then raise exception 'Internal SKU is required.'; end if;
    if p_initial_quantity is null or p_initial_quantity < 0 then raise exception 'Initial quantity must be zero or greater.'; end if;
    if exists(select 1 from products where lower(sku) = lower(trim(p_sku))) then raise exception 'This SKU is already used by another product.'; end if;

    insert into products (sku, name, category_id, brand_id, model, selling_price, low_stock_threshold, supplier_id, description, track_imei)
    values (trim(p_sku), trim(p_name), p_category_id, p_brand_id, nullif(trim(coalesce(p_model, '')), ''),
            round(p_selling_price, 2), p_low_stock_threshold, p_supplier_id, nullif(trim(coalesce(p_description, '')), ''), coalesce(p_track_imei, false))
    returning * into v_new;
    v_id := v_new.id;

    insert into product_costs (product_id, wholesale_price) values (v_id, round(p_wholesale_price, 2));

    if p_initial_quantity > 0 then
      insert into stock_movements (product_id, qty_delta, movement_type, unit_cost, reason, employee_id, reference_type, reference_id)
      values (v_id, p_initial_quantity, 'initial', round(p_wholesale_price, 2), 'Initial stock on product creation', v_emp, 'product', v_id);
    end if;

    perform write_audit(v_emp, 'product_created', 'products', v_id, null,
      jsonb_build_object('name', v_new.name, 'sku', v_new.sku, 'wholesale_price', round(p_wholesale_price, 2),
        'selling_price', v_new.selling_price, 'initial_quantity', p_initial_quantity, 'low_stock_threshold', v_new.low_stock_threshold),
      'Product created with opening stock');
    return jsonb_build_object('id', v_id, 'sku', v_new.sku, 'name', v_new.name);
  else
    select * into v_old from products where id = p_id for update;
    if not found then raise exception 'Product not found.'; end if;
    if exists(select 1 from products where lower(sku) = lower(trim(coalesce(p_sku, ''))) and id <> p_id) then
      raise exception 'This SKU is already used by another product.';
    end if;
    select wholesale_price into v_old_cost from product_costs where product_id = p_id;

    update products set sku = coalesce(nullif(trim(coalesce(p_sku, '')), ''), sku), name = trim(p_name),
      category_id = p_category_id, brand_id = p_brand_id, model = nullif(trim(coalesce(p_model, '')), ''),
      selling_price = round(p_selling_price, 2), low_stock_threshold = p_low_stock_threshold,
      supplier_id = p_supplier_id, description = nullif(trim(coalesce(p_description, '')), ''),
      track_imei = coalesce(p_track_imei, false)
    where id = p_id returning * into v_new;

    insert into product_costs (product_id, wholesale_price, updated_at) values (p_id, round(p_wholesale_price, 2), now())
    on conflict (product_id) do update set wholesale_price = excluded.wholesale_price, updated_at = now();

    perform write_audit(v_emp, 'product_updated', 'products', p_id,
      jsonb_build_object('sku', v_old.sku, 'name', v_old.name, 'selling_price', v_old.selling_price,
        'wholesale_price', v_old_cost, 'low_stock_threshold', v_old.low_stock_threshold, 'category_id', v_old.category_id, 'brand_id', v_old.brand_id),
      jsonb_build_object('sku', v_new.sku, 'name', v_new.name, 'selling_price', v_new.selling_price,
        'wholesale_price', round(p_wholesale_price, 2), 'low_stock_threshold', v_new.low_stock_threshold, 'category_id', v_new.category_id, 'brand_id', v_new.brand_id),
      'Product details or prices edited; historical sales are unchanged');
    return jsonb_build_object('id', p_id, 'sku', v_new.sku, 'name', v_new.name);
  end if;
end;
$$;

create or replace function adjust_stock(
  p_product_id uuid,
  p_qty_delta integer,
  p_movement_type text,
  p_reason text,
  p_unit_cost numeric default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := require_admin();
  v_qty integer;
  v_type stock_movement_type;
  v_cost numeric;
  v_move stock_movements%rowtype;
  v_after integer;
begin
  if p_qty_delta is null or p_qty_delta = 0 then raise exception 'Stock change cannot be zero.'; end if;
  if p_movement_type not in ('adjustment', 'customer_return', 'damage', 'loss', 'supplier_return') then
    raise exception 'Unsupported manual stock movement type.';
  end if;
  if p_movement_type = 'customer_return' and p_qty_delta < 0 then raise exception 'Customer return must add stock.'; end if;
  if p_movement_type in ('damage', 'loss', 'supplier_return') and p_qty_delta > 0 then raise exception 'This movement type must remove stock.'; end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'A reason is required for every stock adjustment.'; end if;
  select quantity into v_qty from product_stock where product_id = p_product_id for update;
  if not found then raise exception 'Product not found.'; end if;
  select wholesale_price into v_cost from product_costs where product_id = p_product_id;
  v_type := p_movement_type::stock_movement_type;
  insert into stock_movements (product_id, qty_delta, movement_type, unit_cost, reason, employee_id, reference_type)
  values (p_product_id, p_qty_delta, v_type, coalesce(p_unit_cost, v_cost), trim(p_reason), v_emp, 'manual')
  returning * into v_move;
  select quantity into v_after from product_stock where product_id = p_product_id;
  perform write_audit(v_emp, 'stock_adjusted', 'products', p_product_id,
    jsonb_build_object('quantity_before', v_qty), jsonb_build_object('quantity_after', v_after, 'qty_delta', p_qty_delta, 'movement_type', p_movement_type, 'reason', trim(p_reason)),
    'Stock movement recorded');
  return jsonb_build_object('movement_id', v_move.id, 'quantity', v_after);
end;
$$;

create or replace function create_customer(
  p_full_name text,
  p_phone text,
  p_address text default null,
  p_cnic text default null,
  p_notes text default null,
  p_phone2 text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_emp uuid := require_staff(); v_c customers%rowtype;
begin
  if length(trim(coalesce(p_full_name, ''))) = 0 then raise exception 'Customer name is required.'; end if;
  if length(trim(coalesce(p_phone, ''))) = 0 then raise exception 'Customer phone number is required.'; end if;
  insert into customers (full_name, phone, phone2, address, notes, created_by)
  values (trim(p_full_name), trim(p_phone), nullif(trim(coalesce(p_phone2, '')), ''), nullif(trim(coalesce(p_address, '')), ''),
          nullif(trim(coalesce(p_notes, '')), ''), v_emp)
  returning * into v_c;
  if nullif(trim(coalesce(p_cnic, '')), '') is not null then
    insert into customer_private (customer_id, cnic) values (v_c.id, trim(p_cnic));
  end if;
  perform write_audit(v_emp, 'customer_created', 'customers', v_c.id, null,
    jsonb_build_object('full_name', v_c.full_name, 'phone', v_c.phone), 'Customer added');
  return jsonb_build_object('id', v_c.id, 'full_name', v_c.full_name, 'phone', v_c.phone, 'address', v_c.address, 'phone2', v_c.phone2, 'notes', v_c.notes);
end;
$$;

create or replace function sale_receipt(p_sale_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'sale_id', s.id,
    'bill_no', s.bill_no,
    'transaction_id', s.transaction_id,
    'created_at', s.created_at,
    'cashier_name', e.full_name,
    'customer_name', c.full_name,
    'customer_phone', c.phone,
    'subtotal', s.subtotal,
    'discount', s.discount,
    'total', s.total,
    'amount_paid', s.amount_paid,
    'credit_amount', s.credit_amount,
    'payment_status', s.payment_status::text,
    'sale_type', s.sale_type,
    'status', s.status::text,
    'items', coalesce((select jsonb_agg(jsonb_build_object('product_name', si.product_name_snapshot, 'quantity', si.quantity, 'unit_price', si.unit_price, 'line_total', si.line_total) order by si.created_at)
                       from sale_items si where si.sale_id = s.id), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(jsonb_build_object('method', p.method::text, 'amount', p.amount, 'reference', p.reference) order by p.created_at)
                          from payments p where p.sale_id = s.id and p.direction = 'in'), '[]'::jsonb),
    'account', (select jsonb_build_object(
        'type', ca.account_type::text,
        'balance', ca.balance,
        'next_due_date', (select min(i.due_date) from installments i where i.account_id = ca.id and i.amount_paid < i.amount_due),
        'installment_count', (select count(*) from installments i where i.account_id = ca.id),
        'installment_amount', (select round(avg(i.amount_due), 2) from installments i where i.account_id = ca.id)
      ) from customer_accounts ca where ca.sale_id = s.id),
    'shop', (select jsonb_build_object('name', ss.shop_name, 'address', ss.address, 'phone', ss.phone, 'footer', ss.receipt_footer) from shop_settings ss where ss.id = 1)
  )
  from sales s
  join employees e on e.id = s.cashier_id
  left join customers c on c.id = s.customer_id
  where s.id = p_sale_id
$$;

create or replace function create_sale(
  p_client_transaction_id uuid,
  p_items jsonb,
  p_discount numeric default 0,
  p_payments jsonb default '[]'::jsonb,
  p_customer_id uuid default null,
  p_credit_type text default null,
  p_installment_count integer default null,
  p_interval_unit text default null,
  p_interval_count integer default null,
  p_first_due_date date default null,
  p_notes text default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := require_staff();
  v_emp_row employees%rowtype;
  v_existing sales%rowtype;
  v_sale sales%rowtype;
  v_item record;
  v_pay_record record;
  v_prod_name text; v_prod_sku text; v_prod_brand text; v_price numeric; v_cost numeric; v_stock integer; v_active boolean;
  v_line_total numeric; v_line_cost numeric; v_line_profit numeric;
  v_subtotal numeric := 0; v_cogs numeric := 0; v_discount numeric; v_total numeric;
  v_paid numeric := 0; v_credit numeric; v_pay_amount numeric;
  v_lines jsonb := '[]'::jsonb; v_pay_lines jsonb := '[]'::jsonb;
  v_seen uuid[] := array[]::uuid[];
  v_customer customers%rowtype;
  v_account customer_accounts%rowtype;
  v_count integer; v_interval_count integer; v_base numeric; v_amount numeric; v_due date;
  v_index integer;
begin
  if p_client_transaction_id is null then raise exception 'A unique client transaction ID is required.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client_transaction_id::text, 0));
  select * into v_existing from sales where transaction_id = p_client_transaction_id;
  if found then
    if not is_admin() and v_existing.cashier_id <> v_emp then raise exception 'This transaction ID belongs to another bill.' using errcode = '42501'; end if;
    return sale_receipt(v_existing.id);
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one product to the bill.';
  end if;
  select * into v_emp_row from employees where id = v_emp;

  for v_item in select * from jsonb_to_recordset(p_items) as x(product_id uuid, quantity integer) order by product_id loop
    if v_item.product_id is null or v_item.quantity is null or v_item.quantity <= 0 then raise exception 'Every sale line needs a product and a quantity greater than zero.'; end if;
    if v_item.product_id = any(v_seen) then raise exception 'The same product was added twice. Combine it into one line.'; end if;
    v_seen := array_append(v_seen, v_item.product_id);

    select p.name, p.sku, b.name, p.selling_price, pc.wholesale_price, ps.quantity, p.active
      into v_prod_name, v_prod_sku, v_prod_brand, v_price, v_cost, v_stock, v_active
    from product_stock ps
    join products p on p.id = ps.product_id
    join product_costs pc on pc.product_id = p.id
    left join brands b on b.id = p.brand_id
    where ps.product_id = v_item.product_id
    for update of ps, p, pc;
    if not found then raise exception 'A product on this bill no longer exists.'; end if;
    if not v_active then raise exception 'Product % is inactive and cannot be sold.', v_prod_name; end if;
    if v_stock < v_item.quantity then raise exception 'Insufficient stock for %: available %, requested %.', v_prod_name, v_stock, v_item.quantity; end if;

    v_line_total := round(v_item.quantity * v_price, 2);
    v_line_cost := round(v_item.quantity * v_cost, 2);
    v_line_profit := round(v_line_total - v_line_cost, 2);
    v_subtotal := v_subtotal + v_line_total;
    v_cogs := v_cogs + v_line_cost;
    v_lines := v_lines || jsonb_build_object(
      'product_id', v_item.product_id, 'product_name', v_prod_name, 'sku', v_prod_sku, 'brand', v_prod_brand,
      'quantity', v_item.quantity, 'unit_price', v_price, 'unit_cost', v_cost,
      'line_total', v_line_total, 'cost_total', v_line_cost, 'profit', v_line_profit
    );
  end loop;

  v_subtotal := round(v_subtotal, 2);
  v_cogs := round(v_cogs, 2);
  v_discount := round(coalesce(p_discount, 0), 2);
  if v_discount < 0 or v_discount > v_subtotal then raise exception 'Discount must be between zero and the bill subtotal.'; end if;
  if v_discount > 0 and not is_admin() then
    if not v_emp_row.can_discount then raise exception 'Your account is not permitted to give discounts.' using errcode = '42501'; end if;
    if v_subtotal > 0 and (v_discount / v_subtotal * 100) > v_emp_row.max_discount_pct + 0.001 then
      raise exception 'Discount exceeds your permitted limit of % percent.', v_emp_row.max_discount_pct using errcode = '42501';
    end if;
  end if;
  v_total := round(v_subtotal - v_discount, 2);
  if v_total <= 0 then raise exception 'Sale total must be greater than zero.'; end if;

  if p_payments is not null and jsonb_typeof(p_payments) <> 'array' then raise exception 'Payments must be a list.'; end if;
  for v_pay_record in select * from jsonb_to_recordset(coalesce(p_payments, '[]'::jsonb)) as x(method text, amount numeric, reference text) loop
    v_pay_amount := round(coalesce(v_pay_record.amount, 0), 2);
    if v_pay_amount <= 0 then raise exception 'Every payment line must be greater than zero.'; end if;
    if v_pay_record.method not in ('cash', 'easypaisa', 'jazzcash', 'bank_transfer', 'other') then raise exception 'Unsupported payment method.'; end if;
    v_paid := v_paid + v_pay_amount;
    v_pay_lines := v_pay_lines || jsonb_build_object('method', v_pay_record.method, 'amount', v_pay_amount, 'reference', nullif(trim(coalesce(v_pay_record.reference, '')), ''));
  end loop;
  v_paid := round(v_paid, 2);
  if v_paid > v_total + 0.009 then raise exception 'Payment total is greater than the bill total.'; end if;
  if v_paid > v_total then v_paid := v_total; end if;
  v_credit := round(v_total - v_paid, 2);

  if v_credit > 0 then
    if p_customer_id is null then raise exception 'Select or add a customer for a credit sale.'; end if;
    select * into v_customer from customers where id = p_customer_id;
    if not found then raise exception 'Selected customer does not exist.'; end if;
    if p_credit_type is null or p_credit_type not in ('udhaar', 'installment') then raise exception 'Choose simple udhaar or installments for the unpaid amount.'; end if;
    if p_credit_type = 'installment' then
      if p_installment_count is null or p_installment_count < 2 or p_installment_count > 240 then raise exception 'Installment count must be between 2 and 240.'; end if;
      if p_interval_unit not in ('day', 'week', 'month') then raise exception 'Installment interval must be days, weeks or months.'; end if;
      if p_interval_count is null or p_interval_count < 1 or p_interval_count > 365 then raise exception 'Installment interval must be between 1 and 365.'; end if;
      if p_first_due_date is null then raise exception 'Choose the first installment due date.'; end if;
    end if;
  else
    p_credit_type := null;
  end if;

  insert into sales (transaction_id, cashier_id, customer_id, subtotal, discount, total, cost_total, gross_profit, amount_paid, credit_amount, payment_status, sale_type, notes)
  values (p_client_transaction_id, v_emp, p_customer_id, v_subtotal, v_discount, v_total, v_cogs, round(v_total - v_cogs, 2), v_paid, v_credit,
          case when v_credit = 0 then 'paid'::payment_status when v_paid = 0 then 'credit'::payment_status else 'partial'::payment_status end,
          case when v_credit > 0 then 'credit' else 'cash' end, nullif(trim(coalesce(p_notes, '')), ''))
  returning * into v_sale;

  for v_item in select value from jsonb_array_elements(v_lines) loop
    insert into sale_items (sale_id, product_id, product_name_snapshot, sku_snapshot, brand_snapshot, quantity, unit_price, unit_cost, line_total, cost_total, profit)
    values (v_sale.id, (v_item.value->>'product_id')::uuid, v_item.value->>'product_name', v_item.value->>'sku', v_item.value->>'brand',
            (v_item.value->>'quantity')::integer, (v_item.value->>'unit_price')::numeric, (v_item.value->>'unit_cost')::numeric,
            (v_item.value->>'line_total')::numeric, (v_item.value->>'cost_total')::numeric, (v_item.value->>'profit')::numeric);
    insert into stock_movements (product_id, qty_delta, movement_type, unit_cost, reason, employee_id, reference_type, reference_id)
    values ((v_item.value->>'product_id')::uuid, -(v_item.value->>'quantity')::integer, 'sale', (v_item.value->>'unit_cost')::numeric,
            'Sale bill #' || v_sale.bill_no, v_emp, 'sale', v_sale.id);
  end loop;

  for v_item in select value from jsonb_array_elements(v_pay_lines) loop
    insert into payments (direction, method, amount, sale_id, customer_id, received_by, reference, business_date)
    values ('in', (v_item.value->>'method')::payment_method, (v_item.value->>'amount')::numeric, v_sale.id, p_customer_id, v_emp,
            nullif(v_item.value->>'reference', ''), v_sale.business_date);
  end loop;

  if v_credit > 0 then
    insert into customer_accounts (customer_id, sale_id, account_type, sale_total, advance, financed_amount, paid_since, balance, status)
    values (p_customer_id, v_sale.id, p_credit_type::account_type, v_total, v_paid, v_credit, 0, v_credit, 'active')
    returning * into v_account;

    insert into customer_ledger (customer_id, account_id, entry_type, debit, credit, balance_after, sale_id, notes, created_by)
    values (p_customer_id, v_account.id, 'sale', v_total, 0, v_total, v_sale.id, 'Credit sale bill #' || v_sale.bill_no, v_emp);
    if v_paid > 0 then
      insert into customer_ledger (customer_id, account_id, entry_type, debit, credit, balance_after, sale_id, notes, created_by)
      values (p_customer_id, v_account.id, 'advance', 0, v_paid, v_credit, v_sale.id, 'Advance paid at sale', v_emp);
    end if;

    if p_credit_type = 'installment' then
      v_count := p_installment_count;
      v_interval_count := p_interval_count;
      v_base := trunc(v_credit / v_count, 2);
      if v_base <= 0 then raise exception 'The credit amount is too small to divide into this many installments.'; end if;
      v_due := p_first_due_date;
      for v_index in 1..v_count loop
        if v_index < v_count then v_amount := v_base; else v_amount := round(v_credit - (v_base * (v_count - 1)), 2); end if;
        if v_amount <= 0 then raise exception 'Installment schedule cannot contain a zero amount.'; end if;
        insert into installments (account_id, seq, due_date, amount_due) values (v_account.id, v_index, v_due, v_amount);
        if p_interval_unit = 'month' then v_due := (v_due + make_interval(months => v_interval_count))::date;
        elsif p_interval_unit = 'week' then v_due := (v_due + make_interval(days => v_interval_count * 7))::date;
        else v_due := (v_due + make_interval(days => v_interval_count))::date;
        end if;
      end loop;
    end if;
  end if;

  perform write_audit(v_emp, 'sale_created', 'sales', v_sale.id, null,
    jsonb_build_object('bill_no', v_sale.bill_no, 'total', v_total, 'gross_profit', round(v_total - v_cogs, 2), 'credit_amount', v_credit,
      'customer_id', p_customer_id, 'items', jsonb_array_length(v_lines)), 'POS sale completed');

  return sale_receipt(v_sale.id);
end;
$$;

create or replace function payment_receipt(p_payment_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'payment_id', p.id,
    'account_id', p.customer_account_id,
    'customer_name', c.full_name,
    'customer_phone', c.phone,
    'amount', p.amount,
    'method', p.method::text,
    'reference', p.reference,
    'paid_at', p.paid_at,
    'remaining_balance', ca.balance,
    'account_status', ca.status::text,
    'received_by', e.full_name,
    'allocations', coalesce((select jsonb_agg(jsonb_build_object('seq', i.seq, 'due_date', i.due_date, 'amount', ia.amount) order by i.seq)
                             from installment_allocations ia join installments i on i.id = ia.installment_id where ia.payment_id = p.id), '[]'::jsonb),
    'shop', (select jsonb_build_object('name', ss.shop_name, 'address', ss.address, 'phone', ss.phone, 'footer', ss.receipt_footer) from shop_settings ss where ss.id = 1)
  )
  from payments p
  join customer_accounts ca on ca.id = p.customer_account_id
  join customers c on c.id = ca.customer_id
  left join employees e on e.id = p.received_by
  where p.id = p_payment_id
$$;

create or replace function collect_customer_payment(
  p_account_id uuid,
  p_amount numeric,
  p_method text,
  p_reference text default null,
  p_client_request_id uuid default null,
  p_installment_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := require_collect();
  v_existing payments%rowtype;
  v_account customer_accounts%rowtype;
  v_amount numeric; v_new_balance numeric; v_payment payments%rowtype;
  v_inst installments%rowtype; v_loop installments%rowtype; v_take numeric; v_left numeric; v_inst_seq integer;
begin
  if p_client_request_id is null then raise exception 'A unique payment request ID is required.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client_request_id::text, 0));
  select * into v_existing from payments where client_request_id = p_client_request_id;
  if found then
    if v_existing.customer_account_id is distinct from p_account_id then raise exception 'This payment request ID belongs to another account.'; end if;
    return payment_receipt(v_existing.id);
  end if;
  v_amount := round(coalesce(p_amount, 0), 2);
  if v_amount <= 0 then raise exception 'Payment amount must be greater than zero.'; end if;
  if p_method not in ('cash', 'easypaisa', 'jazzcash', 'bank_transfer', 'other') then raise exception 'Unsupported payment method.'; end if;

  select * into v_account from customer_accounts where id = p_account_id for update;
  if not found then raise exception 'Customer account not found.'; end if;
  if v_account.status <> 'active' or v_account.balance <= 0 then raise exception 'This account is already fully settled.'; end if;
  if v_amount > v_account.balance + 0.009 then raise exception 'Payment cannot exceed the outstanding balance of %.', v_account.balance; end if;

  if p_installment_id is not null then
    select * into v_inst from installments where id = p_installment_id for update;
    if not found or v_inst.account_id <> v_account.id then raise exception 'Installment does not belong to this account.'; end if;
    if v_inst.amount_paid >= v_inst.amount_due then raise exception 'This installment is already fully paid.'; end if;
    if v_amount > (v_inst.amount_due - v_inst.amount_paid) + 0.009 then raise exception 'Payment exceeds the remaining amount on this installment.'; end if;
    v_inst_seq := v_inst.seq;
  end if;

  v_new_balance := round(v_account.balance - v_amount, 2);
  insert into payments (direction, method, amount, customer_id, customer_account_id, installment_id, received_by, reference, notes, client_request_id, business_date)
  values ('in', p_method::payment_method, v_amount, v_account.customer_id, v_account.id, p_installment_id, v_emp,
          nullif(trim(coalesce(p_reference, '')), ''), case when v_inst_seq is not null then 'Installment #' || v_inst_seq else 'Customer khata payment' end,
          p_client_request_id, karachi_today())
  returning * into v_payment;

  update customer_accounts set paid_since = paid_since + v_amount, balance = v_new_balance,
    status = case when v_new_balance <= 0 then 'settled'::account_status else 'active'::account_status end,
    settled_at = case when v_new_balance <= 0 then now() else null end
  where id = v_account.id;

  insert into customer_ledger (customer_id, account_id, entry_type, credit, balance_after, payment_id, notes, created_by)
  values (v_account.customer_id, v_account.id, 'payment', v_amount, v_new_balance, v_payment.id,
          case when v_inst_seq is not null then 'Payment for installment #' || v_inst_seq else 'Payment received' end, v_emp);

  v_left := v_amount;
  if p_installment_id is not null then
    update installments set amount_paid = amount_paid + v_amount,
      paid_at = case when amount_paid + v_amount >= amount_due then now() else null end
    where id = p_installment_id;
    insert into installment_allocations (payment_id, installment_id, amount) values (v_payment.id, p_installment_id, v_amount);
  else
    for v_loop in select * from installments where account_id = v_account.id and amount_paid < amount_due order by due_date, seq for update loop
      exit when v_left <= 0;
      v_take := least(v_left, v_loop.amount_due - v_loop.amount_paid);
      if v_take > 0 then
        update installments set amount_paid = amount_paid + v_take,
          paid_at = case when amount_paid + v_take >= amount_due then now() else null end
        where id = v_loop.id;
        insert into installment_allocations (payment_id, installment_id, amount) values (v_payment.id, v_loop.id, v_take);
        v_left := round(v_left - v_take, 2);
      end if;
    end loop;
  end if;

  perform write_audit(v_emp, 'customer_payment_collected', 'customer_accounts', v_account.id,
    jsonb_build_object('balance', v_account.balance), jsonb_build_object('balance', v_new_balance, 'amount', v_amount, 'method', p_method, 'payment_id', v_payment.id),
    'Customer payment collected');
  return payment_receipt(v_payment.id);
end;
$$;

create or replace function adjust_customer_balance(
  p_account_id uuid,
  p_amount_delta numeric,
  p_reason text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_emp uuid := require_admin(); v_account customer_accounts%rowtype; v_delta numeric; v_new numeric;
begin
  v_delta := round(coalesce(p_amount_delta, 0), 2);
  if v_delta = 0 then raise exception 'Adjustment amount cannot be zero.'; end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then raise exception 'A reason is required for every account adjustment.'; end if;
  select * into v_account from customer_accounts where id = p_account_id for update;
  if not found then raise exception 'Customer account not found.'; end if;
  v_new := round(v_account.balance + v_delta, 2);
  if v_new < 0 then raise exception 'Adjustment cannot reduce the balance below zero. Current balance is %.', v_account.balance; end if;
  update customer_accounts set balance = v_new,
    status = case when v_new <= 0 then 'settled'::account_status else 'active'::account_status end,
    settled_at = case when v_new <= 0 then now() else null end
  where id = p_account_id;
  insert into customer_ledger (customer_id, account_id, entry_type, debit, credit, balance_after, notes, created_by)
  values (v_account.customer_id, p_account_id, 'adjustment', case when v_delta > 0 then v_delta else 0 end, case when v_delta < 0 then abs(v_delta) else 0 end,
          v_new, trim(p_reason), v_emp);
  perform write_audit(v_emp, 'customer_balance_adjusted', 'customer_accounts', p_account_id,
    jsonb_build_object('balance', v_account.balance), jsonb_build_object('balance', v_new, 'delta', v_delta), trim(p_reason));
  return jsonb_build_object('account_id', p_account_id, 'balance', v_new);
end;
$$;

create or replace function customer_khata_dashboard(p_today date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_today date := coalesce(p_today, karachi_today());
  v_week_start date := date_trunc('week', coalesce(p_today, karachi_today()))::date;
  v_month_start date := date_trunc('month', coalesce(p_today, karachi_today()))::date;
begin
  if not staff_can_collect() then raise exception 'Customer khata access is not permitted for this employee.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'total_customers', (select count(distinct customer_id) from customer_accounts where status = 'active' and balance > 0),
    'total_udhaar', coalesce((select sum(balance) from customer_accounts where status = 'active' and account_type = 'udhaar'), 0),
    'total_installment', coalesce((select sum(balance) from customer_accounts where status = 'active' and account_type = 'installment'), 0),
    'payments_today', coalesce((select sum(amount) from payments where customer_account_id is not null and direction = 'in' and business_date = v_today), 0),
    'payments_week', coalesce((select sum(amount) from payments where customer_account_id is not null and direction = 'in' and business_date between v_week_start and v_today), 0),
    'payments_month', coalesce((select sum(amount) from payments where customer_account_id is not null and direction = 'in' and business_date between v_month_start and v_today), 0),
    'overdue_customers', (select count(distinct ca.customer_id) from customer_accounts ca join installments i on i.account_id = ca.id
                          where ca.status = 'active' and i.amount_paid < i.amount_due and i.due_date < v_today),
    'upcoming_installments', (select count(*) from installments i join customer_accounts ca on ca.id = i.account_id
                              where ca.status = 'active' and i.amount_paid < i.amount_due and i.due_date between v_today and v_today + 7),
    'upcoming_amount', coalesce((select sum(i.amount_due - i.amount_paid) from installments i join customer_accounts ca on ca.id = i.account_id
                                 where ca.status = 'active' and i.amount_paid < i.amount_due and i.due_date between v_today and v_today + 7), 0),
    'fully_paid', (select count(*) from customer_accounts where status = 'settled')
  );
end;
$$;
