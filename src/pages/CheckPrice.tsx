import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Boxes, Eye, EyeOff, Search, TrendingUp } from "lucide-react";
import { supabase } from "../lib/supabase";
import { useStaff } from "../lib/auth";
import { useDebounced, useRefreshTick } from "../lib/hooks";
import { errorMessage, money, num, pct } from "../lib/format";
import type { Product } from "../types";
import { Badge, Button, Card, Empty, ErrorBanner, Loading, PageHeader, SearchBox } from "../components/ui";

function clean(v: string): string {
  return v.replace(/[,%()*]/g, " ").replace(/\s+/g, " ").trim();
}

export default function CheckPrice() {
  const staff = useStaff();
  const isAdmin = staff?.role === "admin";
  const [query, setQuery] = useState("");
  const debounced = useDebounced(query, 220);
  const [rows, setRows] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const tick = useRefreshTick(["products", "product_stock"]);
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    const sb = supabase();
    const table = isAdmin ? "product_catalog_admin" : "product_catalog";
    let q = sb
      .from(table)
      .select("*")
      .eq("active", true)
      .order("name")
      .limit(60);
    const term = clean(debounced);
    if (term) {
      q = q.or(`name.ilike.%${term}%,sku.ilike.%${term}%,model.ilike.%${term}%,brand_name.ilike.%${term}%,category_name.ilike.%${term}%`);
    }
    q.then(({ data, error: err }) => {
      if (!active) return;
      if (err) setError(errorMessage(err));
      setRows((data as Product[]) || []);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [debounced, isAdmin, tick]);

  return (
    <div>
      <PageHeader
        title="Check Price"
        subtitle={isAdmin ? "Look up cost, retail price, margin and stock without making a sale." : "Look up the retail price and available stock."}
      />
      <Card className="p-4">
        <SearchBox value={query} onChange={setQuery} placeholder="Name, brand, model, category or SKU…" autoFocus />
        <p className="mt-2 text-xs text-slate-500">Results update as you type. Showing up to 60 closest matches.</p>
      </Card>

      {error && <div className="mt-4"><ErrorBanner message={error} /></div>}
      {loading ? (
        <Loading label="Checking prices…" />
      ) : rows.length === 0 ? (
        <div className="mt-4">
          <Empty
            title="No product found"
            text={isAdmin ? "Try another spelling or add the product from Products." : "Ask the owner to add this product to inventory."}
            action={isAdmin ? <Button size="sm" variant="secondary" onClick={() => navigate("/products?new=1")}>Add product</Button> : undefined}
          />
        </div>
      ) : (
        <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((p) => {
            const stock = num(p.quantity);
            const low = stock <= num(p.low_stock_threshold);
            const cost = p.wholesale_price == null ? null : num(p.wholesale_price);
            const profit = cost == null ? null : num(p.selling_price) - cost;
            return (
              <Card key={p.id} className="p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-bold leading-snug text-white">{p.name}</h2>
                    <p className="mt-1 text-xs text-slate-500">{[p.brand_name, p.category_name, p.model].filter(Boolean).join(" · ") || "Uncategorised"}</p>
                    <p className="mt-0.5 font-mono text-[11px] text-slate-600">{p.sku}</p>
                  </div>
                  <Badge tone={stock === 0 ? "red" : low ? "amber" : "green"}>{stock === 0 ? "Out of stock" : `${stock} in stock`}</Badge>
                </div>

                <div className="mt-4 flex items-end justify-between gap-3 border-t border-line pt-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Retail price</p>
                    <p className="mt-0.5 text-2xl font-extrabold text-mint">{money(p.selling_price)}</p>
                  </div>
                  {isAdmin && cost != null && (
                    <div className="text-right">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Wholesale</p>
                      <p className="mt-0.5 text-lg font-bold text-slate-200">{money(cost)}</p>
                    </div>
                  )}
                </div>

                {isAdmin && cost != null && (
                  <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-ink/45 p-3 text-center">
                    <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Profit / unit</p><p className="mt-0.5 text-sm font-bold text-white">{money(profit)}</p></div>
                    <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Margin</p><p className="mt-0.5 text-sm font-bold text-mint">{profit != null ? pct(num(p.profit_margin)) : "—"}</p></div>
                    <div><p className="text-[10px] uppercase tracking-wide text-slate-500">Units sold</p><p className="mt-0.5 text-sm font-bold text-white">{num(p.units_sold)}</p></div>
                  </div>
                )}

                {isAdmin && cost == null && (
                  <div className="mt-3 flex items-center gap-2 rounded-xl bg-amber/10 px-3 py-2 text-xs text-amber">
                    <EyeOff size={14} /> Wholesale cost is not set for this product. Edit it in Products.
                  </div>
                )}
                {!isAdmin && (
                  <p className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-600"><Eye size={13} /> Wholesale cost and profit are restricted to the owner.</p>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
