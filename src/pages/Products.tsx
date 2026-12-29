import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { AlertTriangle, Boxes, Edit3, Layers, PackagePlus, Plus, Search, SlidersHorizontal, Wrench } from "lucide-react";
import { supabase } from "../lib/supabase";
import { useRefreshTick } from "../lib/hooks";
import { errorMessage, marginOf, money, num, pct } from "../lib/format";
import type { Brand, Category, Product, Vendor } from "../types";
import { Badge, Button, Card, Empty, ErrorBanner, Field, Input, Loading, Modal, PageHeader, SearchBox, Select, Textarea, Toggle, cx } from "../components/ui";

interface FormState {
  id: string | null;
  sku: string;
  name: string;
  category_id: string;
  brand_id: string;
  model: string;
  wholesale_price: string;
  selling_price: string;
  initial_quantity: string;
  low_stock_threshold: string;
  supplier_id: string;
  description: string;
  track_imei: boolean;
}

const EMPTY: FormState = {
  id: null,
  sku: "",
  name: "",
  category_id: "",
  brand_id: "",
  model: "",
  wholesale_price: "",
  selling_price: "",
  initial_quantity: "0",
  low_stock_threshold: "5",
  supplier_id: "",
  description: "",
  track_imei: false,
};

function suggestSku(name: string): string {
  const base = name.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 10) || "ITEM";
  return `${base}-${Math.floor(1000 + Math.random() * 9000)}`;
}

const MOVE_TYPES = [
  { value: "adjustment", label: "Manual adjustment (add or remove)" },
  { value: "customer_return", label: "Customer return (add)" },
  { value: "damage", label: "Damaged (remove)" },
  { value: "loss", label: "Lost (remove)" },
  { value: "supplier_return", label: "Return to supplier (remove)" },
];

export default function Products() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const tick = useRefreshTick(["products", "product_stock", "categories", "brands"]);
  const [reload, setReload] = useState(0);
  const [rows, setRows] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [stockFilter, setStockFilter] = useState("all");
  const [sort, setSort] = useState("name");
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState("");
  const [stockProduct, setStockProduct] = useState<Product | null>(null);
  const [stockType, setStockType] = useState("adjustment");
  const [stockQty, setStockQty] = useState("1");
  const [stockReason, setStockReason] = useState("");
  const [stockError, setStockError] = useState("");
  const [stockSaving, setStockSaving] = useState(false);
  const [catOpen, setCatOpen] = useState(false);
  const [newCat, setNewCat] = useState("");
  const [newBrand, setNewBrand] = useState("");
  const [showNewCat, setShowNewCat] = useState(false);
  const [showNewBrand, setShowNewBrand] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    (async () => {
      try {
        const sb = supabase();
        const all: Product[] = [];
        for (let from = 0; ; from += 1000) {
          const { data, error: err } = await sb.from("product_catalog_admin").select("*").order("name").range(from, from + 999);
          if (err) throw err;
          const chunk = (data as Product[]) || [];
          all.push(...chunk);
          if (chunk.length < 1000) break;
        }
        const [cats, brs, vens] = await Promise.all([
          sb.from("categories").select("id,name,active").order("name"),
          sb.from("brands").select("id,name,active").order("name"),
          sb.from("vendor_balances").select("id,name,company,phone,address,opening_balance,balance,active").eq("active", true).order("name"),
        ]);
        if (cats.error) throw cats.error;
        if (brs.error) throw brs.error;
        if (vens.error && vens.error.code !== "42P01") throw vens.error;
        if (!active) return;
        setRows(all);
        setCategories((cats.data as Category[]) || []);
        setBrands((brs.data as Brand[]) || []);
        setVendors((vens.data as Vendor[]) || []);
      } catch (err) {
        if (active) setError(errorMessage(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [tick, reload]);

  useEffect(() => {
    const editId = params.get("edit");
    if (editId) {
      if (!rows.length) return;
      const p = rows.find((r) => r.id === editId);
      if (p) {
        openEdit(p);
        clearParams();
      }
    } else if (params.get("new")) {
      openNew();
      clearParams();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, params.get("edit"), params.get("new")]);

  function clearParams() {
    setParams({}, { replace: true });
  }

  function openNew() {
    setForm({ ...EMPTY, sku: "" });
    setFormError("");
    setShowNewCat(false);
    setShowNewBrand(false);
    setFormOpen(true);
  }

  function openEdit(p: Product) {
    setForm({
      id: p.id,
      sku: p.sku,
      name: p.name,
      category_id: p.category_id || "",
      brand_id: p.brand_id || "",
      model: p.model || "",
      wholesale_price: String(p.wholesale_price ?? ""),
      selling_price: String(p.selling_price ?? ""),
      initial_quantity: String(p.quantity ?? 0),
      low_stock_threshold: String(p.low_stock_threshold ?? 0),
      supplier_id: p.supplier_id || "",
      description: p.description || "",
      track_imei: !!p.track_imei,
    });
    setFormError("");
    setShowNewCat(false);
    setShowNewBrand(false);
    setFormOpen(true);
  }

  function closeForm() {
    setFormOpen(false);
    clearParams();
  }

  const duplicate = useMemo(() => {
    const name = form.name.trim().toLowerCase();
    if (!name) return null;
    return (
      rows.find(
        (p) =>
          p.id !== form.id &&
          p.name.trim().toLowerCase() === name &&
          (p.brand_id || "") === form.brand_id &&
          (p.model || "").trim().toLowerCase() === form.model.trim().toLowerCase()
      ) || null
    );
  }, [form.name, form.brand_id, form.model, form.id, rows]);

  const skuDuplicate = useMemo(() => {
    const sku = form.sku.trim().toLowerCase();
    return sku ? rows.find((p) => p.id !== form.id && p.sku.toLowerCase() === sku) || null : null;
  }, [form.sku, form.id, rows]);

  const formNumbers = useMemo(() => {
    const cost = num(form.wholesale_price);
    const sell = num(form.selling_price);
    const q = form.id ? num(rows.find((r) => r.id === form.id)?.quantity) : num(form.initial_quantity);
    return {
      profit: sell - cost,
      margin: marginOf(sell, cost),
      stockCost: cost * q,
      retail: sell * q,
      qty: q,
    };
  }, [form.wholesale_price, form.selling_price, form.initial_quantity, form.id, rows]);

  async function saveProduct(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    if (!form.name.trim()) return setFormError("Product name is required.");
    if (!form.category_id) return setFormError("Choose a category.");
    if (!form.brand_id) return setFormError("Choose a company/brand.");
    if (num(form.wholesale_price) < 0 || num(form.selling_price) < 0) return setFormError("Prices cannot be negative.");
    if (num(form.selling_price) < num(form.wholesale_price)) return setFormError("Selling price is below wholesale price. Confirm the prices before saving.");
    if (skuDuplicate) return setFormError("This SKU is already used by another product.");
    if (!form.id && (!Number.isInteger(num(form.initial_quantity)) || num(form.initial_quantity) < 0)) return setFormError("Initial quantity must be a whole number of zero or more.");
    setSaving(true);
    try {
      const { error: err } = await supabase().rpc("save_product", {
        p_id: form.id,
        p_sku: form.sku.trim() || suggestSku(form.name),
        p_name: form.name.trim(),
        p_category_id: form.category_id,
        p_brand_id: form.brand_id,
        p_model: form.model.trim() || null,
        p_wholesale_price: num(form.wholesale_price),
        p_selling_price: num(form.selling_price),
        p_initial_quantity: form.id ? 0 : Number(form.initial_quantity),
        p_low_stock_threshold: Math.max(0, Math.trunc(num(form.low_stock_threshold))),
        p_supplier_id: form.supplier_id || null,
        p_description: form.description.trim() || null,
        p_track_imei: form.track_imei,
      });
      if (err) throw err;
      setFormOpen(false);
      clearParams();
      setReload((n) => n + 1);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function addCategoryInline() {
    if (!newCat.trim()) return;
    try {
      const { data, error: err } = await supabase().from("categories").insert({ name: newCat.trim() }).select("id,name,active").single();
      if (err) throw err;
      const cat = data as Category;
      setCategories((prev) => [...prev, cat].sort((a, b) => a.name.localeCompare(b.name)));
      setForm((f) => ({ ...f, category_id: cat.id }));
      setNewCat("");
      setShowNewCat(false);
    } catch (err) {
      setFormError(errorMessage(err));
    }
  }

  async function addBrandInline() {
    if (!newBrand.trim()) return;
    try {
      const { data, error: err } = await supabase().from("brands").insert({ name: newBrand.trim() }).select("id,name,active").single();
      if (err) throw err;
      const brand = data as Brand;
      setBrands((prev) => [...prev, brand].sort((a, b) => a.name.localeCompare(b.name)));
      setForm((f) => ({ ...f, brand_id: brand.id }));
      setNewBrand("");
      setShowNewBrand(false);
    } catch (err) {
      setFormError(errorMessage(err));
    }
  }

  async function saveStock(e: FormEvent) {
    e.preventDefault();
    if (!stockProduct) return;
    setStockError("");
    const input = Math.abs(Math.trunc(num(stockQty)));
    if (!input) return setStockError("Enter a quantity greater than zero.");
    let delta = input;
    if (["damage", "loss", "supplier_return"].includes(stockType)) delta = -input;
    if (stockType === "adjustment" && stockQty.trim().startsWith("-")) delta = -input;
    if (!stockReason.trim()) return setStockError("A reason is required for every stock adjustment.");
    setStockSaving(true);
    try {
      const { error: err } = await supabase().rpc("adjust_stock", {
        p_product_id: stockProduct.id,
        p_qty_delta: delta,
        p_movement_type: stockType,
        p_reason: stockReason.trim(),
        p_unit_cost: null,
      });
      if (err) throw err;
      setStockProduct(null);
      setStockReason("");
      setStockQty("1");
      setStockType("adjustment");
      setReload((n) => n + 1);
    } catch (err) {
      setStockError(errorMessage(err));
    } finally {
      setStockSaving(false);
    }
  }

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    let list = rows.filter((p) => {
      if (categoryFilter && p.category_id !== categoryFilter) return false;
      if (stockFilter === "low" && !(num(p.quantity) > 0 && num(p.quantity) <= num(p.low_stock_threshold))) return false;
      if (stockFilter === "out" && num(p.quantity) !== 0) return false;
      if (stockFilter === "in" && num(p.quantity) <= 0) return false;
      if (!term) return true;
      return [p.name, p.brand_name, p.model, p.category_name, p.sku].some((v) => (v || "").toLowerCase().includes(term));
    });
    list = [...list].sort((a, b) => {
      switch (sort) {
        case "stock": return num(b.quantity) - num(a.quantity);
        case "price": return num(b.selling_price) - num(a.selling_price);
        case "cost": return num(b.wholesale_price) - num(a.wholesale_price);
        case "margin": return num(b.profit_margin) - num(a.profit_margin);
        case "sold": return num(b.units_sold) - num(a.units_sold);
        case "profit": return num(b.profit_per_unit) - num(a.profit_per_unit);
        default: return a.name.localeCompare(b.name);
      }
    });
    return list;
  }, [rows, query, categoryFilter, stockFilter, sort]);

  const totalStockCost = rows.reduce((s, p) => s + num(p.stock_cost), 0);
  const totalRetail = rows.reduce((s, p) => s + num(p.retail_value), 0);

  return (
    <div>
      <PageHeader
        title="Products"
        subtitle={`${rows.length} products · stock cost ${money(totalStockCost)} · retail value ${money(totalRetail)}`}
        actions={
          <>
            <Button variant="secondary" icon={<Layers size={17} />} onClick={() => setCatOpen(true)}>Categories</Button>
            <Button icon={<Plus size={18} />} onClick={() => navigate("/products?new=1")}>Add product</Button>
          </>
        }
      />
      {error && <div className="mb-4"><ErrorBanner message={error} onRetry={() => setReload((n) => n + 1)} /></div>}

      <Card className="p-4">
        <div className="grid gap-3 md:grid-cols-[1fr_190px_160px_170px]">
          <SearchBox value={query} onChange={setQuery} placeholder="Search name, brand, model, category or SKU…" />
          <Select value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} aria-label="Filter by category">
            <option value="">All categories</option>
            {categories.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
          <Select value={stockFilter} onChange={(e) => setStockFilter(e.target.value)} aria-label="Filter by stock">
            <option value="all">All stock</option>
            <option value="in">In stock</option>
            <option value="low">Low stock</option>
            <option value="out">Out of stock</option>
          </Select>
          <Select value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort products">
            <option value="name">Sort: Name</option>
            <option value="stock">Sort: Stock high to low</option>
            <option value="sold">Sort: Best selling</option>
            <option value="profit">Sort: Profit per unit</option>
            <option value="margin">Sort: Margin</option>
            <option value="price">Sort: Retail price</option>
            <option value="cost">Sort: Wholesale price</option>
          </Select>
        </div>
      </Card>

      {loading ? (
        <Loading />
      ) : filtered.length === 0 ? (
        <div className="mt-4">
          <Empty title={rows.length ? "No products match these filters" : "No products yet"} text={rows.length ? "Try clearing the search or filters." : "Add your first product to begin tracking stock and profit."} action={<Button icon={<Plus size={17} />} onClick={() => navigate("/products?new=1")}>Add product</Button>} />
        </div>
      ) : (
        <div className="table-wrap mt-4 bg-panel/60">
          <table className="data-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Stock</th>
                <th className="text-right">Wholesale</th>
                <th className="text-right">Retail</th>
                <th className="text-right">Profit / unit</th>
                <th className="text-right">Margin</th>
                <th className="text-right">Units sold</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => {
                const stock = num(p.quantity);
                const low = stock <= num(p.low_stock_threshold);
                return (
                  <tr key={p.id}>
                    <td>
                      <p className="font-semibold text-white">{p.name}</p>
                      <p className="mt-0.5 text-xs text-slate-500">{[p.brand_name, p.category_name, p.model].filter(Boolean).join(" · ")}</p>
                      <p className="mt-0.5 font-mono text-[10px] text-slate-600">{p.sku}</p>
                    </td>
                    <td>
                      <Badge tone={stock === 0 ? "red" : low ? "amber" : "green"}>{stock === 0 ? "Out" : `${stock} pcs`}</Badge>
                      <p className="mt-1 text-[10px] text-slate-600">Min {num(p.low_stock_threshold)}</p>
                    </td>
                    <td className="text-right text-slate-300">{money(p.wholesale_price)}</td>
                    <td className="text-right font-semibold text-white">{money(p.selling_price)}</td>
                    <td className="text-right text-mint">{money(p.profit_per_unit)}</td>
                    <td className="text-right text-slate-300">{pct(p.profit_margin)}</td>
                    <td className="text-right text-slate-300">{num(p.units_sold)}</td>
                    <td>
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="secondary" className="px-2.5" onClick={() => openEdit(p)} icon={<Edit3 size={15} />}>Edit</Button>
                        <Button size="sm" variant="ghost" className="px-2.5" onClick={() => { setStockProduct(p); setStockType("adjustment"); setStockQty("1"); setStockReason(""); setStockError(""); }} icon={<Wrench size={15} />}>Stock</Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={formOpen} onClose={closeForm} title={form.id ? "Edit product" : "Add product"} wide footer={
        <>
          <Button variant="ghost" onClick={closeForm}>Cancel</Button>
          <Button type="submit" form="product-form" loading={saving} icon={<PackagePlus size={17} />}>{form.id ? "Save changes" : "Create product"}</Button>
        </>
      }>
        <form id="product-form" onSubmit={saveProduct} className="space-y-4">
          {formError && <ErrorBanner message={formError} />}
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field label="Product name" className="sm:col-span-2">
              <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Data Cable" required />
            </Field>
            <Field label="Category">
              <Select value={form.category_id} onChange={(e) => setForm({ ...form, category_id: e.target.value })} required>
                <option value="">Select category</option>
                {categories.filter((c) => c.active || c.id === form.category_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select>
              {!showNewCat ? (
                <button type="button" onClick={() => setShowNewCat(true)} className="mt-1.5 text-xs font-semibold text-mint">+ New category</button>
              ) : (
                <div className="mt-2 flex gap-2">
                  <Input value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="Category name" className="min-h-[42px] py-2 text-sm" />
                  <Button type="button" size="sm" onClick={() => void addCategoryInline()}>Add</Button>
                </div>
              )}
            </Field>
            <Field label="Company / brand">
              <Select value={form.brand_id} onChange={(e) => setForm({ ...form, brand_id: e.target.value })} required>
                <option value="">Select brand</option>
                {brands.filter((b) => b.active || b.id === form.brand_id).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
              {!showNewBrand ? (
                <button type="button" onClick={() => setShowNewBrand(true)} className="mt-1.5 text-xs font-semibold text-mint">+ New brand</button>
              ) : (
                <div className="mt-2 flex gap-2">
                  <Input value={newBrand} onChange={(e) => setNewBrand(e.target.value)} placeholder="Brand name" className="min-h-[42px] py-2 text-sm" />
                  <Button type="button" size="sm" onClick={() => void addBrandInline()}>Add</Button>
                </div>
              )}
            </Field>
            <Field label="Model (optional)"><Input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="e.g. 1.5m Type-C" /></Field>
            <Field label="Internal SKU" hint="Leave blank to generate automatically.">
              <Input value={form.sku} onChange={(e) => setForm({ ...form, sku: e.target.value.toUpperCase() })} placeholder="e.g. CABLE-001" />
            </Field>
            <Field label="Wholesale price (PKR)">
              <Input type="number" min={0} step="0.01" value={form.wholesale_price} onChange={(e) => setForm({ ...form, wholesale_price: e.target.value })} inputMode="decimal" required />
            </Field>
            <Field label="Selling price (PKR)">
              <Input type="number" min={0} step="0.01" value={form.selling_price} onChange={(e) => setForm({ ...form, selling_price: e.target.value })} inputMode="decimal" required />
            </Field>
            {!form.id && (
              <Field label="Initial quantity">
                <Input type="number" min={0} step={1} value={form.initial_quantity} onChange={(e) => setForm({ ...form, initial_quantity: e.target.value })} required />
              </Field>
            )}
            <Field label="Low-stock threshold">
              <Input type="number" min={0} step={1} value={form.low_stock_threshold} onChange={(e) => setForm({ ...form, low_stock_threshold: e.target.value })} required />
            </Field>
            <Field label="Default supplier (optional)">
              <Select value={form.supplier_id} onChange={(e) => setForm({ ...form, supplier_id: e.target.value })}>
                <option value="">No default supplier</option>
                {vendors.map((v) => <option key={v.id} value={v.id}>{v.name}{v.company ? ` · ${v.company}` : ""}</option>)}
              </Select>
            </Field>
            <div className="sm:col-span-2">
              <Toggle checked={form.track_imei} onChange={(v) => setForm({ ...form, track_imei: v })} label="Track IMEI / serial numbers (optional)" hint="For mobile phones. No barcode scanner is required." />
            </div>
            <Field label="Description (optional)" className="sm:col-span-2">
              <Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="min-h-[76px]" />
            </Field>
          </div>

          {duplicate && (
            <div className="flex gap-2.5 rounded-xl border border-amber/30 bg-amber/10 px-3.5 py-3 text-sm text-amber">
              <AlertTriangle size={18} className="mt-0.5 shrink-0" />
              <p>Possible duplicate: <b>{duplicate.name}</b> ({duplicate.sku}) already has the same name, brand and model. Change one of them unless you intentionally stock a separate batch.</p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 rounded-2xl border border-line bg-ink/40 p-3.5 sm:grid-cols-5">
            <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Profit / unit</p><p className="mt-1 text-base font-bold text-mint">{money(formNumbers.profit)}</p></div>
            <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Margin</p><p className="mt-1 text-base font-bold text-white">{pct(formNumbers.margin)}</p></div>
            <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Current qty</p><p className="mt-1 text-base font-bold text-white">{formNumbers.qty}</p></div>
            <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Stock cost</p><p className="mt-1 text-base font-bold text-white">{money(formNumbers.stockCost)}</p></div>
            <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Retail value</p><p className="mt-1 text-base font-bold text-white">{money(formNumbers.retail)}</p></div>
          </div>
          {form.id && <p className="text-xs text-slate-500">Editing prices does not rewrite historical sales. Use the Stock button to add, damage, return or adjust units.</p>}
        </form>
      </Modal>

      <Modal open={!!stockProduct} onClose={() => setStockProduct(null)} title={`Stock movement · ${stockProduct?.name || ""}`} footer={
        <>
          <Button variant="ghost" onClick={() => setStockProduct(null)}>Cancel</Button>
          <Button type="submit" form="stock-form" loading={stockSaving} icon={<Wrench size={17} />}>Record movement</Button>
        </>
      }>
        <form id="stock-form" onSubmit={saveStock} className="space-y-4">
          {stockError && <ErrorBanner message={stockError} />}
          <div className="rounded-xl bg-ink/45 px-4 py-3 text-sm">
            <span className="text-slate-400">Current stock:</span> <b className="text-white">{num(stockProduct?.quantity)} units</b>
          </div>
          <Field label="Movement type">
            <Select value={stockType} onChange={(e) => { setStockType(e.target.value); setStockQty(String(Math.abs(num(stockQty)) || 1)); }}>
              {MOVE_TYPES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </Select>
          </Field>
          <Field label="Quantity" hint={stockType === "adjustment" ? "Enter a negative number such as -2 to remove stock, or a positive number to add." : "Enter a positive quantity; the direction is set by the movement type."}>
            <Input type="number" value={stockQty} onChange={(e) => setStockQty(e.target.value)} required />
          </Field>
          <Field label="Reason / reference">
            <Textarea value={stockReason} onChange={(e) => setStockReason(e.target.value)} placeholder="Explain why stock is changing. This is saved permanently in the audit trail." className="min-h-[76px]" required />
          </Field>
          <p className="text-xs leading-relaxed text-slate-500">Every movement is timestamped with your employee identity. Existing movements are never overwritten, and stock cannot go below zero.</p>
        </form>
      </Modal>

      <CategoryManager open={catOpen} onClose={() => setCatOpen(false)} categories={categories} onChange={setCategories} />
    </div>
  );
}

function CategoryManager({ open, onClose, categories, onChange }: { open: boolean; onClose: () => void; categories: Category[]; onChange: (next: Category[]) => void }) {
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [error, setError] = useState("");

  async function add(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      const { data, error: err } = await supabase().from("categories").insert({ name: name.trim() }).select("id,name,active").single();
      if (err) throw err;
      onChange([...categories, data as Category].sort((a, b) => a.name.localeCompare(b.name)));
      setName("");
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function rename(id: string) {
    if (!editName.trim()) return;
    try {
      const { error: err } = await supabase().from("categories").update({ name: editName.trim() }).eq("id", id);
      if (err) throw err;
      onChange(categories.map((c) => (c.id === id ? { ...c, name: editName.trim() } : c)));
      setEditing(null);
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  async function toggle(c: Category) {
    try {
      const { error: err } = await supabase().from("categories").update({ active: !c.active }).eq("id", c.id);
      if (err) throw err;
      onChange(categories.map((x) => (x.id === c.id ? { ...x, active: !x.active } : x)));
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Product categories">
      <div className="space-y-4">
        {error && <ErrorBanner message={error} />}
        <form onSubmit={add} className="flex gap-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="New category name" />
          <Button type="submit" icon={<Plus size={17} />}>Add</Button>
        </form>
        <div className="space-y-1.5">
          {categories.map((c) => (
            <div key={c.id} className="flex items-center justify-between gap-2 rounded-xl bg-ink/40 px-3 py-2.5">
              {editing === c.id ? (
                <div className="flex flex-1 gap-2">
                  <Input value={editName} onChange={(e) => setEditName(e.target.value)} className="min-h-[40px] py-1.5" />
                  <Button size="sm" onClick={() => void rename(c.id)}>Save</Button>
                </div>
              ) : (
                <>
                  <span className={cx("text-sm font-medium", c.active ? "text-white" : "text-slate-600 line-through")}>{c.name}</span>
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant="ghost" className="px-2" onClick={() => { setEditing(c.id); setEditName(c.name); }}>Rename</Button>
                    <Button size="sm" variant="ghost" className="px-2 text-xs" onClick={() => void toggle(c)}>{c.active ? "Disable" : "Enable"}</Button>
                  </div>
                </>
              )}
            </div>
          ))}
        </div>
        <p className="text-xs text-slate-500">Disabled categories stay on existing products but are hidden from new selections.</p>
      </div>
    </Modal>
  );
}
