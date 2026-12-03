import { useQueryClient } from '@tanstack/react-query';
import { createFileRoute, redirect } from '@tanstack/react-router';

import { contentKeys } from '@/domains/content/content.api';
import { aiChannelKeys, aiChannelListQueryOptions } from '@/domains/configuration/ai-channel.api';
import { AIChannelListPage } from '@/domains/configuration/ai-channel-list-page';
import {
  aiChannelSearchSchema,
  isCanonicalAIChannelSearch,
} from '@/domains/configuration/ai-channel-list.model';
import { promptKeys } from '@/domains/configuration/prompt.api';
import { RouteError } from '@/design-system/workspace/route-error';

export const Route = createFileRoute('/_app/_admin/settings/ai')({
  staticData: { navId: 'ai-channels', breadcrumb: 'AI 服务渠道' },
  validateSearch: aiChannelSearchSchema,
  search: {
    middlewares: [({ search, next }) => next(aiChannelSearchSchema.parse(search))],
  },
  beforeLoad: ({ location, search }) => {
    if (!isCanonicalAIChannelSearch(location.search, search)) {
      throw redirect({ to: '/settings/ai', search, replace: true });
    }
  },
  loaderDeps: ({ search }) => search,
  loader: ({ context, deps }) => {
    const options = aiChannelListQueryOptions(deps);
    if (!context.queryClient.getQueryState(options.queryKey)) {
      void context.queryClient.prefetchQuery(options);
    }
  },
  errorComponent: ({ error, reset }) => (
    <RouteError error={error} onRetry={reset} title="AI 服务渠道发生意外错误" />
  ),
  component: AIChannelListRoute,
});

function AIChannelListRoute() {
  const queryClient = useQueryClient();
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { auth } = Route.useRouteContext();

  return (
    <AIChannelListPage
      csrfToken={auth.csrfToken}
      onChannelChanged={async (kind, channelId, continuation) => {
        if (!continuation.isCurrent()) return;
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: aiChannelKeys.lists() }),
          queryClient.invalidateQueries({ queryKey: aiChannelKeys.detail(channelId) }),
          queryClient.invalidateQueries({ queryKey: aiChannelKeys.models(channelId) }),
          queryClient.invalidateQueries({ queryKey: aiChannelKeys.logsRoot(channelId) }),
          queryClient.invalidateQueries({ queryKey: promptKeys.previewOptionsRoot() }),
          queryClient.invalidateQueries({
            predicate: (query) => contentKeys.isGenerationOptions(query.queryKey),
          }),
        ]);
        if (!continuation.isCurrent()) return;
        if (kind === 'delete') {
          queryClient.removeQueries({ queryKey: aiChannelKeys.detail(channelId) });
          queryClient.removeQueries({ queryKey: aiChannelKeys.models(channelId) });
          queryClient.removeQueries({ queryKey: aiChannelKeys.usageRoot(channelId) });
          queryClient.removeQueries({ queryKey: aiChannelKeys.logsRoot(channelId) });
        }
      }}
      onCreated={async (channel, continuation) => {
        if (!continuation.isCurrent()) return;
        queryClient.setQueryData(aiChannelKeys.detail(channel.id), channel);
        await queryClient.invalidateQueries({ queryKey: aiChannelKeys.lists() });
        if (!continuation.isCurrent()) return;
        await navigate({
          to: '/settings/ai/$channelId',
          params: { channelId: channel.id },
          search: { tab: 'basic' },
        });
      }}
      onSearchChange={(nextSearch) => void navigate({ search: nextSearch })}
      search={search}
    />
  );
}
