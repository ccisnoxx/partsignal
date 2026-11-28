import type { ReactNode } from 'react';

import { Button } from '@/design-system/primitives/button';
import { Skeleton } from '@/design-system/primitives/skeleton';
import { BrandMark } from '@/design-system/workspace/panel';

type AuthPageFrameProps = {
  title: string;
  description: string;
  children: ReactNode;
};

const BRAND_BARS = [
  { height: 28, color: '#6b98e3' },
  { height: 42, color: '#77b4ae' },
  { height: 54, color: '#6b98e3' },
  { height: 68, color: '#77b4ae' },
  { height: 84, color: '#6b98e3' },
  { height: 102, color: '#77b4ae' },
  { height: 122, color: '#6b98e3' },
] as const;

function AuthPageFrame({ children, description, title }: AuthPageFrameProps) {
  return (
    <main className="grid min-h-screen bg-surface-panel text-text-primary lg:grid-cols-2">
      <aside
        aria-label="PartSignal 品牌概览"
        className="flex flex-col justify-between bg-[#153656] px-6 py-7 text-white sm:px-10 lg:px-14 lg:py-12"
      >
        <div className="flex items-center gap-3">
          <BrandMark inverted />
          <div>
            <p className="text-[15px] font-semibold tracking-tight text-white">PartSignal</p>
            <p className="text-[11px] tracking-[0.04em] text-[#9fb8d4]">GEO 内容运营台</p>
          </div>
        </div>

        <div className="my-8 max-w-md space-y-6 lg:my-0">
          <div className="space-y-3">
            <p className="text-[11px] font-semibold tracking-[0.12em] text-[#8db2db] uppercase">
              PRODUCT VISIBILITY WORKSPACE
            </p>
            <h2 className="text-2xl leading-tight font-semibold tracking-tight text-white sm:text-[34px] lg:text-[38px] lg:leading-[1.18]">
              让产品信息
              <br />
              成为可见的答案
            </h2>
            <p className="text-[13.5px] leading-relaxed text-[#b9cde2]">
              以可信产品资料为核心，统一管理多平台文章台账、AI 推荐监测、证据留档与周报快照。
            </p>
          </div>

          <div
            aria-hidden="true"
            className="hidden items-end gap-2.5 pt-2 lg:flex"
          >
            {BRAND_BARS.map((bar, index) => (
              <span
                key={index}
                className="w-4 rounded-t-[4px] opacity-90"
                style={{ height: `${bar.height}px`, backgroundColor: bar.color }}
              />
            ))}
          </div>
        </div>

        <p className="text-[11px] tracking-[0.08em] text-[#8ea9c6] uppercase">
          PUBLIC DATA · HUMAN REVIEW · AUDITABLE HISTORY
        </p>
      </aside>

      <div className="flex items-center justify-center bg-surface-panel px-5 py-10 sm:px-8 lg:px-12">
        <section className="flex w-full max-w-[23.5rem] flex-col gap-6">
          <header className="flex flex-col gap-1.5">
            <p className="type-eyebrow">PartSignal</p>
            <h1 className="type-page-title text-text-primary">{title}</h1>
            <p className="text-[13px] leading-relaxed text-text-secondary">{description}</p>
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
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-3/4" />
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
