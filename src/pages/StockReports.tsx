import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useSearchParams } from "react-router-dom";
import {
  AlertTriangle,
  ArrowDownToLine,
  Boxes,
  CalendarDays,
  ClipboardList,
  FileSpreadsheet,
  FileText,
  PackageX,
  Printer,
  Search,
  ShoppingBasket,
  Trash2,
  Warehouse,
} from "lucide-react";
import { supabase } from "../lib/supabase";
import { useDebounced, useRefreshTick } from "../lib/hooks";
import { csvEscape, dateShort, dateTime, downloadBlob, errorMessage, karachiToday, money, num, safeFileName } from "../lib/format";
import type { Brand, Category } from "../types";
import { Badge, Button, Card, Empty, ErrorBanner, Field, Input, Loading, Modal, PageHeader, SearchBox, Select, cx } from "../components/ui";

type ReportKey = "complete" | "item" | "category" | "brand" | "low" | "out" | "valuation" | "historical";

interface StockRow {
  product_id: string;
  sku: string;
  name: string;
  category_id: string | null;
  category_name: string | null;
  brand_id: string | null;
  brand_name: string | null;
  wholesale_price: number;
  selling_price: number;
  low_stock_threshold: number;
  quantity: number;
  units_sold?: number;
  units_sold_30d?: number;
}

interface MovementRow {
  occurred_at: string;
  type: string;
  qty_delta: number;
  unit_cost: number | null;
  reason: string | null;
  employee_name?: string | null;
  reference_type?: string | null;
}

interface ItemReport {
  product: { id: string; name: string; sku: string; brand_name?: string; category_name?: string; quantity?: number };
  opening: number;
  initial: number;
  purchased: number;
  sold: number;
  customer_returns: number;
  supplier_returns: number;
  damaged: number;
  lost: number;
  adjustments: number;
  closing: number;
  movements: MovementRow[];
}

interface PurchaseListItem {
  product_id: string;
  name: string;
  sku: string;
  quantity: number;
}

const REPORTS: Array<{ key: ReportKey; label: string }> = [
  { key: "complete", label: "Complete Stock" },
  { key: "item", label: "Single Item" },
  { key: "category", label: "Category-wise" },
  { key: "brand", label: "Brand-wise" },
  { key: "low", label: "Low Stock" },
  { key: "out", label: "Out of Stock" },
  { key: "valuation", label: "Valuation" },
  { key: "historical", label: "Historical" },
];

const MOVE_LABELS: Record<string, string> = {
  initial: "Initial stock", purchase: "Purchase", sale: "Sale", customer_return: "Customer return", supplier_return: "Supplier return",
  damage: "Damaged", loss: "Lost", adjustment: "Adjustment", purchase_return: "Supplier return", refund: "Refund restock",
};

function clean(v: string): string {
  return v.replace(/[,%()*]/g, " ").replace(/\s+/g, " ").trim();
}

function csv(kind: "csv" | "excel", filename: string, headers: string[], rows: Array<Array<string | number>>) {
  if (kind === "csv") {
    const content = [headers, ...rows].map((r) => r.map(csvEscape).join(",")).join("\r\n");
    downloadBlob(`\uFEFF${content}`, `${safeFileName(filename)}.csv`, "text/csv;charset=utf-8");
  } else {
    const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const html = `<html><head><meta charset="utf-8"></head><body><table border="1"><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></body></html>`;
    downloadBlob(html, `${safeFileName(filename)}.xls`, "application/vnd.ms-excel");
  }
}

export default function StockReports() {
  const [params, setParams] = useSearchParams();
  const initialReport = (params.get("report") as ReportKey) || "complete";
  const [report, setReport] = useState<ReportKey>(REPORTS.some((r) => r.key === initialReport) ? initialReport : "complete");
  const tick = useRefreshTick(["products", "product_stock", "stock_movements", "categories", "brands"]);
  const [reload, setReload] = useState(0);
  const [asOf, setAsOf] = useState(karachiToday());
  const today = karachiToday();
  const [rows, setRows] = useState<StockRow[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const debouncedQuery = useDebounced(query, 200);
  const [categoryId, setCategoryId] = useState("");
  const [brandId, setBrandId] = useState("");
  const [coverageDays, setCoverageDays] = useState(14);
  const [listOpen, setListOpen] = useState(false);
  const [purchaseList, setPurchaseList] = useState<PurchaseListItem[]>(() => {
    try { return JSON.parse(localStorage.getItem("msm.purchase.list.v1") || "[]"); } catch { return []; }
  });
  const [itemSearch, setItemSearch] = useState("");
  const [itemProductId, setItemProductId] = useState("");
  const [singleFrom, setSingleFrom] = useState("2000-01-01");
  const [singleTo, setSingleTo] = useState(today);
  const [itemReport, setItemReport] = useState<ItemReport | null>(null);
  const [itemLoading, setItemLoading] = useState(false);

  useEffect(() => {
    localStorage.setItem("msm.purchase.list.v1", JSON.stringify(purchaseList));
  }, [purchaseList]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    (async () => {
      try {
        const sb = supabase();
        const [stock, cats, brs, settings] = await Promise.all([
          sb.rpc("stock_as_of", { p_date: asOf }),
          sb.from("categories").select("id,name,active").order("name"),
          sb.from("brands").select("id,name,active").order("name"),
          sb.from("shop_settings").select("low_stock_coverage_days").eq("id", 1).maybeSingle(),
        ]);
        if (stock.error) throw stock.error;
        if (cats.error) throw cats.error;
        if (brs.error) throw brs.error;
        if (!active) return;
        setRows(((stock.data as StockRow[]) || []).map((r) => ({ ...r, quantity: num(r.quantity), wholesale_price: num(r.wholesale_price), selling_price: num(r.selling_price), low_stock_threshold: num(r.low_stock_threshold) })));
        setCategories((cats.data as Category[]) || []);
        setBrands((brs.data as Brand[]) || []);
        if (settings.data && num((settings.data as { low_stock_coverage_days?: number }).low_stock_coverage_days) > 0) setCoverageDays(num((settings.data as { low_stock_coverage_days?: number }).low_stock_coverage_days));
      } catch (err) {
        if (active) setError(errorMessage(err));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [asOf, tick, reload]);

  useEffect(() => {
    if (report !== "item" || !itemProductId) return;
    let active = true;
    setItemLoading(true);
    supabase()
      .rpc("stock_item_report", { p_product_id: itemProductId, p_from: singleFrom, p_to: singleTo })
      .then(({ data, error: err }) => {
        if (!active) return;
        if (err) setError(errorMessage(err));
        else setItemReport(data as ItemReport);
        setItemLoading(false);
      });
    return () => {
      active = false;
    };
  }, [report, itemProductId, singleFrom, singleTo, tick, reload]);

  function changeReport(next: ReportKey) {
    setReport(next);
    setQuery("");
    setError("");
    setParams(next === "complete" ? {} : { report: next }, { replace: true });
  }

  const searched = useMemo(() => {
    const term = clean(debouncedQuery).toLowerCase();
    return rows.filter((r) => !term || [r.name, r.sku, r.brand_name, r.category_name].some((v) => (v || "").toLowerCase().includes(term)));
  }, [rows, debouncedQuery]);

  function stockCost(r: StockRow) { return num(r.quantity) * num(r.wholesale_price); }
  function retailValue(r: StockRow) { return num(r.quantity) * num(r.selling_price); }

  const displayed = useMemo(() => {
    let list = [...searched];
    switch (report) {
      case "category": list = list.filter((r) => categoryId && r.category_id === categoryId); break;
      case "brand": list = list.filter((r) => brandId && r.brand_id === brandId); break;
      case "low": list = list.filter((r) => num(r.quantity) <= num(r.low_stock_threshold) && num(r.quantity) > 0); break;
      case "out": list = list.filter((r) => num(r.quantity) <= 0); break;
      default: break;
    }
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [searched, report, categoryId, brandId]);

  const totals = useMemo(() => ({
    units: displayed.reduce((s, r) => s + num(r.quantity), 0),
    cost: displayed.reduce((s, r) => s + stockCost(r), 0),
    retail: displayed.reduce((s, r) => s + retailValue(r), 0),
    sold: displayed.reduce((s, r) => s + num(r.units_sold), 0),
    lows: displayed.filter((r) => num(r.quantity) > 0 && num(r.quantity) <= num(r.low_stock_threshold)).length,
  }), [displayed]);

  function suggestedQty(r: StockRow): number {
    const velocity = num(r.units_sold_30d) / 30;
    const target = Math.ceil(velocity * coverageDays + num(r.low_stock_threshold));
    return Math.max(0, target - num(r.quantity));
  }

  function addToList(r: StockRow) {
    const qty = Math.max(1, suggestedQty(r));
    setPurchaseList((prev) => {
      const found = prev.find((x) => x.product_id === r.product_id);
      if (found) return prev.map((x) => (x.product_id === r.product_id ? { ...x, quantity: Math.max(x.quantity, qty) } : x));
      return [...prev, { product_id: r.product_id, name: r.name, sku: r.sku, quantity: qty }];
    });
  }

  function exportCurrent(kind: "csv" | "excel") {
    const name = `${report}-stock-${asOf}`;
    if (report === "item" && itemReport) {
      csv(kind, name, ["Date", "Type", "Quantity change", "Unit cost", "Reason", "Employee"], itemReport.movements.map((m) => [dateTime(m.occurred_at), MOVE_LABELS[m.type] || m.type, num(m.qty_delta), num(m.unit_cost), m.reason || "", m.employee_name || ""]));
      return;
    }
    const headers = report === "valuation"
      ? ["Product", "Brand", "Category", "Quantity", "Wholesale cost", "Stock cost", "Selling price", "Retail value", "Potential gross profit"]
      : ["Product", "SKU", "Brand", "Category", "Quantity", "Wholesale", "Selling", "Stock cost", "Retail value", "Units sold", ...(report === "low" ? ["Threshold", "Suggested reorder"] : [])];
    const body = displayed.map((r) => report === "valuation"
      ? [r.name, r.brand_name || "", r.category_name || "", num(r.quantity), num(r.wholesale_price), stockCost(r), num(r.selling_price), retailValue(r), retailValue(r) - stockCost(r)]
      : [r.name, r.sku, r.brand_name || "", r.category_name || "", num(r.quantity), num(r.wholesale_price), num(r.selling_price), stockCost(r), retailValue(r), num(r.units_sold), ...(report === "low" ? [num(r.low_stock_threshold), suggestedQty(r)] : [])]);
    csv(kind, name, headers, body);
  }

  const reportTitle = REPORTS.find((r) => r.key === report)?.label || "Stock";
  const filteredProductsForItem = useMemo(() => {
    const term = clean(itemSearch).toLowerCase();
    return rows.filter((r) => !term || [r.name, r.sku, r.brand_name].some((v) => (v || "").toLowerCase().includes(term))).slice(0, 12);
  }, [rows, itemSearch]);

  return (
    <div>
      <PageHeader
        title="Stock Reports"
        subtitle="Current and historical stock, valuation, movement history and reorder planning."
        actions={
          <>
            <Button variant="secondary" icon={<FileText size={17} />} onClick={() => window.print()}>Print / PDF</Button>
            <Button variant="secondary" icon={<ArrowDownToLine size={17} />} onClick={() => exportCurrent("excel")}>Excel</Button>
            <Button variant="secondary" icon={<FileSpreadsheet size={17} />} onClick={() => exportCurrent("csv")}>CSV</Button>
            <Button icon={<ShoppingBasket size={17} />} onClick={() => setListOpen(true)}>Purchase list ({purchaseList.length})</Button>
          </>
        }
      />
      {error && <div className="mb-4"><ErrorBanner message={error} onRetry={() => setReload((n) => n + 1)} /></div>}

      <div className="no-print flex gap-1.5 overflow-x-auto pb-2">
        {REPORTS.map((r) => (
          <button key={r.key} type="button" onClick={() => changeReport(r.key)} className={cx("min-h-[42px] shrink-0 rounded-xl border px-3.5 text-sm font-semibold transition", report === r.key ? "border-mint bg-mint/15 text-mint" : "border-line text-slate-400 hover:text-white")}>
            {r.label}
          </button>
        ))}
      </div>

      {report !== "item" ? (
        <>
          <Card className="no-print mt-2 p-4">
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              <Field label={report === "historical" ? "Reconstruct stock on date" : "Stock as of date"} hint={asOf !== today ? "Historical quantities reconstructed from timestamped stock movements." : "Current live stock."}>
                <Input type="date" value={asOf} max={today} onChange={(e) => setAsOf(e.target.value)} />
              </Field>
              {report === "category" && (
                <Field label="Category">
                  <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                    <option value="">Select category</option>
                    {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </Select>
                </Field>
              )}
              {report === "brand" && (
                <Field label="Company / brand">
                  <Select value={brandId} onChange={(e) => setBrandId(e.target.value)}>
                    <option value="">Select brand</option>
                    {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                  </Select>
                </Field>
              )}
              <Field label="Search products">
                <SearchBox value={query} onChange={setQuery} placeholder="Name, SKU, brand, category…" />
              </Field>
              {(report === "low" || report === "valuation") && (
                <Field label="Coverage days for reorder suggestion" hint="Used to estimate a suggested order from the last 30 days of sales.">
                  <Input type="number" min={1} max={180} value={coverageDays} onChange={(e) => setCoverageDays(Math.max(1, num(e.target.value)))} />
                </Field>
              )}
            </div>
            {asOf !== today && <p className="mt-3 flex items-center gap-2 rounded-xl border border-amber/20 bg-amber/10 px-3 py-2 text-xs text-amber"><CalendarDays size={14} /> Historical view: quantities are rebuilt from stock movements as of {dateShort(asOf)}. Valuations use the product's current cost and selling price.</p>}
          </Card>

          {loading ? (
            <Loading label="Building stock report…" />
          ) : (report === "category" && !categoryId) || (report === "brand" && !brandId) ? (
            <div className="mt-4"><Empty title={`Choose a ${report}`} text={`Select a ${report === "category" ? "category" : "brand"} above to see its stock report.`} /></div>
          ) : displayed.length === 0 ? (
            <div className="mt-4"><Empty title="No products in this report" text={report === "out" ? "Every product currently has stock." : report === "low" ? "No products are below their low-stock threshold." : "Try changing the filters or date."} /></div>
          ) : (
            <>
              <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-5">
                <Card className="p-3.5"><p className="text-[11px] text-slate-500">Products</p><p className="mt-1 text-xl font-bold text-white">{displayed.length}</p></Card>
                <Card className="p-3.5"><p className="text-[11px] text-slate-500">Units</p><p className="mt-1 text-xl font-bold text-white">{totals.units}</p></Card>
                <Card className="p-3.5"><p className="text-[11px] text-slate-500">Wholesale stock value</p><p className="mt-1 text-xl font-bold text-white">{money(totals.cost, true)}</p></Card>
                <Card className="p-3.5"><p className="text-[11px] text-slate-500">Potential retail value</p><p className="mt-1 text-xl font-bold text-mint">{money(totals.retail, true)}</p></Card>
                <Card className="p-3.5"><p className="text-[11px] text-slate-500">Potential gross profit</p><p className="mt-1 text-xl font-bold text-mint">{money(totals.retail - totals.cost, true)}</p></Card>
              </div>
              {report === "valuation" ? (
                <div className="table-wrap mt-4 bg-panel/60">
                  <table className="data-table">
                    <thead><tr><th>Product</th><th>Brand / category</th><th className="text-right">Qty</th><th className="text-right">Wholesale</th><th className="text-right">Stock cost</th><th className="text-right">Retail</th><th className="text-right">Retail value</th><th className="text-right">Potential profit</th></tr></thead>
                    <tbody>
                      {displayed.map((r) => (
                        <tr key={r.product_id}>
                          <td><p className="font-semibold text-white">{r.name}</p><p className="text-xs text-slate-600">{r.sku}</p></td>
                          <td className="text-slate-400">{[r.brand_name, r.category_name].filter(Boolean).join(" · ")}</td>
                          <td className="text-right">{num(r.quantity)}</td>
                          <td className="text-right">{money(r.wholesale_price)}</td>
                          <td className="text-right text-white">{money(stockCost(r))}</td>
                          <td className="text-right">{money(r.selling_price)}</td>
                          <td className="text-right text-mint">{money(retailValue(r))}</td>
                          <td className="text-right text-mint">{money(retailValue(r) - stockCost(r))}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot><tr><td colSpan={4}>Total</td><td className="text-right">{money(totals.cost)}</td><td /><td className="text-right">{money(totals.retail)}</td><td className="text-right">{money(totals.retail - totals.cost)}</td></tr></tfoot>
                  </table>
                </div>
              ) : (
                <div className="table-wrap mt-4 bg-panel/60">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>Product</th><th>Brand / category</th><th className="text-right">Quantity</th><th className="text-right">Wholesale</th><th className="text-right">Selling</th><th className="text-right">Stock cost</th><th className="text-right">Retail value</th><th className="text-right">Units sold</th>
                        {(report === "low" || report === "historical" || report === "complete") && <th className="text-right">Reorder</th>}
                        {(report === "low" || report === "out") && <th></th>}
                      </tr>
                    </thead>
                    <tbody>
                      {displayed.map((r) => {
                        const low = num(r.quantity) <= num(r.low_stock_threshold);
                        return (
                          <tr key={r.product_id}>
                            <td><p className="font-semibold text-white">{r.name}</p><p className="text-xs text-slate-600">{r.sku}</p></td>
                            <td className="text-slate-400">{[r.brand_name, r.category_name].filter(Boolean).join(" · ")}</td>
                            <td className="text-right"><Badge tone={num(r.quantity) <= 0 ? "red" : low ? "amber" : "green"}>{num(r.quantity)}</Badge>{report === "low" && <p className="mt-1 text-[10px] text-slate-600">min {num(r.low_stock_threshold)}</p>}</td>
                            <td className="text-right text-slate-400">{money(r.wholesale_price)}</td>
                            <td className="text-right">{money(r.selling_price)}</td>
                            <td className="text-right text-white">{money(stockCost(r))}</td>
                            <td className="text-right text-mint">{money(retailValue(r))}</td>
                            <td className="text-right text-slate-300">{num(r.units_sold)}</td>
                            {(report === "low" || report === "historical" || report === "complete") && <td className="text-right font-semibold text-amber">{report === "complete" ? "—" : suggestedQty(r)}</td>}
                            {(report === "low" || report === "out") && <td className="text-right"><Button size="sm" variant="secondary" onClick={() => addToList(r)}>+ List</Button></td>}
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot><tr><td colSpan={5}>Total</td><td className="text-right">{money(totals.cost)}</td><td className="text-right">{money(totals.retail)}</td><td className="text-right">{totals.sold}</td><td colSpan={2} /></tr></tfoot>
                  </table>
                </div>
              )}
            </>
          )}
        </>
      ) : (
        <>
          <Card className="no-print mt-2 p-4">
            <div className="grid gap-3 md:grid-cols-[1fr_1fr_1fr]">
              <Field label="Find a product">
                <SearchBox value={itemSearch} onChange={setItemSearch} placeholder="Search name, SKU or brand…" />
              </Field>
              <Field label="Report from date"><Input type="date" value={singleFrom} onChange={(e) => setSingleFrom(e.target.value)} /></Field>
              <Field label="Report to date"><Input type="date" value={singleTo} onChange={(e) => setSingleTo(e.target.value)} /></Field>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {filteredProductsForItem.map((p) => (
                <button key={p.product_id} type="button" onClick={() => setItemProductId(p.product_id)} className={cx("rounded-xl border px-3 py-2 text-left text-sm font-medium", itemProductId === p.product_id ? "border-mint bg-mint/10 text-mint" : "border-line text-slate-300 hover:border-slate-500")}>
                  {p.name} <span className="text-xs text-slate-500">· {p.sku}</span>
                </button>
              ))}
            </div>
          </Card>

          {!itemProductId ? (
            <div className="mt-4"><Empty title="Select a product" text="Choose a product above to see its opening stock, purchases, sales, returns, damages, adjustments and full movement history." /></div>
          ) : itemLoading ? (
            <Loading label="Building single item report…" />
          ) : itemReport ? (
            <>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-panel/70 px-4 py-3">
                <div><h2 className="text-lg font-bold text-white">{itemReport.product.name}</h2><p className="text-xs text-slate-500">{itemReport.product.sku} · {[itemReport.product.brand_name, itemReport.product.category_name].filter(Boolean).join(" · ")}</p></div>
                <Badge tone={num(itemReport.closing) <= 0 ? "red" : "green"}>Closing stock {itemReport.closing}</Badge>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
                {[
                  ["Opening stock", itemReport.opening], ["Initial stock", itemReport.initial], ["Purchased", itemReport.purchased], ["Sold", itemReport.sold],
                  ["Customer returns", itemReport.customer_returns], ["Damaged", itemReport.damaged], ["Lost", itemReport.lost], ["Adjustments", itemReport.adjustments],
                ].map(([label, value]) => (
                  <Card key={String(label)} className="p-3.5"><p className="text-[11px] text-slate-500">{label}</p><p className="mt-1 text-xl font-bold text-white">{num(value)}</p></Card>
                ))}
              </div>
              <div className="mt-3 rounded-2xl border border-mint/20 bg-mint/5 px-4 py-3 text-sm text-slate-300">
                Opening {itemReport.opening} + initial {itemReport.initial} + purchases {itemReport.purchased} + customer returns {itemReport.customer_returns} + adjustments {itemReport.adjustments} − sales {itemReport.sold} − supplier returns {itemReport.supplier_returns} − damaged {itemReport.damaged} − lost {itemReport.lost} = <b className="text-mint">closing {itemReport.closing}</b>
              </div>
              <Card className="mt-4 p-4">
                <h3 className="font-bold text-white">Stock movement history</h3>
                {itemReport.movements.length === 0 ? <p className="mt-3 text-sm text-slate-500">No movements in this period.</p> : (
                  <div className="table-wrap mt-3">
                    <table className="data-table">
                      <thead><tr><th>Date &amp; time</th><th>Movement</th><th className="text-right">Qty change</th><th className="text-right">Unit cost</th><th>Reason / reference</th><th>Employee</th></tr></thead>
                      <tbody>
                        {itemReport.movements.map((m, i) => (
                          <tr key={i}>
                            <td className="whitespace-nowrap text-xs text-slate-400">{dateTime(m.occurred_at)}</td>
                            <td className="font-medium text-white">{MOVE_LABELS[m.type] || m.type}</td>
                            <td className={cx("text-right font-bold", num(m.qty_delta) >= 0 ? "text-mint" : "text-danger")}>{num(m.qty_delta) > 0 ? "+" : ""}{num(m.qty_delta)}</td>
                            <td className="text-right text-slate-400">{m.unit_cost != null ? money(m.unit_cost) : "—"}</td>
                            <td className="text-slate-400">{m.reason || "—"}{m.reference_type ? <span className="text-xs text-slate-600"> · {m.reference_type}</span> : null}</td>
                            <td className="text-slate-400">{m.employee_name || "System"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            </>
          ) : <Empty title="No report data" />}
        </>
      )}

      <Modal open={listOpen} onClose={() => setListOpen(false)} title="Purchase list" wide footer={
        <>
          {purchaseList.length > 0 && <Button variant="ghost" icon={<Trash2 size={16} />} onClick={() => setPurchaseList([])}>Clear list</Button>}
          <Button variant="secondary" onClick={() => csv("csv", "purchase-list", ["Product", "SKU", "Suggested quantity"], purchaseList.map((x) => [x.name, x.sku, x.quantity]))} icon={<FileSpreadsheet size={16} />}>Export CSV</Button>
          <Button onClick={() => setListOpen(false)}>Close</Button>
        </>
      }>
        <p className="mb-3 text-sm leading-relaxed text-slate-400">A planning list for the owner. Nothing is purchased or changed in stock from this list.</p>
        {purchaseList.length === 0 ? <Empty title="Purchase list is empty" text="Open Low Stock or Out of Stock and tap “+ List” on products you plan to reorder." /> : (
          <div className="space-y-2">
            {purchaseList.map((x) => (
              <div key={x.product_id} className="flex items-center gap-3 rounded-xl border border-line bg-ink/40 p-3">
                <div className="min-w-0 flex-1"><p className="truncate font-semibold text-white">{x.name}</p><p className="text-xs text-slate-500">{x.sku}</p></div>
                <Input type="number" min={1} value={x.quantity} onChange={(e) => setPurchaseList((prev) => prev.map((p) => p.product_id === x.product_id ? { ...p, quantity: Math.max(1, num(e.target.value)) } : p))} className="min-h-[42px] w-24 px-2 py-1.5 text-center" aria-label={`Order quantity for ${x.name}`} />
                <button type="button" onClick={() => setPurchaseList((prev) => prev.filter((p) => p.product_id !== x.product_id))} className="rounded-lg p-2 text-slate-500 hover:text-red-300" aria-label="Remove"><Trash2 size={17} /></button>
              </div>
            ))}
          </div>
        )}
      </Modal>

      {report === "item" && itemReport ? createPortal(
        <div className="print-area" aria-hidden="true">
          <div style={{ textAlign: "center", marginBottom: 8 }}><div style={{ fontSize: 17, fontWeight: 800 }}>Stock Movement Report</div><div style={{ fontWeight: 700 }}>{itemReport.product.name}</div><div>{singleFrom} to {singleTo}</div></div>
          <div style={{ borderTop: "1px dashed #999", borderBottom: "1px dashed #999", padding: "5px 0", margin: "6px 0", fontSize: 10 }}>
            <div>Opening: {itemReport.opening} · Initial: {itemReport.initial} · Purchased: {itemReport.purchased} · Sold: {itemReport.sold}</div>
            <div>Customer returns: {itemReport.customer_returns} · Supplier returns: {itemReport.supplier_returns}</div>
            <div>Damaged: {itemReport.damaged} · Lost: {itemReport.lost} · Adjustments: {itemReport.adjustments}</div>
            <div style={{ fontWeight: 800 }}>Closing stock: {itemReport.closing}</div>
          </div>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 9 }}>
            <thead><tr><th style={{ textAlign: "left" }}>Date</th><th style={{ textAlign: "left" }}>Movement</th><th style={{ textAlign: "right" }}>Qty</th><th style={{ textAlign: "left" }}>Reason</th><th style={{ textAlign: "left" }}>Employee</th></tr></thead>
            <tbody>{itemReport.movements.slice(0, 150).map((m, i) => <tr key={i}><td>{dateTime(m.occurred_at)}</td><td>{MOVE_LABELS[m.type] || m.type}</td><td style={{ textAlign: "right" }}>{num(m.qty_delta)}</td><td>{m.reason || ""}</td><td>{m.employee_name || "System"}</td></tr>)}</tbody>
          </table>
          <div style={{ textAlign: "center", marginTop: 10, borderTop: "1px dashed #999", paddingTop: 6 }}>Generated by Shop Manager</div>
        </div>,
        document.body
      ) : report !== "item" ? createPortal(
        <div className="print-area" aria-hidden="true">
          <div style={{ textAlign: "center", marginBottom: 8 }}><div style={{ fontSize: 17, fontWeight: 800 }}>Stock Report</div><div style={{ fontWeight: 700 }}>{reportTitle}</div><div>As of {asOf}</div></div>
          <div style={{ borderTop: "1px dashed #999", borderBottom: "1px dashed #999", padding: "5px 0", margin: "6px 0", fontSize: 10 }}>
            <div>Products: {displayed.length} · Units: {totals.units}</div>
            <div>Stock cost: {money(totals.cost)} · Retail value: {money(totals.retail)} · Potential profit: {money(totals.retail - totals.cost)}</div>
          </div>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 9 }}>
            <thead><tr><th style={{ textAlign: "left" }}>Product</th><th style={{ textAlign: "left" }}>Brand</th><th style={{ textAlign: "right" }}>Qty</th><th style={{ textAlign: "right" }}>Cost</th><th style={{ textAlign: "right" }}>Selling</th><th style={{ textAlign: "right" }}>Stock cost</th><th style={{ textAlign: "right" }}>Retail value</th></tr></thead>
            <tbody>{displayed.slice(0, 120).map((r) => <tr key={r.product_id}><td>{r.name}</td><td>{r.brand_name || ""}</td><td style={{ textAlign: "right" }}>{num(r.quantity)}</td><td style={{ textAlign: "right" }}>{Number(r.wholesale_price).toLocaleString()}</td><td style={{ textAlign: "right" }}>{Number(r.selling_price).toLocaleString()}</td><td style={{ textAlign: "right" }}>{stockCost(r).toLocaleString()}</td><td style={{ textAlign: "right" }}>{retailValue(r).toLocaleString()}</td></tr>)}</tbody>
          </table>
          <div style={{ textAlign: "center", marginTop: 10, borderTop: "1px dashed #999", paddingTop: 6 }}>Generated by Shop Manager</div>
        </div>,
        document.body
      ) : null}
    </div>
  );
}
