-- Reporting functions, analytics, employee/device administration and shop settings

create or replace function sales_totals_between(p_from date, p_to date) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'revenue', coalesce((select sum(s.total) from sales s where s.status = 'completed' and s.business_date between p_from and p_to), 0),
    'gross_profit', coalesce((select sum(s.gross_profit) from sales s where s.status = 'completed' and s.business_date between p_from and p_to), 0),
    'cogs', coalesce((select sum(s.cost_total) from sales s where s.status = 'completed' and s.business_date between p_from and p_to), 0),
    'units', coalesce((select sum(si.quantity) from sale_items si join sales s on s.id = si.sale_id
                       where s.status = 'completed' and s.business_date between p_from and p_to), 0),
    'bills', coalesce((select count(*) from sales s where s.status = 'completed' and s.business_date between p_from and p_to), 0)
  )
$$;

create or replace function stock_as_of(p_date date default null)
returns table (
  product_id uuid, sku text, name text, category_id uuid, category_name text, brand_id uuid, brand_name text,
  wholesale_price numeric, selling_price numeric, low_stock_threshold integer, quantity bigint, units_sold bigint, units_sold_30d numeric
)
language plpgsql security definer set search_path = public as $$
declare v_date date := coalesce(p_date, karachi_today()); v_start timestamptz; v_end timestamptz;
begin
  perform require_admin();
  v_start := local_day_start(v_date);
  v_end := local_day_start(v_date + 1);
  return query
  select p.id, p.sku, p.name, p.category_id, c.name, p.brand_id, b.name,
    coalesce(pc.wholesale_price, 0)::numeric, p.selling_price, p.low_stock_threshold,
    coalesce(sum(sm.qty_delta) filter (where sm.occurred_at < v_end), 0)::bigint,
    coalesce(sum(case when sm.movement_type = 'sale' then -sm.qty_delta else 0 end) filter (where sm.occurred_at < v_end), 0)::bigint,
    coalesce(sum(case when sm.movement_type = 'sale' then -sm.qty_delta else 0 end) filter (where sm.occurred_at >= v_start - interval '30 days' and sm.occurred_at < v_end), 0)::numeric
  from products p
  join categories c on c.id = p.category_id
  join brands b on b.id = p.brand_id
  left join product_costs pc on pc.product_id = p.id
  left join stock_movements sm on sm.product_id = p.id
  where p.active
  group by p.id, c.name, b.name, pc.wholesale_price
  order by p.name;
end;
$$;

create or replace function stock_item_report(p_product_id uuid, p_from date default null, p_to date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := require_admin();
  v_from date := coalesce(p_from, '2000-01-01'::date);
  v_to date := coalesce(p_to, karachi_today());
  v_start timestamptz; v_end timestamptz;
  v_prod products%rowtype; v_brand text; v_cat text;
  v_opening bigint := 0; v_initial bigint := 0; v_purchased bigint := 0; v_sold bigint := 0;
  v_customer_returns bigint := 0; v_supplier_returns bigint := 0; v_damaged bigint := 0; v_lost bigint := 0; v_adjustments bigint := 0;
  v_movements jsonb := '[]'::jsonb; v_closing bigint;
begin
  if v_from > v_to then raise exception 'Report from-date cannot be after to-date.'; end if;
  select p.* into v_prod from products p where p.id = p_product_id;
  if not found then raise exception 'Product not found.'; end if;
  select c.name into v_cat from categories c where c.id = v_prod.category_id;
  select b.name into v_brand from brands b where b.id = v_prod.brand_id;
  v_start := local_day_start(v_from); v_end := local_day_start(v_to + 1);

  select coalesce(sum(qty_delta), 0) into v_opening from stock_movements where product_id = p_product_id and occurred_at < v_start;
  select
    coalesce(sum(qty_delta) filter (where movement_type = 'initial'), 0),
    coalesce(sum(qty_delta) filter (where movement_type = 'purchase' and qty_delta > 0), 0),
    coalesce(sum(-qty_delta) filter (where movement_type = 'sale'), 0),
    coalesce(sum(qty_delta) filter (where movement_type in ('customer_return', 'refund') and qty_delta > 0), 0),
    coalesce(sum(-qty_delta) filter (where movement_type = 'supplier_return'), 0),
    coalesce(sum(-qty_delta) filter (where movement_type = 'damage'), 0),
    coalesce(sum(-qty_delta) filter (where movement_type = 'loss'), 0),
    coalesce(sum(qty_delta) filter (where movement_type = 'adjustment'), 0)
  into v_initial, v_purchased, v_sold, v_customer_returns, v_supplier_returns, v_damaged, v_lost, v_adjustments
  from stock_movements where product_id = p_product_id and occurred_at >= v_start and occurred_at < v_end;

  v_closing := v_opening + v_initial + v_purchased + v_customer_returns + v_adjustments - v_sold - v_supplier_returns - v_damaged - v_lost;

  select coalesce(jsonb_agg(jsonb_build_object(
      'occurred_at', sm.occurred_at, 'type', sm.movement_type::text, 'qty_delta', sm.qty_delta,
      'unit_cost', sm.unit_cost, 'reason', sm.reason, 'employee_name', e.full_name, 'reference_type', sm.reference_type
    ) order by sm.occurred_at), '[]'::jsonb)
  into v_movements
  from stock_movements sm left join employees e on e.id = sm.employee_id
  where sm.product_id = p_product_id and sm.occurred_at >= v_start and sm.occurred_at < v_end;

  return jsonb_build_object(
    'product', jsonb_build_object('id', v_prod.id, 'name', v_prod.name, 'sku', v_prod.sku, 'brand_name', v_brand, 'category_name', v_cat),
    'opening', v_opening, 'initial', v_initial, 'purchased', v_purchased, 'sold', v_sold,
    'customer_returns', v_customer_returns, 'supplier_returns', v_supplier_returns,
    'damaged', v_damaged, 'lost', v_lost, 'adjustments', v_adjustments, 'closing', v_closing,
    'movements', v_movements
  );
end;
$$;

create or replace function sales_report_summary(p_from date default null, p_to date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_from date := coalesce(p_from, karachi_today()); v_to date := coalesce(p_to, karachi_today());
  v_totals jsonb; v_refunds numeric; v_cash numeric; v_ep numeric; v_jc numeric; v_bank numeric; v_credit numeric; v_discount numeric;
begin
  perform require_admin();
  v_totals := sales_totals_between(v_from, v_to);
  select coalesce(sum(amount), 0) into v_refunds from refunds where status = 'approved' and refund_date between v_from and v_to;
  select coalesce(sum(s.discount), 0), coalesce(sum(s.credit_amount), 0) into v_discount, v_credit from sales s where s.status = 'completed' and s.business_date between v_from and v_to;
  select
    coalesce(sum(p.amount) filter (where p.method = 'cash'), 0),
    coalesce(sum(p.amount) filter (where p.method = 'easypaisa'), 0),
    coalesce(sum(p.amount) filter (where p.method = 'jazzcash'), 0),
    coalesce(sum(p.amount) filter (where p.method = 'bank_transfer'), 0)
  into v_cash, v_ep, v_jc, v_bank
  from payments p join sales s on s.id = p.sale_id
  where p.direction = 'in' and s.status = 'completed' and s.business_date between v_from and v_to;
  return jsonb_build_object(
    'total_sales', (v_totals->>'revenue')::numeric, 'bills', (v_totals->>'bills')::bigint, 'units', (v_totals->>'units')::bigint,
    'cogs', (v_totals->>'cogs')::numeric, 'gross_profit', (v_totals->>'gross_profit')::numeric,
    'discounts', v_discount, 'refunds', v_refunds, 'cash', v_cash, 'easypaisa', v_ep, 'jazzcash', v_jc, 'bank_transfer', v_bank, 'credit_sales', v_credit
  );
end;
$$;

create or replace function cashier_sales_summary(p_from date default null, p_to date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := require_staff();
  v_from date := coalesce(p_from, karachi_today()); v_to date := coalesce(p_to, karachi_today());
  v_sales numeric; v_bills bigint; v_units bigint; v_discount numeric; v_refunds numeric; v_credit numeric;
  v_cash numeric; v_ep numeric; v_jc numeric; v_bank numeric;
begin
  select coalesce(sum(s.total), 0), count(*) into v_sales, v_bills from sales s
  where s.status = 'completed' and s.cashier_id = v_emp and s.business_date between v_from and v_to;
  select coalesce(sum(si.quantity), 0) into v_units from sale_items si join sales s on s.id = si.sale_id
  where s.status = 'completed' and s.cashier_id = v_emp and s.business_date between v_from and v_to;
  select coalesce(sum(s.discount), 0), coalesce(sum(s.credit_amount), 0) into v_discount, v_credit from sales s
  where s.status = 'completed' and s.cashier_id = v_emp and s.business_date between v_from and v_to;
  select coalesce(sum(r.amount), 0) into v_refunds from refunds r join sales s on s.id = r.sale_id
  where r.status = 'approved' and s.cashier_id = v_emp and r.refund_date between v_from and v_to;
  select coalesce(sum(p.amount) filter (where p.method = 'cash'), 0), coalesce(sum(p.amount) filter (where p.method = 'easypaisa'), 0),
         coalesce(sum(p.amount) filter (where p.method = 'jazzcash'), 0), coalesce(sum(p.amount) filter (where p.method = 'bank_transfer'), 0)
  into v_cash, v_ep, v_jc, v_bank
  from payments p join sales s on s.id = p.sale_id
  where p.direction = 'in' and s.status = 'completed' and s.cashier_id = v_emp and s.business_date between v_from and v_to;
  return jsonb_build_object('total_sales', v_sales, 'bills', v_bills, 'units', v_units, 'discounts', v_discount, 'refunds', v_refunds,
    'cash', v_cash, 'easypaisa', v_ep, 'jazzcash', v_jc, 'bank_transfer', v_bank, 'credit_sales', v_credit);
end;
$$;

create or replace function dashboard_summary(p_today date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_today date := coalesce(p_today, karachi_today());
  v_week_start date := date_trunc('week', coalesce(p_today, karachi_today()))::date;
  v_prev_week_start date := v_week_start - 7;
  v_prev_week_end date := v_week_start - 1;
  v_month_start date := date_trunc('month', coalesce(p_today, karachi_today()))::date;
  v_t jsonb; v_w jsonb; v_pw jsonb; v_m jsonb;
  v_cash numeric; v_digital numeric; v_customer_collected numeric; v_expenses numeric; v_refunds numeric; v_credit_sales numeric;
  v_comp jsonb; v_opening numeric := 0; v_expected numeric; v_udhaar numeric; v_installment numeric; v_vendor numeric;
  v_inv_products bigint; v_inv_units bigint; v_inv_cost numeric; v_inv_retail numeric;
begin
  perform require_admin();
  v_t := sales_totals_between(v_today, v_today);
  v_w := sales_totals_between(v_week_start, v_today);
  v_pw := sales_totals_between(v_prev_week_start, v_prev_week_end);
  v_m := sales_totals_between(v_month_start, v_today);

  select coalesce(sum(p.amount) filter (where p.method = 'cash'), 0),
         coalesce(sum(p.amount) filter (where p.method <> 'cash'), 0)
  into v_cash, v_digital
  from payments p join sales s on s.id = p.sale_id
  where p.direction = 'in' and p.business_date = v_today and s.status = 'completed';
  select coalesce(sum(p.amount), 0) into v_customer_collected from payments p
  where p.direction = 'in' and p.customer_account_id is not null and p.business_date = v_today;
  select coalesce(sum(amount), 0) into v_expenses from expenses where expense_date = v_today;
  select coalesce(sum(amount), 0) into v_refunds from refunds where status = 'approved' and refund_date = v_today;
  select coalesce(sum(credit_amount), 0) into v_credit_sales from sales where status = 'completed' and business_date = v_today;

  v_comp := cash_components(v_today);
  v_opening := coalesce((select opening_cash from cash_sessions where business_date = v_today), 0);
  v_expected := v_opening + (v_comp->>'cash_sales')::numeric + (v_comp->>'customer_collections')::numeric + (v_comp->>'cash_additions')::numeric
                - (v_comp->>'vendor_payments')::numeric - (v_comp->>'cash_expenses')::numeric - (v_comp->>'cash_refunds')::numeric - (v_comp->>'cash_withdrawals')::numeric;

  select coalesce(sum(balance) filter (where account_type = 'udhaar'), 0),
         coalesce(sum(balance) filter (where account_type = 'installment'), 0)
  into v_udhaar, v_installment from customer_accounts where status = 'active';
  select coalesce(sum(amount), 0) into v_vendor from vendor_ledger;

  select count(*), coalesce(sum(ps.quantity), 0), coalesce(sum(ps.quantity * coalesce(pc.wholesale_price, 0)), 0),
         coalesce(sum(ps.quantity * p.selling_price), 0)
  into v_inv_products, v_inv_units, v_inv_cost, v_inv_retail
  from products p join product_stock ps on ps.product_id = p.id left join product_costs pc on pc.product_id = p.id
  where p.active;

  return jsonb_build_object(
    'date', v_today,
    'today', jsonb_build_object(
      'sales', (v_t->>'revenue')::numeric, 'bills', (v_t->>'bills')::bigint, 'units', (v_t->>'units')::bigint,
      'gross_profit', (v_t->>'gross_profit')::numeric, 'cogs', (v_t->>'cogs')::numeric,
      'cash_received', v_cash, 'digital_received', v_digital, 'credit_sales', v_credit_sales,
      'customer_collected', v_customer_collected, 'expenses', v_expenses, 'refunds', v_refunds
    ),
    'week', jsonb_build_object(
      'revenue', (v_w->>'revenue')::numeric, 'gross_profit', (v_w->>'gross_profit')::numeric,
      'units', (v_w->>'units')::bigint, 'bills', (v_w->>'bills')::bigint,
      'previous_revenue', (v_pw->>'revenue')::numeric, 'previous_gross_profit', (v_pw->>'gross_profit')::numeric,
      'previous_units', (v_pw->>'units')::bigint, 'previous_bills', (v_pw->>'bills')::bigint
    ),
    'month', jsonb_build_object(
      'revenue', (v_m->>'revenue')::numeric, 'gross_profit', (v_m->>'gross_profit')::numeric,
      'units', (v_m->>'units')::bigint, 'bills', (v_m->>'bills')::bigint,
      'top_products', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'units', x.units, 'revenue', x.revenue, 'profit', x.profit) order by x.units desc)
          from (select si.product_name_snapshot as name, sum(si.quantity)::bigint as units, sum(si.line_total) as revenue, sum(si.profit) as profit
                from sale_items si join sales s on s.id = si.sale_id
                where s.status = 'completed' and s.business_date between v_month_start and v_today
                group by si.product_name_snapshot order by units desc limit 5) x), '[]'::jsonb),
      'category_sales', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'revenue', x.revenue, 'units', x.units) order by x.revenue desc)
          from (select c.name as name, sum(si.line_total) as revenue, sum(si.quantity)::bigint as units
                from sale_items si join sales s on s.id = si.sale_id join products p on p.id = si.product_id join categories c on c.id = p.category_id
                where s.status = 'completed' and s.business_date between v_month_start and v_today
                group by c.name order by revenue desc limit 5) x), '[]'::jsonb),
      'outstanding_customer', coalesce((select sum(balance) from customer_accounts where status = 'active'), 0),
      'vendor_payable', v_vendor
    ),
    'inventory', jsonb_build_object(
      'unique_products', v_inv_products, 'units', v_inv_units, 'stock_cost', round(v_inv_cost, 2), 'retail_value', round(v_inv_retail, 2),
      'low_stock', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'quantity', ps.quantity, 'low_stock_threshold', p.low_stock_threshold) order by ps.quantity)
          from products p join product_stock ps on ps.product_id = p.id
          where p.active and ps.quantity > 0 and ps.quantity <= p.low_stock_threshold), '[]'::jsonb),
      'out_of_stock', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) order by p.name)
          from products p join product_stock ps on ps.product_id = p.id where p.active and ps.quantity <= 0), '[]'::jsonb)
    ),
    'cash', jsonb_build_object(
      'cash_expected_today', round(v_expected, 2), 'digital_today', v_digital,
      'customer_outstanding', v_udhaar, 'installment_receivable', v_installment,
      'overdue_installments', (select count(*) from installments i join customer_accounts ca on ca.id = i.account_id
                               where ca.status = 'active' and i.amount_paid < i.amount_due and i.due_date < v_today),
      'vendor_outstanding', v_vendor
    )
  );
end;
$$;

create or replace function analytics_summary(p_from date default null, p_to date default null, p_today date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := require_admin();
  v_today date := coalesce(p_today, karachi_today());
  v_from date := coalesce(p_from, date_trunc('month', coalesce(p_today, karachi_today()))::date);
  v_to date := coalesce(p_to, karachi_today());
  v_week_start date := date_trunc('week', coalesce(p_today, karachi_today()))::date;
  v_month_start date := date_trunc('month', coalesce(p_today, karachi_today()))::date;
  v_year_start date := date_trunc('year', coalesce(p_today, karachi_today()))::date;
  v_totals jsonb; v_revenue numeric; v_cogs numeric; v_profit numeric; v_expenses numeric; v_cash numeric;
begin
  if v_from > v_to then raise exception 'Analytics from-date cannot be after to-date.'; end if;
  v_totals := sales_totals_between(v_from, v_to);
  v_revenue := (v_totals->>'revenue')::numeric; v_cogs := (v_totals->>'cogs')::numeric; v_profit := (v_totals->>'gross_profit')::numeric;
  select coalesce(sum(amount), 0) into v_expenses from expenses where expense_date between v_from and v_to;
  select coalesce(sum(p.amount), 0) into v_cash from payments p
  where p.direction = 'in' and p.business_date between v_from and v_to and (p.sale_id is not null or p.customer_account_id is not null);

  return jsonb_build_object(
    'period', jsonb_build_object(
      'revenue', v_revenue, 'cogs', v_cogs, 'gross_profit', v_profit, 'expenses', v_expenses, 'net_profit', round(v_profit - v_expenses, 2),
      'discounts', coalesce((select sum(discount) from sales where status = 'completed' and business_date between v_from and v_to), 0),
      'refunds', coalesce((select sum(amount) from refunds where status = 'approved' and refund_date between v_from and v_to), 0),
      'bills', (v_totals->>'bills')::bigint, 'units', (v_totals->>'units')::bigint,
      'avg_bill', case when (v_totals->>'bills')::bigint > 0 then round(v_revenue / (v_totals->>'bills')::bigint, 2) else 0 end,
      'credit_sales', coalesce((select sum(credit_amount) from sales where status = 'completed' and business_date between v_from and v_to), 0),
      'cash_collected', v_cash, 'receivables', coalesce((select sum(balance) from customer_accounts where status = 'active'), 0)
    ),
    'snapshots', jsonb_build_object(
      'today', (sales_totals_between(v_today, v_today)->>'revenue')::numeric,
      'week', (sales_totals_between(v_week_start, v_today)->>'revenue')::numeric,
      'month', (sales_totals_between(v_month_start, v_today)->>'revenue')::numeric,
      'year', (sales_totals_between(v_year_start, v_today)->>'revenue')::numeric
    ),
    'top_sold', coalesce((select jsonb_agg(jsonb_build_object('product_id', x.product_id, 'name', x.name, 'category', x.category, 'brand', x.brand, 'units', x.units, 'revenue', x.revenue, 'profit', x.profit) order by x.units desc)
        from (select p.id as product_id, p.name, c.name as category, b.name as brand, sum(si.quantity)::bigint as units, sum(si.line_total) as revenue, sum(si.profit) as profit
              from sale_items si join sales s on s.id = si.sale_id join products p on p.id = si.product_id
              join categories c on c.id = p.category_id join brands b on b.id = p.brand_id
              where s.status = 'completed' and s.business_date between v_from and v_to
              group by p.id, p.name, c.name, b.name order by units desc limit 10) x), '[]'::jsonb),
    'top_profit', coalesce((select jsonb_agg(jsonb_build_object('product_id', x.product_id, 'name', x.name, 'category', x.category, 'brand', x.brand, 'units', x.units, 'revenue', x.revenue, 'profit', x.profit) order by x.profit desc)
        from (select p.id as product_id, p.name, c.name as category, b.name as brand, sum(si.quantity)::bigint as units, sum(si.line_total) as revenue, sum(si.profit) as profit
              from sale_items si join sales s on s.id = si.sale_id join products p on p.id = si.product_id
              join categories c on c.id = p.category_id join brands b on b.id = p.brand_id
              where s.status = 'completed' and s.business_date between v_from and v_to
              group by p.id, p.name, c.name, b.name order by profit desc limit 10) x), '[]'::jsonb),
    'slow_moving', coalesce((select jsonb_agg(jsonb_build_object('product_id', x.product_id, 'name', x.name, 'units', x.units, 'quantity', x.quantity, 'wholesale_price', x.wholesale_price) order by x.units, x.quantity desc)
        from (select p.id as product_id, p.name, ps.quantity, coalesce(pc.wholesale_price, 0) as wholesale_price,
                     coalesce((select sum(si.quantity) from sale_items si join sales s on s.id = si.sale_id
                               where si.product_id = p.id and s.status = 'completed' and s.business_date between v_from and v_to), 0)::bigint as units
              from products p join product_stock ps on ps.product_id = p.id left join product_costs pc on pc.product_id = p.id
              where p.active and ps.quantity > 0 order by units, ps.quantity desc limit 10) x), '[]'::jsonb),
    'by_category', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'revenue', x.revenue, 'profit', x.profit, 'units', x.units) order by x.revenue desc)
        from (select c.name, sum(si.line_total) as revenue, sum(si.profit) as profit, sum(si.quantity)::bigint as units
              from sale_items si join sales s on s.id = si.sale_id join products p on p.id = si.product_id join categories c on c.id = p.category_id
              where s.status = 'completed' and s.business_date between v_from and v_to group by c.name order by revenue desc) x), '[]'::jsonb),
    'by_brand', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'revenue', x.revenue, 'profit', x.profit, 'units', x.units) order by x.revenue desc)
        from (select b.name, sum(si.line_total) as revenue, sum(si.profit) as profit, sum(si.quantity)::bigint as units
              from sale_items si join sales s on s.id = si.sale_id join products p on p.id = si.product_id join brands b on b.id = p.brand_id
              where s.status = 'completed' and s.business_date between v_from and v_to group by b.name order by revenue desc) x), '[]'::jsonb),
    'by_employee', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'revenue', x.revenue, 'profit', x.profit, 'units', x.units) order by x.revenue desc)
        from (select e.full_name as name, sum(si.line_total) as revenue, sum(si.profit) as profit, sum(si.quantity)::bigint as units
              from sale_items si join sales s on s.id = si.sale_id join employees e on e.id = s.cashier_id
              where s.status = 'completed' and s.business_date between v_from and v_to group by e.full_name order by revenue desc) x), '[]'::jsonb),
    'by_payment', coalesce((select jsonb_agg(jsonb_build_object('method', x.method, 'amount', x.amount, 'count', x.cnt) order by x.amount desc)
        from (select p.method::text as method, sum(p.amount) as amount, count(*)::bigint as cnt
              from payments p join sales s on s.id = p.sale_id
              where p.direction = 'in' and s.status = 'completed' and s.business_date between v_from and v_to
              group by p.method) x), '[]'::jsonb),
    'most_sold_today', (select jsonb_build_object('name', x.product_name_snapshot, 'units', x.units) from
        (select si.product_name_snapshot, sum(si.quantity)::bigint as units from sale_items si join sales s on s.id = si.sale_id
         where s.status = 'completed' and s.business_date = v_today group by si.product_name_snapshot order by units desc limit 1) x),
    'most_sold_week', (select jsonb_build_object('name', x.product_name_snapshot, 'units', x.units) from
        (select si.product_name_snapshot, sum(si.quantity)::bigint as units from sale_items si join sales s on s.id = si.sale_id
         where s.status = 'completed' and s.business_date between v_week_start and v_today group by si.product_name_snapshot order by units desc limit 1) x),
    'most_sold_month', (select jsonb_build_object('name', x.product_name_snapshot, 'units', x.units) from
        (select si.product_name_snapshot, sum(si.quantity)::bigint as units from sale_items si join sales s on s.id = si.sale_id
         where s.status = 'completed' and s.business_date between v_month_start and v_today group by si.product_name_snapshot order by units desc limit 1) x),
    'most_profitable', (select jsonb_build_object('name', x.product_name_snapshot, 'profit', x.profit) from
        (select si.product_name_snapshot, sum(si.profit) as profit from sale_items si join sales s on s.id = si.sale_id
         where s.status = 'completed' and s.business_date between v_from and v_to group by si.product_name_snapshot order by profit desc limit 1) x),
    'depleting', coalesce((select jsonb_agg(jsonb_build_object('product_id', x.product_id, 'name', x.name, 'quantity', x.quantity, 'units_sold_30d', x.units_30, 'days_left', x.days_left) order by x.days_left)
        from (select p.id as product_id, p.name, ps.quantity, coalesce(sales30.units, 0) as units_30,
                     case when coalesce(sales30.units, 0) > 0 then round(ps.quantity * 30.0 / sales30.units, 1) else null end as days_left
              from products p join product_stock ps on ps.product_id = p.id
              left join (select si.product_id, sum(si.quantity) as units from sale_items si join sales s on s.id = si.sale_id
                         where s.status = 'completed' and s.business_date between v_today - 30 and v_today group by si.product_id) sales30 on sales30.product_id = p.id
              where p.active and ps.quantity > 0 and coalesce(sales30.units, 0) > 0
                and (ps.quantity * 30.0 / sales30.units) <= (select low_stock_coverage_days from shop_settings where id = 1)
              order by days_left limit 12) x), '[]'::jsonb)
  );
end;
$$;

create or replace function create_employee(
  p_full_name text, p_can_collect_payments boolean default false, p_can_discount boolean default false, p_max_discount_pct numeric default 0
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_emp uuid := require_admin(); v_e employees%rowtype; v_max numeric := case when p_can_discount then least(100, greatest(0, coalesce(p_max_discount_pct, 0))) else 0 end;
begin
  if length(trim(coalesce(p_full_name, ''))) = 0 then raise exception 'Cashier name is required.'; end if;
  if p_can_discount and v_max <= 0 then raise exception 'Set a discount limit above zero, or disable discounts.'; end if;
  insert into employees (full_name, role, active, can_collect_payments, can_discount, max_discount_pct)
  values (trim(p_full_name), 'cashier', true, coalesce(p_can_collect_payments, false), coalesce(p_can_discount, false), v_max)
  returning * into v_e;
  perform write_audit(v_emp, 'employee_created', 'employees', v_e.id, null, jsonb_build_object('full_name', v_e.full_name, 'role', 'cashier', 'can_collect_payments', v_e.can_collect_payments, 'can_discount', v_e.can_discount, 'max_discount_pct', v_e.max_discount_pct), 'Cashier profile created');
  return jsonb_build_object('id', v_e.id, 'full_name', v_e.full_name);
end;
$$;

create or replace function update_employee(
  p_id uuid, p_full_name text, p_active boolean default true, p_can_collect_payments boolean default false,
  p_can_discount boolean default false, p_max_discount_pct numeric default 0
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_emp uuid := require_admin(); v_old employees%rowtype; v_new employees%rowtype; v_max numeric := case when p_can_discount then least(100, greatest(0, coalesce(p_max_discount_pct, 0))) else 0 end;
begin
  if length(trim(coalesce(p_full_name, ''))) = 0 then raise exception 'Employee name is required.'; end if;
  select * into v_old from employees where id = p_id for update;
  if not found then raise exception 'Employee not found.'; end if;
  if v_old.role = 'admin' then
    if coalesce(p_active, true) = false then raise exception 'The owner account cannot be disabled.'; end if;
    update employees set full_name = trim(p_full_name) where id = p_id returning * into v_new;
  else
    update employees set full_name = trim(p_full_name), active = coalesce(p_active, true), can_collect_payments = coalesce(p_can_collect_payments, false),
      can_discount = coalesce(p_can_discount, false), max_discount_pct = v_max where id = p_id returning * into v_new;
  end if;
  perform write_audit(v_emp, 'employee_updated', 'employees', p_id,
    jsonb_build_object('full_name', v_old.full_name, 'active', v_old.active, 'can_collect_payments', v_old.can_collect_payments, 'can_discount', v_old.can_discount, 'max_discount_pct', v_old.max_discount_pct),
    jsonb_build_object('full_name', v_new.full_name, 'active', v_new.active, 'can_collect_payments', v_new.can_collect_payments, 'can_discount', v_new.can_discount, 'max_discount_pct', v_new.max_discount_pct),
    'Employee profile updated');
  return jsonb_build_object('id', v_new.id, 'full_name', v_new.full_name);
end;
$$;

create or replace function approve_device(p_device_id uuid, p_employee_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_emp uuid := require_admin(); v_dev devices%rowtype; v_employee employees%rowtype;
begin
  select * into v_employee from employees where id = p_employee_id;
  if not found or v_employee.role <> 'cashier' or not v_employee.active then raise exception 'Choose an active cashier to use this device.'; end if;
  select * into v_dev from devices where id = p_device_id for update;
  if not found then raise exception 'Device registration not found.'; end if;
  update devices set status = 'approved', employee_id = p_employee_id, approved_by = v_emp, approved_at = now(), revoked_at = null where id = p_device_id returning * into v_dev;
  perform write_audit(v_emp, 'device_approved', 'devices', p_device_id, null, jsonb_build_object('employee_id', p_employee_id, 'employee_name', v_employee.full_name, 'device_label', v_dev.device_label), 'Cashier device approved');
  return jsonb_build_object('id', v_dev.id, 'status', 'approved', 'employee_id', p_employee_id);
end;
$$;

create or replace function revoke_device(p_device_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_emp uuid := require_admin(); v_dev devices%rowtype;
begin
  select * into v_dev from devices where id = p_device_id for update;
  if not found then raise exception 'Device registration not found.'; end if;
  update devices set status = 'revoked', revoked_at = now() where id = p_device_id;
  perform write_audit(v_emp, 'device_revoked', 'devices', p_device_id, jsonb_build_object('status', v_dev.status::text), jsonb_build_object('status', 'revoked', 'device_label', v_dev.device_label), 'Cashier device access revoked');
  return jsonb_build_object('id', p_device_id, 'status', 'revoked');
end;
$$;

create or replace function employee_activity(p_employee_id uuid, p_days integer default 30) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_emp uuid := require_admin();
  v_days integer := least(366, greatest(1, coalesce(p_days, 30)));
  v_from date := karachi_today() - (v_days - 1);
  v_revenue numeric; v_bills bigint; v_units bigint; v_profit numeric; v_cash numeric;
begin
  select coalesce(sum(s.total), 0), count(*), coalesce(sum(s.gross_profit), 0) into v_revenue, v_bills, v_profit
  from sales s where s.cashier_id = p_employee_id and s.status = 'completed' and s.business_date between v_from and karachi_today();
  select coalesce(sum(si.quantity), 0) into v_units from sale_items si join sales s on s.id = si.sale_id
  where s.cashier_id = p_employee_id and s.status = 'completed' and s.business_date between v_from and karachi_today();
  select coalesce(sum(p.amount), 0) into v_cash from payments p join sales s on s.id = p.sale_id
  where p.direction = 'in' and p.method = 'cash' and s.cashier_id = p_employee_id and s.status = 'completed' and s.business_date between v_from and karachi_today();
  return jsonb_build_object(
    'total_sales', v_revenue, 'bills', v_bills, 'units', v_units, 'gross_profit', v_profit, 'cash_received', v_cash,
    'avg_bill', case when v_bills > 0 then round(v_revenue / v_bills, 2) else 0 end,
    'recent_sales', coalesce((select jsonb_agg(jsonb_build_object('bill_no', x.bill_no, 'total', x.total, 'created_at', x.created_at, 'status', x.status) order by x.created_at desc)
      from (select bill_no, total, created_at, status::text as status from sales where cashier_id = p_employee_id and business_date between v_from and karachi_today() order by created_at desc limit 10) x), '[]'::jsonb),
    'audit', coalesce((select jsonb_agg(jsonb_build_object('action', x.action, 'entity', x.entity, 'created_at', x.created_at, 'details', x.details) order by x.created_at desc)
      from (select action, entity, created_at, details from audit_logs where employee_id = p_employee_id and created_at >= local_day_start(v_from) order by created_at desc limit 20) x), '[]'::jsonb)
  );
end;
$$;

create or replace function update_shop_settings(
  p_shop_name text, p_address text default null, p_phone text default null, p_receipt_footer text default null, p_low_stock_coverage_days integer default 14
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_emp uuid := require_admin(); v_old shop_settings%rowtype; v_new shop_settings%rowtype;
begin
  if length(trim(coalesce(p_shop_name, ''))) = 0 then raise exception 'Shop name is required.'; end if;
  if p_low_stock_coverage_days is null or p_low_stock_coverage_days < 1 or p_low_stock_coverage_days > 365 then raise exception 'Low-stock coverage days must be between 1 and 365.'; end if;
  select * into v_old from shop_settings where id = 1 for update;
  update shop_settings set shop_name = trim(p_shop_name), address = nullif(trim(coalesce(p_address, '')), ''), phone = nullif(trim(coalesce(p_phone, '')), ''),
    receipt_footer = nullif(trim(coalesce(p_receipt_footer, '')), ''), low_stock_coverage_days = p_low_stock_coverage_days
  where id = 1 returning * into v_new;
  perform write_audit(v_emp, 'shop_settings_updated', 'shop_settings', null, to_jsonb(v_old), to_jsonb(v_new), 'Shop settings updated');
  return to_jsonb(v_new);
end;
$$;
