import { Navigate, Outlet } from 'react-router-dom';
import { useSession } from './context.tsx';
import type { Role } from '../auth/session.ts';
import { PublicShell } from '../components/layout/PublicShell.tsx';
import { Forbidden } from '../pages/public/Status.tsx';

/** Захищена область ролі. Права перевіряє сервер для кожного запиту (REQ-NF-015); тут — лише зручність. */
export function RequireRole({ role }: { role: Role }) {
  const session = useSession();
  if (!session) return <Navigate to={role === 'client' ? '/login' : '/staff/login'} replace />;
  if (session.role !== role)
    return (
      <PublicShell>
        <Forbidden />
      </PublicShell>
    );
  return <Outlet />;
}
