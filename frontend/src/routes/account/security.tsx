import { createFileRoute, Navigate, redirect } from '@tanstack/react-router';
import { useEffect, useState } from 'react';

import { getAuthRouteUser, useAuth, useAuthActions } from '@/app/auth/auth-provider';
import { approvedReturnTo } from '@/app/auth/return-to';
import { AccountSecurityPage } from '@/domains/auth/account-security-page';
import { AuthErrorPage, AuthLoadingPage } from '@/domains/auth/auth-page-frame';

const forcedPasswordChangeState = { active: false };

export const Route = createFileRoute('/account/security')({
  beforeLoad: ({ context, location }) => {
    const user = getAuthRouteUser(context.queryClient);
    if (!user) {
      const returnTo = forcedPasswordChangeState.active ? undefined : approvedReturnTo(location.href);
      forcedPasswordChangeState.active = false;
      throw redirect({
        replace: true,
        to: '/login',
        search: { redirect: returnTo },
      });
    }
  },
  component: AccountSecurityRoute,
});

function AccountSecurityRoute() {
  const auth = useAuth();
  const navigate = Route.useNavigate();
  const { changePassword } = useAuthActions();
  const [passwordChanged, setPasswordChanged] = useState(false);

  useEffect(() => {
    if (!auth.user) {
      forcedPasswordChangeState.active = false;
      return;
    }
    if (auth.user.must_change_password) {
      forcedPasswordChangeState.active = true;
      return;
    }
    // 等服务端刷新后的会话进入 Router 上下文，再离开强制改密页；跨标签页切回无需改密的新主体也离开该页。
    if (passwordChanged || forcedPasswordChangeState.active) {
      forcedPasswordChangeState.active = false;
      void navigate({ replace: true, to: '/' });
    }
  }, [auth.user, navigate, passwordChanged]);

  if (auth.isLoading) return <AuthLoadingPage />;
  if (auth.error) return <AuthErrorPage onRetry={() => void auth.refresh()} />;
  if (!auth.user) {
    const returnTo = forcedPasswordChangeState.active ? undefined : '/account/security';
    return <Navigate replace search={{ redirect: returnTo }} to="/login" />;
  }

  return (
    <AccountSecurityPage
      mustChangePassword={auth.user.must_change_password}
      onSubmit={async (payload) => {
        await changePassword(payload);
        setPasswordChanged(true);
      }}
    />
  );
}
