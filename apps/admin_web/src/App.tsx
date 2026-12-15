import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';
import {
  AdminAuthProvider,
  useAdminAuth,
  type InitialAuthOverride,
} from './hooks/useAdminAuth';
import { AdminLayout } from './layouts/AdminLayout';
import { DashboardPage } from './pages/DashboardPage';
import { LoginPage } from './pages/LoginPage';

function AdminAppContent() {
  const { status } = useAdminAuth();
  const [activeSection, setActiveSection] = useState('overview');

  if (status !== 'authenticated') {
    return <LoginPage />;
  }

  return (
    <AdminLayout
      activeSection={activeSection}
      onSelectSection={setActiveSection}
    >
      <DashboardPage activeSection={activeSection} />
    </AdminLayout>
  );
}

export function App({
  initialAuthOverride,
}: {
  initialAuthOverride?: InitialAuthOverride;
} = {}) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            refetchOnWindowFocus: false,
          },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <AdminAuthProvider initialOverride={initialAuthOverride}>
        <AdminAppContent />
      </AdminAuthProvider>
    </QueryClientProvider>
  );
}

export default App;
