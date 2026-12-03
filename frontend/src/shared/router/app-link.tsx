import { Link, useRouter } from '@tanstack/react-router';
import type { AnchorHTMLAttributes } from 'react';

type AppLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  href: string;
};

/**
 * 内部路由链接：在 TanStack Router 上下文中使用客户端 `<Link>`，
 * 避免整页刷新导致 Query 缓存和页面状态丢失；仅在未包裹 RouterProvider 的
 * 孤立单元测试或外部/锚点链接场景下回退为原生 `<a>`。
 */
function AppLink({ href, children, ...rest }: AppLinkProps) {
  const router = useRouter({ warn: false });
  if (!router || !href.startsWith('/') || href.startsWith('//')) {
    return (
      <a href={href} {...rest}>
        {children}
      </a>
    );
  }

  const parsed = new URL(href, 'http://partsignal.local');
  const search = parsed.search ? router.options.parseSearch(parsed.search) : undefined;
  const hash = parsed.hash ? parsed.hash.slice(1) : undefined;

  return (
    <Link hash={hash} search={search as never} to={parsed.pathname as never} {...rest}>
      {children}
    </Link>
  );
}

export { AppLink };
export type { AppLinkProps };
