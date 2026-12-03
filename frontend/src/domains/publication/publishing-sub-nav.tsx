import { SubNavTabs } from '@/design-system/layout/sub-nav-tabs';
import { AppLink } from '@/shared/router/app-link';
import { navigationCopy } from '@/shared/ui-copy';

type PublishingTab = 'work' | 'articles' | 'issues';

function PublishingSubNav({ active }: { active: PublishingTab }) {
  return (
    <SubNavTabs
      ariaLabel={navigationCopy.subNav.publishing.ariaLabel}
      items={[
        {
          key: 'work',
          active: active === 'work',
          render: (props) => (
            <AppLink href="/publishing/work" {...props}>
              {navigationCopy.subNav.publishing.work}
            </AppLink>
          ),
        },
        {
          key: 'articles',
          active: active === 'articles',
          render: (props) => (
            <AppLink href="/publishing/articles" {...props}>
              {navigationCopy.subNav.publishing.articles}
            </AppLink>
          ),
        },
        {
          key: 'issues',
          active: active === 'issues',
          render: (props) => (
            <AppLink href="/publishing/issues" {...props}>
              {navigationCopy.subNav.publishing.issues}
            </AppLink>
          ),
        },
      ]}
    />
  );
}

export { PublishingSubNav };
export type { PublishingTab };
