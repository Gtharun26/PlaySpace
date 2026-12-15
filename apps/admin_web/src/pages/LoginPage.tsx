import { useState, type FormEvent } from 'react';
import { ShieldAlert } from 'lucide-react';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { getAdminPublicConfig } from '../config/env';
import { useAdminAuth } from '../hooks/useAdminAuth';

export function LoginPage() {
  const { signInWithPassword, status, errorMessage } = useAdminAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const config = getAdminPublicConfig();

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void signInWithPassword(email.trim(), password);
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-950 px-4">
      <Card className="w-full max-w-md space-y-5">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold text-white">
            PLAYSPACE Admin Control Center
          </h1>
          <p className="text-sm text-slate-400">
            Sign in with your Supabase administrator account. Public users cannot
            self-assign admin privileges.
          </p>
        </div>

        {!config.isConfigured && (
          <div className="rounded-lg border border-amber-700/60 bg-amber-950/40 p-3 text-xs text-amber-200 flex gap-2">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              Supabase environment values are still placeholder values. Copy{' '}
              <code>.env.example</code> to <code>.env</code> with public project
              URL and anon key.
            </span>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="rounded-lg border border-rose-700/60 bg-rose-950/40 p-3 text-xs text-rose-200"
          >
            {errorMessage}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="admin-email"
              className="block text-xs font-medium text-slate-300"
            >
              Email
            </label>
            <input
              id="admin-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="admin-password"
              className="block text-xs font-medium text-slate-300"
            >
              Password
            </label>
            <input
              id="admin-password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-md border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <Button
            type="submit"
            className="w-full"
            disabled={status === 'loading'}
          >
            {status === 'loading' ? 'Signing in...' : 'Sign in to Admin Portal'}
          </Button>
        </form>
      </Card>
    </div>
  );
}
