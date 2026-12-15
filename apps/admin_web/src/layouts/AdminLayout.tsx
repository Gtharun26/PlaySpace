import { LogOut, ShieldCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { useAdminAuth } from '../hooks/useAdminAuth';
import { cn } from '../lib/utils';
import {
  getVisibleNavItems,
  hasAnyAdminRole,
  type AdminNavItem,
} from '../types/admin';

export function AdminLayout({
  activeSection,
  onSelectSection,
  children,
}: {
  activeSection: string;
  onSelectSection: (sectionId: string) => void;
  children: ReactNode;
}) {
  const { profile, assuranceLevel, logoutLocalSession } = useAdminAuth();
  const roles = profile?.roles ?? [];
  const navItems: AdminNavItem[] = getVisibleNavItems(roles);
  const isAdmin = hasAnyAdminRole(roles);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col md:flex-row">
      <aside className="w-full md:w-72 border-b md:border-b-0 md:border-r border-slate-800 bg-slate-900/60 p-5 flex flex-col gap-6">
        <div>
          <div className="flex items-center gap-2 text-indigo-400 font-semibold text-lg">
            <ShieldCheck className="h-5 w-5" />
            <span>PLAYSPACE Admin</span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            UI controls are UX-only; backend RolesGuard + MFA enforce access.
          </p>
        </div>

        <nav aria-label="Admin Navigation" className="flex flex-col gap-1">
          {navItems.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectSection(item.id)}
              className={cn(
                'w-full text-left px-3 py-2 rounded-md text-sm transition-colors',
                activeSection === item.id
                  ? 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/40'
                  : 'text-slate-300 hover:bg-slate-800/80',
              )}
            >
              <div className="font-medium">{item.label}</div>
              <div className="text-[11px] text-slate-400">
                {item.phaseStatus}
              </div>
            </button>
          ))}
        </nav>

        <div className="mt-auto border-t border-slate-800 pt-4 flex flex-col gap-3">
          <div>
            <div className="text-sm font-medium text-slate-200">
              {profile?.displayName ?? 'Unknown'} (@{profile?.username ?? '—'})
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              {roles.map((role) => (
                <Badge key={role}>{role}</Badge>
              ))}
              <Badge
                className={
                  assuranceLevel === 'aal2'
                    ? 'border-emerald-600/50 bg-emerald-950/60 text-emerald-300'
                    : 'border-amber-600/50 bg-amber-950/60 text-amber-300'
                }
              >
                MFA: {assuranceLevel}
              </Badge>
            </div>
          </div>

          {!isAdmin && (
            <p className="text-xs text-rose-400">
              No administrative role assigned. Portal actions denied by backend.
            </p>
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void logoutLocalSession()}
          >
            <LogOut className="mr-2 h-3.5 w-3.5" />
            Sign out (this session)
          </Button>
        </div>
      </aside>

      <main className="flex-1 p-6 md:p-8">{children}</main>
    </div>
  );
}
