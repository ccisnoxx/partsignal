import { SubNavTabs } from '@/design-system/layout/sub-nav-tabs';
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
            <a href="/publishing/work" {...props}>
              {navigationCopy.subNav.publishing.work}
            </a>
          ),
        },
        {
          key: 'articles',
          active: active === 'articles',
          render: (props) => (
            <a href="/publishing/articles" {...props}>
              {navigationCopy.subNav.publishing.articles}
            </a>
          ),
        },
        {
          key: 'issues',
          active: active === 'issues',
          render: (props) => (
            <a href="/publishing/issues" {...props}>
              {navigationCopy.subNav.publishing.issues}
            </a>
          ),
        },
      ]}
    />
  );
}

export { PublishingSubNav };
export type { PublishingTab };
