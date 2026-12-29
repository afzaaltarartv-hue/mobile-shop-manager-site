import { useEffect, useMemo, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import {
  BarChart3,
  Boxes,
  Calculator,
  ChevronRight,
  CircleDollarSign,
  ClipboardList,
  CreditCard,
  FileBarChart2,
  LayoutDashboard,
  LogOut,
  Menu,
  PackagePlus,
  ReceiptText,
  Search,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Store,
  Truck,
  Users,
  WalletCards,
  WifiOff,
} from "lucide-react";
import { useAuth, useStaff } from "../lib/auth";
import { useGlobalRealtime, useOnline, useRefreshTick } from "../lib/hooks";
import { supabase } from "../lib/supabase";
import { cx, Modal } from "./ui";

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  admin?: boolean;
  cashier?: boolean;
}

const ALL_NAV: NavItem[] = [
  { to: "/dashboard", label: "Dashboard", icon: LayoutDashboard, admin: true, cashier: true },
  { to: "/sale", label: "New Sale", icon: ShoppingCart, admin: true, cashier: true },
  { to: "/price", label: "Check Price", icon: Search, admin: true, cashier: true },
  { to: "/products", label: "Products", icon: Boxes, admin: true },
  { to: "/stock", label: "Stock Reports", icon: ClipboardList, admin: true },
  { to: "/customers", label: "Customer Khata", icon: WalletCards, admin: true, cashier: true },
  { to: "/vendors", label: "Vendor Khata", icon: Truck, admin: true },
  { to: "/sales", label: "Sales Reports", icon: ReceiptText, admin: true, cashier: true },
  { to: "/purchases", label: "Purchases", icon: PackagePlus, admin: true },
  { to: "/expenses", label: "Expenses", icon: CircleDollarSign, admin: true },
  { to: "/cash", label: "Cash Closing", icon: Calculator, admin: true },
  { to: "/analytics", label: "Analytics", icon: BarChart3, admin: true },
  { to: "/employees", label: "Employees & Devices", icon: Users, admin: true },
  { to: "/settings", label: "Settings", icon: Settings, admin: true },
];

function NavRow({ item, onClick }: { item: NavItem; onClick?: () => void }) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      onClick={onClick}
      className={({ isActive }) =>
        cx(
          "flex min-h-[48px] items-center gap-3 rounded-xl px-3.5 py-2.5 text-[15px] font-medium transition",
          isActive ? "bg-mint/15 text-mint" : "text-slate-400 hover:bg-white/[0.04] hover:text-white"
        )
      }
    >
      <Icon size={19} />
      <span>{item.label}</span>
    </NavLink>
  );
}

export default function Layout() {
  const staff = useStaff();
  const { state, signOut } = useAuth();
  const online = useOnline();
  const [moreOpen, setMoreOpen] = useState(false);
  const [shopName, setShopName] = useState("Shop Manager");
  const tick = useRefreshTick();
  useGlobalRealtime(!!staff);

  useEffect(() => {
    let active = true;
    supabase()
      .from("shop_settings")
      .select("shop_name")
      .eq("id", 1)
      .maybeSingle()
      .then(({ data }) => {
        if (active && data?.shop_name) setShopName(data.shop_name);
      });
    return () => {
      active = false;
    };
  }, [tick]);

  const nav = useMemo(() => {
    if (!staff) return [];
    let items = ALL_NAV.filter((item) => (staff.role === "admin" ? item.admin : item.cashier));
    if (staff.role === "cashier" && !staff.employee.can_collect_payments) items = items.filter((i) => i.to !== "/customers");
    if (staff.role === "cashier") items = items.map((i) => (i.to === "/sales" ? { ...i, label: "My Sales" } : i));
    return items;
  }, [staff]);

  const mobilePrimary = useMemo(() => {
    const wanted = ["/dashboard", "/sale", "/price", "/sales", "/customers"];
    return wanted.map((path) => nav.find((n) => n.to === path)).filter(Boolean).slice(0, 4) as NavItem[];
  }, [nav]);

  if (!staff) return null;

  return (
    <div className="min-h-screen lg:flex">
      <aside className="no-print fixed inset-y-0 left-0 z-30 hidden w-[252px] flex-col border-r border-line/70 bg-[#0d1625]/95 backdrop-blur lg:flex">
        <div className="flex items-center gap-3 px-5 py-5">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-mint text-ink">
            <Store size={23} strokeWidth={2.4} />
          </div>
          <div className="min-w-0">
            <p className="truncate text-[15px] font-bold leading-tight text-white">{shopName}</p>
            <p className="text-xs text-slate-500">Retail management</p>
          </div>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 pb-4">
          {nav.map((item) => (
            <NavRow key={item.to} item={item} />
          ))}
        </nav>
        <div className="border-t border-line/70 p-3">
          <div className="mb-2 rounded-xl bg-ink/45 px-3.5 py-3">
            <div className="flex items-center gap-2">
              {staff.role === "admin" ? <ShieldCheck size={16} className="text-mint" /> : <CreditCard size={16} className="text-amber" />}
              <p className="truncate text-sm font-semibold text-white">{staff.employee.full_name}</p>
            </div>
            <p className="mt-0.5 text-xs uppercase tracking-wider text-slate-500">{staff.role === "admin" ? "Administrator" : "Cashier"}</p>
          </div>
          {staff.role === "admin" && (
            <button type="button" onClick={() => void signOut()} className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 text-sm text-slate-400 hover:bg-white/5 hover:text-white">
              <LogOut size={17} /> Sign out
            </button>
          )}
        </div>
      </aside>

      <div className="flex min-h-screen min-w-0 flex-1 flex-col lg:pl-[252px]">
        <header className="no-print sticky top-0 z-20 border-b border-line/60 bg-ink/85 px-4 py-3 backdrop-blur-xl sm:px-6">
          <div className="mx-auto flex max-w-[1500px] items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5 lg:hidden">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-mint text-ink">
                <Store size={19} />
              </div>
              <div className="min-w-0">
                <p className="truncate text-sm font-bold text-white">{shopName}</p>
                <p className="text-[11px] text-slate-500">
                  {staff.employee.full_name} · {staff.role === "admin" ? "Admin" : "Cashier"}
                </p>
              </div>
            </div>
            <div className="hidden items-center gap-2 text-sm text-slate-400 lg:flex">
              <span className="font-medium text-slate-200">{staff.employee.full_name}</span>
              <span className="text-slate-600">/</span>
              <span>{shopName}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className={cx("pill", online ? "bg-mint/10 text-mint" : "bg-danger/15 text-red-300")}>
                <span className={cx("h-1.5 w-1.5 rounded-full", online ? "bg-mint" : "bg-danger")} />
                {online ? "Online" : "Offline"}
              </span>
              <button type="button" onClick={() => setMoreOpen(true)} className="rounded-xl border border-line p-2.5 text-slate-300 lg:hidden" aria-label="Open menu">
                <Menu size={20} />
              </button>
              {staff.role === "admin" && (
                <button type="button" onClick={() => void signOut()} className="hidden rounded-xl border border-line px-3 py-2 text-sm text-slate-400 hover:text-white lg:inline-flex lg:items-center lg:gap-2">
                  <LogOut size={16} /> Sign out
                </button>
              )}
            </div>
          </div>
        </header>

        {!online && (
          <div className="no-print border-b border-amber/20 bg-amber/10 px-4 py-2 text-center text-sm font-medium text-amber">
            <WifiOff size={15} className="mr-1.5 inline" />
            You are offline. Sales cannot be finalized until the connection returns.
          </div>
        )}

        <main className="mx-auto w-full max-w-[1500px] flex-1 px-4 pb-28 pt-5 sm:px-6 lg:pb-10">
          <Outlet />
        </main>

        <nav className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-line bg-[#0d1625]/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden">
          <div className="mx-auto grid max-w-xl grid-cols-5">
            {mobilePrimary.slice(0, 4).map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={({ isActive }) =>
                    cx("flex min-h-[62px] flex-col items-center justify-center gap-1 px-1 text-[10px] font-semibold", isActive ? "text-mint" : "text-slate-500")
                  }
                >
                  <Icon size={20} />
                  <span>{item.label.replace("Customer Khata", "Khata").replace("Check Price", "Price").replace("My Sales", "Sales")}</span>
                </NavLink>
              );
            })}
            <button type="button" onClick={() => setMoreOpen(true)} className="flex min-h-[62px] flex-col items-center justify-center gap-1 text-[10px] font-semibold text-slate-500">
              <Menu size={20} />
              <span>More</span>
            </button>
          </div>
        </nav>
      </div>

      <Modal open={moreOpen} onClose={() => setMoreOpen(false)} title="Menu">
        <div className="space-y-1">
          {nav.map((item) => (
            <NavRow key={item.to} item={item} onClick={() => setMoreOpen(false)} />
          ))}
        </div>
        <div className="mt-4 border-t border-line pt-4">
          <div className="flex items-center justify-between rounded-xl bg-ink/50 px-4 py-3">
            <div>
              <p className="text-sm font-semibold text-white">{staff.employee.full_name}</p>
              <p className="text-xs uppercase tracking-wide text-slate-500">{staff.role}</p>
            </div>
            {staff.role === "admin" ? (
              <button type="button" onClick={() => void signOut()} className="flex items-center gap-2 rounded-lg px-3 py-2 text-sm text-red-300 hover:bg-red-500/10">
                <LogOut size={16} /> Sign out
              </button>
            ) : (
              <span className="text-xs text-slate-500">Approved device</span>
            )}
          </div>
          <p className="mt-3 flex items-center gap-2 px-1 text-xs text-slate-600">
            <FileBarChart2 size={13} /> {state.kind === "cashier" ? "Device access is controlled by the administrator." : "All figures are stored in the cloud database."}
          </p>
        </div>
      </Modal>
    </div>
  );
}
