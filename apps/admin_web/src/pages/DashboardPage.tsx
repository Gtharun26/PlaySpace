import { useQuery } from '@tanstack/react-query';
import { adminApi } from '../api/client';
import { Badge } from '../components/ui/badge';
import { Card } from '../components/ui/card';
import { useAdminAuth } from '../hooks/useAdminAuth';
import { ADMIN_NAV_ITEMS, hasAnyAdminRole } from '../types/admin';

export function DashboardPage({ activeSection }: { activeSection: string }) {
  const { profile, assuranceLevel } = useAdminAuth();
  const roles = profile?.roles ?? [];
  const isAdmin = hasAnyAdminRole(roles);

  const healthQuery = useQuery({
    queryKey: ['backend-health'],
    queryFn: () => adminApi.getHealth(),
    retry: false,
  });

  const activeNav = ADMIN_NAV_ITEMS.find((item) => item.id === activeSection);

  if (!isAdmin) {
    return (
      <Card className="border-rose-800/70 bg-rose-950/30">
        <h2 className="text-lg font-semibold text-rose-200">
          403 — Administrative Role Required
        </h2>
        <p className="mt-2 text-sm text-rose-300">
          Your account currently holds only standard player access. Sensitive
          endpoints on <code>/api/v1/admin/*</code> are rejected by NestJS{' '}
          <code>RolesGuard</code>.
        </p>
      </Card>
    );
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white">
          {activeNav?.label ?? 'Control Overview'}
        </h1>
        <p className="text-sm text-slate-400">
          {activeNav?.description ??
            'Phase 1 Admin Control Center authenticated shell.'}
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <div className="text-xs text-slate-400">Backend Liveness</div>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-lg font-medium text-white">
              {healthQuery.isLoading
                ? 'Checking...'
                : healthQuery.isError
                  ? 'Unreachable'
                  : (healthQuery.data?.status ?? 'ok')}
            </span>
            <Badge>
              {healthQuery.data?.environment ?? 'dev'}
            </Badge>
          </div>
        </Card>

        <Card>
          <div className="text-xs text-slate-400">Session Assurance Level</div>
          <div className="mt-2 text-lg font-medium text-white">
            {assuranceLevel === 'aal2' ? 'aal2 (MFA Verified)' : 'aal1 (Upgrade to aal2 required for /api/v1/admin/*)'}
          </div>
        </Card>

        <Card>
          <div className="text-xs text-slate-400">Assigned Roles</div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {roles.map((r) => (
              <Badge key={r}>{r}</Badge>
            ))}
          </div>
        </Card>
      </div>

      {activeSection !== 'overview' && (
        <Card>
          <h2 className="text-base font-medium text-white">
            {activeNav?.label} — Scheduled for Phase 5
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            This navigation boundary reflects Phase 1 RBAC shell wiring. Domain
            workflows and <code>/api/v1/admin/*</code> feature controllers will
            be implemented in Phase 5 after prior phase gates pass.
          </p>
        </Card>
      )}
    </div>
  );
}
