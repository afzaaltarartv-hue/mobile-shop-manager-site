import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, useAuth, useStaff } from "./lib/auth";
import Layout from "./components/Layout";
import { ForcedPasswordChange, Landing, NetworkError, PendingDevice, SchemaError, SetupConfig } from "./pages/AuthScreens";
import { AdminDashboard, CashierHome } from "./pages/Dashboard";
import POS from "./pages/POS";
import CheckPrice from "./pages/CheckPrice";
import Products from "./pages/Products";
import StockReports from "./pages/StockReports";
import CustomerKhata from "./pages/CustomerKhata";
import CustomerAccountPage from "./pages/CustomerAccount";
import VendorKhata from "./pages/VendorKhata";
import VendorDetail from "./pages/VendorDetail";
import SalesReports from "./pages/SalesReports";
import Purchases from "./pages/Purchases";
import PurchaseDetail from "./pages/PurchaseDetail";
import Expenses from "./pages/Expenses";
import CashClosing from "./pages/CashClosing";
import Analytics from "./pages/Analytics";
import Employees from "./pages/Employees";
import Settings from "./pages/Settings";
import type { ReactNode } from "react";

function AdminOnly({ children }: { children: ReactNode }) {
  const staff = useStaff();
  if (!staff) return null;
  if (staff.role !== "admin") return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

function CollectOnly({ children }: { children: ReactNode }) {
  const staff = useStaff();
  if (!staff) return null;
  if (staff.role === "cashier" && !staff.employee.can_collect_payments) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

function DashboardRoute() {
  const staff = useStaff();
  return staff?.role === "admin" ? <AdminDashboard /> : <CashierHome />;
}

function StaffRoutes() {
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<DashboardRoute />} />
        <Route path="/sale" element={<POS />} />
        <Route path="/price" element={<CheckPrice />} />
        <Route path="/sales" element={<SalesReports />} />
        <Route path="/customers" element={<CollectOnly><CustomerKhata /></CollectOnly>} />
        <Route path="/customers/:customerId" element={<CollectOnly><CustomerAccountPage /></CollectOnly>} />
        <Route path="/products" element={<AdminOnly><Products /></AdminOnly>} />
        <Route path="/stock" element={<AdminOnly><StockReports /></AdminOnly>} />
        <Route path="/vendors" element={<AdminOnly><VendorKhata /></AdminOnly>} />
        <Route path="/vendors/:vendorId" element={<AdminOnly><VendorDetail /></AdminOnly>} />
        <Route path="/purchases" element={<AdminOnly><Purchases /></AdminOnly>} />
        <Route path="/purchases/:purchaseId" element={<AdminOnly><PurchaseDetail /></AdminOnly>} />
        <Route path="/expenses" element={<AdminOnly><Expenses /></AdminOnly>} />
        <Route path="/cash" element={<AdminOnly><CashClosing /></AdminOnly>} />
        <Route path="/analytics" element={<AdminOnly><Analytics /></AdminOnly>} />
        <Route path="/employees" element={<AdminOnly><Employees /></AdminOnly>} />
        <Route path="/settings" element={<AdminOnly><Settings /></AdminOnly>} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Route>
    </Routes>
  );
}

function Gate() {
  const { state } = useAuth();
  switch (state.kind) {
    case "loading":
      return (
        <div className="flex min-h-screen items-center justify-center px-4">
          <div className="text-center">
            <div className="mx-auto h-12 w-12 animate-spin rounded-full border-2 border-line border-t-mint" />
            <p className="mt-4 text-sm text-slate-400">Connecting to the shop cloud…</p>
          </div>
        </div>
      );
    case "config":
      return <SetupConfig />;
    case "schema_error":
      return <SchemaError message={state.message} />;
    case "network_error":
      return <NetworkError message={state.message} />;
    case "landing":
      return <Landing />;
    case "pending_device":
      return <PendingDevice label={state.device.device_label} id={state.device.id} />;
    case "revoked_device":
      return <PendingDevice revoked label={state.device.device_label} id={state.device.id} />;
    case "must_change_password":
      return <ForcedPasswordChange />;
    case "admin":
    case "cashier":
      return <StaffRoutes />;
    default:
      return null;
  }
}

export default function App() {
  return (
    <HashRouter>
      <AuthProvider>
        <Gate />
      </AuthProvider>
    </HashRouter>
  );
}
