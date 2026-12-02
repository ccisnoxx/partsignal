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

function StageBrandMark() {
  return (
    <span
      aria-hidden="true"
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center gap-[3px] rounded-[8px] bg-white/[0.08] ring-1 ring-white/15"
    >
      <span className="h-[9px] w-[2.5px] rounded-[1.5px] bg-white/85" />
      <span className="h-[16px] w-[2.5px] rounded-[1.5px] bg-[#60a5fa]" />
      <span className="h-[12px] w-[2.5px] rounded-[1.5px] bg-white/85" />
    </span>
  );
}

function AuthPageFrame({ children, description, title }: AuthPageFrameProps) {
  return (
    <main className="grid min-h-screen bg-surface-canvas text-text-primary lg:grid-cols-[minmax(0,1.08fr)_minmax(28rem,38rem)] xl:grid-cols-[minmax(0,1.14fr)_minmax(32rem,42rem)]">
      <aside
        aria-label="PartSignal 品牌概览"
        className="ps-auth-stage relative hidden flex-col justify-between overflow-hidden px-14 py-14 text-[#f5f7fa] lg:flex lg:border-r lg:border-white/8 xl:px-24 xl:py-16"
      >
        <div aria-hidden="true" className="ps-auth-stage-grid pointer-events-none absolute inset-0" />

        <div className="relative z-10 flex items-center gap-3">
          <StageBrandMark />
          <span className="font-heading text-[17px] font-semibold tracking-[-0.025em] text-[#f5f7fa]">
            PartSignal
          </span>
        </div>

        <div className="relative z-10 my-auto max-w-[32rem] space-y-4 pt-4 pb-16">
          <h2 className="font-heading text-[1.625rem] leading-[1.26] font-semibold tracking-[-0.03em] text-balance text-[#f5f7fa] xl:text-[2rem]">
            让产品事实成为可见的答案
          </h2>
          <p className="text-[14px] leading-[1.7] text-[#9aa8bc]">
            统一维护产品资料、多平台文章台账与 AI 回答可见性监测。
          </p>
        </div>

        <p className="relative z-10 text-[13px] text-[#7c8ba1]">
          可信资料 · 发布台账 · 可见性留档
        </p>
      </aside>

      <div className="relative flex min-h-screen flex-col lg:min-h-0">
        <header className="flex h-20 shrink-0 items-center justify-between px-8 sm:px-10 lg:justify-end lg:px-12">
          <div className="flex items-center gap-2.5 lg:hidden">
            <BrandMark className="h-7 w-7 rounded-[7px]" />
            <span className="font-heading text-[16px] font-semibold tracking-[-0.025em] text-text-primary">
              PartSignal
            </span>
          </div>
          <ThemeModeMenu />
        </header>

        <div className="flex flex-1 items-center justify-center px-8 pt-2 pb-28 sm:px-12 lg:px-16 lg:pb-40 xl:px-20">
          <section className="w-full max-w-[21.5rem]">
            <header className="mb-9 space-y-2">
              <h1 className="font-heading text-[1.625rem] leading-[1.2] font-semibold tracking-[-0.025em] text-text-primary">
                {title}
              </h1>
              <p className="text-[13.5px] leading-relaxed text-text-muted">{description}</p>
            </header>
            {children}
          </section>
        </div>
      </div>
    </main>
  );
}

function AuthLoadingPage() {
  return (
    <AuthPageFrame description="正在确认当前浏览器会话。" title="正在验证登录状态">
      <div aria-label="正在验证登录状态" className="flex flex-col gap-3">
        <Skeleton className="h-11 w-full md:h-10" />
        <Skeleton className="h-11 w-3/4 md:h-10" />
      </div>
    </AuthPageFrame>
  );
}

function AuthErrorPage({ onRetry }: { onRetry: () => void }) {
  return (
    <AuthPageFrame description="认证服务暂时不可用，请稍后重试。" title="无法验证登录状态">
      <div className="flex flex-col gap-3" role="alert">
        <p className="text-sm text-text-danger">当前无法确认账户状态，业务页面不会继续加载。</p>
        <Button className="h-11 md:h-10" onClick={onRetry} type="button" variant="outline">重试</Button>
      </div>
    </AuthPageFrame>
  );
}

export { AuthErrorPage, AuthLoadingPage, AuthPageFrame };
