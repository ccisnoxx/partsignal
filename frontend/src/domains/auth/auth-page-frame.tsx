import type { ReactNode } from 'react';

import { ThemeModeMenu } from '@/app/theme/theme-provider';
import { Button } from '@/design-system/primitives/button';
import { Skeleton } from '@/design-system/primitives/skeleton';
import { BrandMark } from '@/design-system/workspace/panel';

type AuthPageFrameProps = {
  title: string;
  description: string;
  children: ReactNode;
};

function SignalHorizonSvg() {
  return (
    <svg
      aria-hidden="true"
      className="h-12 w-full max-w-md text-primary opacity-80"
      fill="none"
      viewBox="0 0 420 48"
    >
      <line stroke="var(--border-default)" strokeDasharray="3 4" x1="0" x2="420" y1="36" y2="36" />
      <path
        d="M0 36 C 52 36, 76 34, 118 26 C 154 19, 178 10, 214 14 C 248 18, 272 28, 312 18 C 348 9, 378 6, 420 8"
        stroke="var(--chart-1)"
        strokeLinecap="round"
        strokeWidth="2"
      />
      <path
        d="M0 40 C 60 40, 96 38, 146 32 C 194 26, 234 29, 286 22 C 334 15, 372 17, 420 14"
        stroke="var(--chart-2)"
        strokeDasharray="4 4"
        strokeLinecap="round"
        strokeWidth="1.6"
      />
      <circle cx="214" cy="14" fill="var(--surface-panel)" r="4" stroke="var(--chart-1)" strokeWidth="2" />
      <circle cx="312" cy="18" fill="var(--surface-panel)" r="3.5" stroke="var(--chart-1)" strokeWidth="2" />
      <circle cx="286" cy="22" fill="var(--surface-panel)" r="3" stroke="var(--chart-2)" strokeWidth="1.8" />
    </svg>
  );
}

function AuthPageFrame({ children, description, title }: AuthPageFrameProps) {
  return (
    <main className="ps-drafting-grid relative flex min-h-screen flex-col overflow-hidden bg-surface-app text-text-primary">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_70%_60%_at_50%_-10%,color-mix(in_srgb,var(--interaction-primary)_11%,transparent),transparent)]"
      />

      <header className="relative z-10 flex h-16 shrink-0 items-center justify-between px-5 sm:px-8 lg:px-12">
        <div className="flex items-center gap-2.5">
          <BrandMark className="h-7 w-7 rounded-[7px]" />
          <span className="font-heading text-[16px] font-semibold tracking-[-0.025em] text-text-primary">
            PartSignal
          </span>
        </div>
        <ThemeModeMenu />
      </header>

      <div className="relative z-10 flex flex-1 flex-col items-center justify-center px-5 pt-4 pb-12 sm:px-8">
        <div className="mb-8 flex w-full max-w-[30rem] flex-col items-center text-center">
          <h2 className="font-heading text-2xl leading-[1.2] font-semibold tracking-[-0.03em] text-text-primary sm:text-[2rem]">
            让产品事实成为可见的答案
          </h2>
          <p className="mt-2.5 max-w-[44ch] text-[13.5px] leading-relaxed text-text-muted">
            统一管理可信产品资料、多平台文章台账、AI 推荐监测与周报证据留档。
          </p>
          <div className="mt-5 w-full flex justify-center">
            <SignalHorizonSvg />
          </div>
        </div>

        <section className="w-full max-w-[25rem] rounded-[var(--radius-overlay)] border border-border-subtle bg-surface-panel p-6 shadow-[var(--shadow-raised)] sm:p-7">
          <header className="mb-6 flex flex-col gap-1">
            <h1 className="type-page-title text-text-primary">{title}</h1>
            <p className="text-[13px] leading-relaxed text-text-muted">{description}</p>
          </header>
          {children}
        </section>
      </div>
    </main>
  );
}

function AuthLoadingPage() {
  return (
    <AuthPageFrame description="正在确认当前浏览器会话。" title="正在验证登录状态">
      <div aria-label="正在验证登录状态" className="flex flex-col gap-3">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-3/4" />
      </div>
    </AuthPageFrame>
  );
}

function AuthErrorPage({ onRetry }: { onRetry: () => void }) {
  return (
    <AuthPageFrame description="认证服务暂时不可用，请稍后重试。" title="无法验证登录状态">
      <div className="flex flex-col gap-3" role="alert">
        <p className="text-sm text-text-danger">当前无法确认账户状态，业务页面不会继续加载。</p>
        <Button onClick={onRetry} type="button" variant="outline">重试</Button>
      </div>
    </AuthPageFrame>
  );
}

export { AuthErrorPage, AuthLoadingPage, AuthPageFrame };
