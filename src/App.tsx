import React, { Suspense, useState } from 'react';
import { useLedger } from './context/LedgerContext';
import { DesktopSidebar, Nav, TabletRail } from './components/common/Nav';
import { TopBar } from './components/common/TopBar';
import { AppHeader } from './components/common/AppHeader';
import { MobileNav } from './components/common/MobileNav';
import { ToastHost } from './components/common/ToastHost';
import { DialogHost } from './components/common/DialogHost';
import { OfflineIndicator } from './components/common/OfflineIndicator';
import { UpdatePrompt } from './components/common/UpdatePrompt';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { lazyWithRetry } from './utils/lazyWithRetry';

const AuthScreen = lazyWithRetry(() =>
  import('./components/common/AuthScreen').then((m) => ({ default: m.AuthScreen })),
);
const DashboardView = lazyWithRetry(() =>
  import('./components/views/DashboardView').then((m) => ({ default: m.DashboardView })),
);
const BillingView = lazyWithRetry(() =>
  import('./components/views/BillingView').then((m) => ({ default: m.BillingView })),
);
const CustomersView = lazyWithRetry(() =>
  import('./components/views/CustomersView').then((m) => ({ default: m.CustomersView })),
);
const ProductsView = lazyWithRetry(() =>
  import('./components/views/ProductsView').then((m) => ({ default: m.ProductsView })),
);
const InventoryView = lazyWithRetry(() =>
  import('./components/views/InventoryView').then((m) => ({ default: m.InventoryView })),
);
const WarehousesView = lazyWithRetry(() =>
  import('./components/views/WarehousesView').then((m) => ({ default: m.WarehousesView })),
);
const SupplierSchemesView = lazyWithRetry(() =>
  import('./components/views/SupplierSchemesView').then((m) => ({ default: m.SupplierSchemesView })),
);
const PaymentsView = lazyWithRetry(() =>
  import('./components/views/PaymentsView').then((m) => ({ default: m.PaymentsView })),
);
const ExpensesView = lazyWithRetry(() =>
  import('./components/views/ExpensesView').then((m) => ({ default: m.ExpensesView })),
);
const CratesDepositsView = lazyWithRetry(() =>
  import('./components/views/CratesDepositsView').then((m) => ({ default: m.CratesDepositsView })),
);
const PromotionsView = lazyWithRetry(() =>
  import('./components/views/PromotionsView').then((m) => ({ default: m.PromotionsView })),
);
const TripsView = lazyWithRetry(() =>
  import('./components/views/TripsView').then((m) => ({ default: m.TripsView })),
);
const ReportsView = lazyWithRetry(() =>
  import('./components/views/ReportsView').then((m) => ({ default: m.ReportsView })),
);
const SettingsView = lazyWithRetry(() =>
  import('./components/views/SettingsView').then((m) => ({ default: m.SettingsView })),
);
const SalesmanView = lazyWithRetry(() =>
  import('./components/views/SalesmanView').then((m) => ({ default: m.SalesmanView })),
);
const ActivityLogView = lazyWithRetry(() =>
  import('./components/views/ActivityLogView').then((m) => ({ default: m.ActivityLogView })),
);
const SupplierLedgerView = lazyWithRetry(() =>
  import('./components/views/SupplierLedgerView').then((m) => ({ default: m.SupplierLedgerView })),
);
const CashBookView = lazyWithRetry(() =>
  import('./components/views/CashBookView').then((m) => ({ default: m.CashBookView })),
);

const ViewFallback: React.FC = () => (
  <div
    role="status"
    aria-live="polite"
    className="flex items-center justify-center min-h-[240px] p-6 text-sm font-semibold text-slate-500"
  >
    Loading…
  </div>
);

export function App() {
  const { tab, currentUser, currentRole, highContrast } = useLedger();
  const [menuOpen, setMenuOpen] = useState(false);

  if (!currentUser) {
    return (
      <>
        <ErrorBoundary fallbackTitle="Sign-in screen error">
          <Suspense fallback={<ViewFallback />}>
            <AuthScreen />
          </Suspense>
        </ErrorBoundary>
        <OfflineIndicator />
        <UpdatePrompt />
        <ToastHost />
        <DialogHost />
      </>
    );
  }

  if (currentRole === 'salesman') {
    return (
      <div id="app-root" className={highContrast ? 'high-contrast' : undefined}>
        <ErrorBoundary fallbackTitle="Salesman screen error">
          <Suspense fallback={<ViewFallback />}>
            <SalesmanView />
          </Suspense>
        </ErrorBoundary>
        <OfflineIndicator />
        <UpdatePrompt />
        <ToastHost />
        <DialogHost />
      </div>
    );
  }

  const renderTab = () => {
    switch (tab) {
      case 'dashboard':
        return <DashboardView />;
      case 'billing':
        return <BillingView />;
      case 'customers':
        return <CustomersView />;
      case 'products':
        return <ProductsView />;
      case 'inventory':
        return <InventoryView initialSubTab="realtime" />;
      case 'grn':
        return <InventoryView initialSubTab="consignments" />;
      case 'audit':
        return <InventoryView initialSubTab="audit" />;
      case 'warehouses':
        return <WarehousesView />;
      case 'promotions':
        return <PromotionsView />;
      case 'supplierSchemes':
        return <SupplierSchemesView />;
      case 'payments':
        return <PaymentsView />;
      case 'expenses':
        return <ExpensesView />;
      case 'crates':
        return <CratesDepositsView />;
      case 'trips':
        return <TripsView />;
      case 'reports':
        return <ReportsView />;
      case 'salesmen':
        return <SettingsView initialSection="staff" />;
      case 'salesman':
        return <SalesmanView />;
      case 'activityLog':
        return <ActivityLogView />;
      case 'supplierLedger':
        return <SupplierLedgerView />;
      case 'cashBook':
        return <CashBookView />;
      case 'settings':
        return <SettingsView />;
      default:
        return <DashboardView />;
    }
  };

  return (
    <div id="app-root" className={`app-shell md:flex-row${highContrast ? ' high-contrast' : ''}`}>
      <DesktopSidebar />
      <TabletRail onOpenMenu={() => setMenuOpen(true)} />

      <div className="app-main">
        <AppHeader onMenuClick={() => setMenuOpen(true)} />
        <TopBar />

        <main className="app-content hh-main">
          <div className="flex-1 hh-page">
            <ErrorBoundary resetKey={tab} fallbackTitle="Unable to display this section">
              <Suspense fallback={<ViewFallback />}>{renderTab()}</Suspense>
            </ErrorBoundary>
          </div>
        </main>
      </div>

      <MobileNav onOpenMenu={() => setMenuOpen(true)} />
      <Nav open={menuOpen} onClose={() => setMenuOpen(false)} />
      <OfflineIndicator />
      <UpdatePrompt />
      <ToastHost />
      <DialogHost />
    </div>
  );
}

export default App;
