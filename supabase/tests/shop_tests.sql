\set ON_ERROR_STOP on

create schema if not exists tests;
create or replace function tests.ok(p_condition boolean, p_label text) returns void
language plpgsql as $$
begin
  if not coalesce(p_condition, false) then raise exception 'TEST FAILED: %', p_label; end if;
end;
$$;
grant usage on schema tests to authenticated;
grant execute on function tests.ok(boolean, text) to authenticated;

insert into auth.users (id) values
  ('11111111-1111-4111-8111-111111111111'),
  ('22222222-2222-4222-8222-222222222222'),
  ('33333333-3333-4333-8333-333333333333');

select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
set role authenticated;

-- Owner bootstrap and first-login code change
select tests.ok((system_status()->>'has_admin')::boolean = false, 'fresh project has no admin');
select tests.ok((bootstrap_admin('Test Owner')->>'role') = 'admin', 'owner bootstrap succeeds');
select tests.ok((current_identity()->>'must_change_password')::boolean = true, 'default code must be changed');
select complete_password_change();
select tests.ok((current_identity()->>'role') = 'admin', 'admin identity is active');

select id as cable_cat from categories where name = 'Data Cables' \gset
select id as phone_cat from categories where name = 'Mobile Phones' \gset
select id as generic_brand from brands where name = 'Generic' \gset

-- TEST 1: product creation and sale profitability
select (save_product(null, 'TEST-CABLE', 'Data Cable', :'cable_cat'::uuid, :'generic_brand'::uuid, null, 300, 500, 12, 5, null, null, false)->>'id') as cable_id \gset
select tests.ok((select quantity from product_catalog_admin where id = :'cable_id'::uuid) = 12, 'initial stock is 12');
select tests.ok((select wholesale_price from product_catalog_admin where id = :'cable_id'::uuid) = 300, 'wholesale price is 300');
select tests.ok((select profit_per_unit from product_catalog_admin where id = :'cable_id'::uuid) = 200, 'profit per unit is 200');
select tests.ok((select profit_margin from product_catalog_admin where id = :'cable_id'::uuid) = 40, 'margin is 40 percent');
select tests.ok((select stock_cost from product_catalog_admin where id = :'cable_id'::uuid) = 3600, 'stock value is 3600');
select tests.ok((select retail_value from product_catalog_admin where id = :'cable_id'::uuid) = 6000, 'potential retail is 6000');

select (create_sale('aaaaaaaa-aaaa-4aaa-8aaa-000000000001'::uuid,
  jsonb_build_array(jsonb_build_object('product_id', :'cable_id'::uuid, 'quantity', 2)), 0,
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 1000)), null, null, null, null, null, null, null)->>'sale_id') as sale1_id \gset
select tests.ok((select quantity from product_catalog_admin where id = :'cable_id'::uuid) = 10, 'stock after selling 2 is 10');
select tests.ok((select units_sold from product_catalog_admin where id = :'cable_id'::uuid) = 2, 'units sold is 2');
select tests.ok((select total from sales_view where id = :'sale1_id'::uuid) = 1000, 'sale revenue is 1000');
select tests.ok((select gross_profit from sales_view where id = :'sale1_id'::uuid) = 400, 'sale gross profit is 400');

-- TEST 2: purchase then another sale
select (create_vendor('Cable Vendor', 'Vendor Co', '03000000000', null, 0)->>'id') as vendor1_id \gset
select (create_purchase(:'vendor1_id'::uuid, 'INV-1', karachi_today(),
  jsonb_build_array(jsonb_build_object('product_id', :'cable_id'::uuid, 'quantity', 5, 'unit_cost', 300)),
  1500, 'cash', null, null, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001'::uuid)->>'id') as purchase1_id \gset
select tests.ok((select quantity from product_catalog_admin where id = :'cable_id'::uuid) = 15, 'stock after purchase is 15');
select (create_sale('aaaaaaaa-aaaa-4aaa-8aaa-000000000002'::uuid,
  jsonb_build_array(jsonb_build_object('product_id', :'cable_id'::uuid, 'quantity', 3)), 0,
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 1500)), null, null, null, null, null, null, null)->>'sale_id') as sale2_id \gset
select tests.ok((select quantity from product_catalog_admin where id = :'cable_id'::uuid) = 12, 'stock after second sale is 12');
select tests.ok((select sum(si.quantity) from sale_items si join sales s on s.id = si.sale_id where si.product_id = :'cable_id'::uuid and s.status = 'completed') = 5, 'total units sold is 5');
select tests.ok((select sum(total) from sales where customer_id is null and credit_amount = 0) = 2500, 'cable revenue is 2500');
select tests.ok((select sum(gross_profit) from sales where customer_id is null and credit_amount = 0) = 1000, 'cable gross profit is 1000');
select tests.ok((select (gross_profit) from sales where id = :'sale2_id'::uuid) = 600, 'second sale profit is 600');

-- TEST 3: customer installment plan and payment collection
select (save_product(null, 'TEST-PHONE', 'Test Phone', :'phone_cat'::uuid, :'generic_brand'::uuid, 'X1', 45000, 60000, 2, 1, null, null, false)->>'id') as phone_id \gset
select (create_customer('Fatima Customer', '03111111111', 'Lahore', '35202-0000000-0', null, null)->>'id') as customer_id \gset
select (create_sale('aaaaaaaa-aaaa-4aaa-8aaa-000000000003'::uuid,
  jsonb_build_array(jsonb_build_object('product_id', :'phone_id'::uuid, 'quantity', 1)), 0,
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 15000)), :'customer_id'::uuid,
  'installment', 9, 'month', 1, (karachi_today() + interval '1 month')::date, null)->>'sale_id') as phone_sale_id \gset
select id as phone_account_id from customer_accounts where sale_id = :'phone_sale_id'::uuid \gset
select tests.ok((select balance from customer_accounts where id = :'phone_account_id'::uuid) = 45000, 'installment outstanding is 45000');
select tests.ok((select count(*) from installments where account_id = :'phone_account_id'::uuid) = 9, 'nine installments generated');
select tests.ok((select min(amount_due) from installments where account_id = :'phone_account_id'::uuid) = 5000, 'installment amount is 5000');
select tests.ok((select sum(amount_due) from installments where account_id = :'phone_account_id'::uuid) = 45000, 'schedule sums to 45000');
select collect_customer_payment(:'phone_account_id'::uuid, 5000, 'cash', 'CASH-TEST', 'cccccccc-cccc-4ccc-8ccc-000000000001'::uuid, null)->>'payment_id' as payment1_id \gset
select tests.ok((select balance from customer_accounts where id = :'phone_account_id'::uuid) = 40000, 'outstanding after collection is 40000');
select tests.ok((select amount_paid from installments where account_id = :'phone_account_id'::uuid and seq = 1) = 5000, 'first installment is paid');
select tests.ok((select count(*) from installment_allocations where payment_id = :'payment1_id'::uuid) = 1, 'payment allocated to first installment');
select collect_customer_payment(:'phone_account_id'::uuid, 5000, 'cash', 'CASH-TEST', 'cccccccc-cccc-4ccc-8ccc-000000000001'::uuid, null)->>'payment_id' as payment1_retry \gset
select tests.ok(:'payment1_retry' = :'payment1_id', 'duplicate payment request returns same receipt');
select tests.ok((select balance from customer_accounts where id = :'phone_account_id'::uuid) = 40000, 'duplicate request did not reduce balance twice');
select tests.ok((select count(*) from payments where customer_account_id = :'phone_account_id'::uuid) = 1, 'duplicate request created only one payment');

-- TEST 4: vendor khata payable
select (create_vendor('Bulk Vendor', 'Wholesale Co', '03222222222', null, 0)->>'id') as vendor2_id \gset
select (save_product(null, 'TEST-BULK', 'Bulk Item', :'cable_cat'::uuid, :'generic_brand'::uuid, null, 500, 700, 0, 2, null, null, false)->>'id') as bulk_id \gset
select (create_purchase(:'vendor2_id'::uuid, 'INV-2', karachi_today(),
  jsonb_build_array(jsonb_build_object('product_id', :'bulk_id'::uuid, 'quantity', 100, 'unit_cost', 500)),
  30000, 'cash', null, null, 'bbbbbbbb-bbbb-4bbb-8bbb-000000000002'::uuid)->>'id') as purchase2_id \gset
select tests.ok((select balance from vendor_balances where id = :'vendor2_id'::uuid) = 20000, 'vendor payable is 20000');
select tests.ok((select balance from purchases_view where id = :'purchase2_id'::uuid) = 20000, 'purchase invoice balance is 20000');

-- TEST 5: historical reports
select tests.ok((select quantity from stock_as_of(karachi_today()) where product_id = :'cable_id'::uuid) = 12, 'current stock report shows 12');
select tests.ok((select quantity from stock_as_of(karachi_today() - 1) where product_id = :'cable_id'::uuid) = 0, 'historical stock yesterday is reconstructed as 0');
select tests.ok(((stock_item_report(:'cable_id'::uuid, '2000-01-01', karachi_today())->>'initial')::int) = 12, 'single item report counts initial stock');
select tests.ok(((stock_item_report(:'cable_id'::uuid, '2000-01-01', karachi_today())->>'purchased')::int) = 5, 'single item report counts purchases');
select tests.ok(((stock_item_report(:'cable_id'::uuid, '2000-01-01', karachi_today())->>'sold')::int) = 5, 'single item report counts sales');
select tests.ok(((stock_item_report(:'cable_id'::uuid, '2000-01-01', karachi_today())->>'closing')::int) = 12, 'single item report closing is 12');
select tests.ok((sales_report_summary(karachi_today(), karachi_today())->>'total_sales')::numeric = 62500, 'daily sales report totals 62500');
select tests.ok((sales_report_summary(karachi_today(), karachi_today())->>'gross_profit')::numeric = 16000, 'daily gross profit totals 16000');
select tests.ok((select count(*) from stock_as_of(karachi_today()) where category_name = 'Data Cables' and product_id = :'cable_id'::uuid) = 1, 'category report includes the cable');

-- TEST 6: employee, device approval, cashier restrictions and multi-device sync
select (create_employee('Cashier One', false, false, 0)->>'id') as cashier1_id \gset
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
select (register_device('cashier-device-key', 'Test Android')->>'id') as device1_id \gset
select tests.ok((current_identity()->>'role') is null, 'pending device has no staff role');
select tests.ok((select count(*) from product_catalog) = 0, 'pending device cannot read products');
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
select approve_device(:'device1_id'::uuid, :'cashier1_id'::uuid);
select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', false);
select tests.ok((current_identity()->>'role') = 'cashier', 'approved device becomes cashier');
select tests.ok((select count(*) from product_catalog) >= 3, 'cashier can read safe product catalog');
select tests.ok((select count(*) from product_catalog_admin) = 0, 'cashier cannot read admin catalog view');
select tests.ok((select count(*) from product_costs) = 0, 'cashier cannot read wholesale costs');
select tests.ok((select count(*) from sales) = 0, 'cashier cannot read raw sales table');
select tests.ok((select count(*) from vendors) = 0, 'cashier cannot read vendors');
select tests.ok((select count(*) from customer_private) = 0, 'cashier cannot read CNIC data');
select tests.ok((select count(*) from audit_logs) = 0, 'cashier cannot read audit logs');

do $$ begin
  begin perform dashboard_summary(); raise exception 'SECURITY FAIL: cashier called dashboard_summary'; exception when insufficient_privilege then null; end;
  begin perform export_business_data(); raise exception 'SECURITY FAIL: cashier called export_business_data'; exception when insufficient_privilege then null; end;
  begin perform adjust_stock((select id from products where sku = 'TEST-CABLE'), -1, 'damage', 'test', null); raise exception 'SECURITY FAIL: cashier adjusted stock'; exception when insufficient_privilege then null; end;
  begin update products set selling_price = 1; raise exception 'SECURITY FAIL: cashier updated products'; exception when insufficient_privilege then null; end;
end $$;

select (create_sale('aaaaaaaa-aaaa-4aaa-8aaa-000000000004'::uuid,
  jsonb_build_array(jsonb_build_object('product_id', :'cable_id'::uuid, 'quantity', 1)), 0,
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 500)), null, null, null, null, null, null, null)->>'sale_id') as cashier_sale_id \gset
select tests.ok((select count(*) from cashier_sales) = 1, 'cashier sees own sale in safe view');
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
select tests.ok((select quantity from product_catalog_admin where id = :'cable_id'::uuid) = 11, 'admin sees stock reduced by cashier device');

-- Unapproved device cannot enter cashier mode
select set_config('request.jwt.claim.sub', '33333333-3333-4333-8333-333333333333', false);
select register_device('unapproved-key', 'Unknown phone');
select tests.ok((current_identity()->>'role') is null, 'unapproved device has no role');
select tests.ok((select count(*) from product_catalog) = 0, 'unapproved device cannot read catalog');
select tests.ok((select count(*) from cashier_sales) = 0, 'unapproved device cannot read cashier sales');

-- TEST 8: data persists and cash day closes correctly
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', false);
select tests.ok((select count(*) from sales) = 4, 'four sales persist');
select tests.ok((select count(*) from customers) = 1, 'customer persists');
select tests.ok((select balance from customer_accounts where id = :'phone_account_id'::uuid) = 40000, 'khata persists after switching devices');
select open_cash_session(karachi_today(), 10000);
select tests.ok((cash_summary(karachi_today())->>'expected_cash')::numeric = 1500, 'expected drawer cash is 1500');
select close_cash_session(karachi_today(), 1500, null);
select tests.ok((cash_summary(karachi_today())->>'status') = 'closed', 'cash day closed');
select tests.ok((select count(*) from audit_logs where action = 'sale_created') = 4, 'audit log records every sale');

reset role;
select 'ALL SHOP TESTS PASSED' as result;
