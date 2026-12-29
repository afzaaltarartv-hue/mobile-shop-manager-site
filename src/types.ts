export type Role = "admin" | "cashier";

export interface Employee {
  id: string;
  full_name: string;
  role: Role;
  active: boolean;
  can_collect_payments: boolean;
  can_discount: boolean;
  max_discount_pct: number;
  must_change_password?: boolean;
  created_at?: string;
}

export interface Device {
  id: string;
  auth_user_id?: string;
  device_label: string;
  status: "pending" | "approved" | "revoked";
  employee_id: string | null;
  created_at: string;
  approved_at?: string | null;
  revoked_at?: string | null;
  last_seen_at?: string | null;
  employee?: Pick<Employee, "id" | "full_name"> | null;
}

export interface Identity {
  authenticated: boolean;
  role: Role | null;
  employee_id: string | null;
  full_name: string | null;
  must_change_password: boolean;
  device_id: string | null;
  device_status: "pending" | "approved" | "revoked" | null;
  can_collect_payments: boolean;
  can_discount: boolean;
  max_discount_pct: number;
}

export interface Category {
  id: string;
  name: string;
  active: boolean;
}

export interface Brand {
  id: string;
  name: string;
  active: boolean;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  category_id: string | null;
  brand_id: string | null;
  model: string | null;
  selling_price: number;
  wholesale_price?: number | null;
  quantity: number;
  low_stock_threshold: number;
  supplier_id?: string | null;
  description: string | null;
  track_imei: boolean;
  active: boolean;
  category_name?: string | null;
  brand_name?: string | null;
  profit_per_unit?: number | null;
  profit_margin?: number | null;
  units_sold?: number | null;
  stock_cost?: number | null;
  retail_value?: number | null;
  created_at?: string;
  updated_at?: string;
}

export interface Vendor {
  id: string;
  name: string;
  company: string | null;
  phone: string | null;
  address: string | null;
  opening_balance: number;
  total_purchases?: number;
  total_payments?: number;
  balance?: number;
  active: boolean;
  created_at?: string;
}

export interface Customer {
  id: string;
  full_name: string;
  phone: string;
  phone2: string | null;
  address: string | null;
  notes: string | null;
  cnic?: string | null;
  balance?: number;
  active_credit_accounts?: number;
  created_at?: string;
}

export interface CustomerAccount {
  id: string;
  customer_id: string;
  customer_name?: string;
  customer_phone?: string;
  sale_id: string;
  bill_no?: number;
  account_type: "udhaar" | "installment";
  sale_total: number;
  advance: number;
  financed_amount: number;
  paid_since: number;
  balance: number;
  status: "active" | "settled" | "written_off";
  opened_at: string;
  settled_at?: string | null;
  next_due_date?: string | null;
  installments_total?: number;
  installments_paid?: number;
  overdue_count?: number;
  product_summary?: string;
}

export interface Installment {
  id: string;
  account_id: string;
  seq: number;
  due_date: string;
  amount_due: number;
  amount_paid: number;
  status: "paid" | "partial" | "upcoming" | "due_today" | "overdue";
}

export interface SaleItem {
  id?: string;
  sale_id?: string;
  product_id: string;
  product_name?: string;
  product_name_snapshot?: string;
  sku?: string;
  sku_snapshot?: string;
  quantity: number;
  unit_price: number;
  unit_cost?: number;
  line_total: number;
  cost_total?: number;
  profit?: number;
}

export interface Sale {
  id: string;
  bill_no: number;
  transaction_id: string;
  cashier_id: string;
  cashier_name?: string;
  customer_id: string | null;
  customer_name?: string | null;
  subtotal: number;
  discount: number;
  total: number;
  cost_total: number;
  gross_profit: number;
  amount_paid: number;
  credit_amount: number;
  payment_status: "paid" | "partial" | "credit";
  sale_type: "cash" | "credit";
  status: "completed" | "refunded" | "reversed";
  notes: string | null;
  business_date: string;
  created_at: string;
  items?: SaleItem[];
  payments?: Payment[];
}

export interface Payment {
  id: string;
  direction: "in" | "out";
  method: "cash" | "easypaisa" | "jazzcash" | "bank_transfer" | "other";
  amount: number;
  sale_id?: string | null;
  purchase_id?: string | null;
  customer_id?: string | null;
  customer_account_id?: string | null;
  vendor_id?: string | null;
  reference?: string | null;
  notes?: string | null;
  paid_at: string;
  created_at?: string;
  received_by?: string | null;
}

export interface PurchaseItem {
  id?: string;
  purchase_id?: string;
  product_id: string;
  product_name?: string;
  quantity: number;
  unit_cost: number;
  line_total: number;
}

export interface Purchase {
  id: string;
  vendor_id: string;
  vendor_name?: string;
  invoice_no: string | null;
  purchase_date: string;
  subtotal: number;
  discount: number;
  total: number;
  amount_paid: number;
  balance?: number;
  notes: string | null;
  created_at: string;
  items?: PurchaseItem[];
}

export interface Expense {
  id: string;
  category: string;
  amount: number;
  expense_date: string;
  description: string | null;
  payment_method: string;
  created_by?: string | null;
  created_by_name?: string | null;
  created_at: string;
}

export interface DashboardSummary {
  date: string;
  today: {
    sales: number;
    bills: number;
    units: number;
    gross_profit: number;
    cogs: number;
    cash_received: number;
    digital_received: number;
    credit_sales: number;
    customer_collected: number;
    expenses: number;
    refunds: number;
  };
  week: {
    revenue: number;
    gross_profit: number;
    units: number;
    bills: number;
    previous_revenue: number;
    previous_gross_profit: number;
    previous_units: number;
    previous_bills: number;
  };
  month: {
    revenue: number;
    gross_profit: number;
    units: number;
    bills: number;
    top_products: Array<{ name: string; units: number; revenue: number; profit: number }>;
    category_sales: Array<{ name: string; revenue: number; units: number }>;
    outstanding_customer: number;
    vendor_payable: number;
  };
  inventory: {
    unique_products: number;
    units: number;
    stock_cost: number;
    retail_value: number;
    low_stock: Array<{ id: string; name: string; quantity: number; low_stock_threshold: number }>;
    out_of_stock: Array<{ id: string; name: string }>;
  };
  cash: {
    cash_expected_today: number;
    digital_today: number;
    customer_outstanding: number;
    installment_receivable: number;
    overdue_installments: number;
    vendor_outstanding: number;
  };
}

export interface CartLine {
  product_id: string;
  name: string;
  sku: string;
  quantity: number;
  unit_price: number;
  quantity_available: number;
}
