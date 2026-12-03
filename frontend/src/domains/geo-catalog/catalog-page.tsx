import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { capturePrincipalContinuation, type PrincipalContinuation } from '@/app/auth/principal-epoch';
import { PageHeader } from '@/design-system/layout/page-header';
import { pageEyebrows } from '@/shared/ui-copy';
import { Button } from '@/design-system/primitives/button';
import type { components } from '@/shared/api/generated/schema';
import { cn } from '@/shared/lib/utils';
import { catalogDetailQueryOptions, catalogKeys } from './catalog.api';
import { catalogEditorIdentity, catalogSearchSchema, type CatalogSearch, type Subject } from './catalog.model';
import { CatalogNotice, catalogErrorMessage } from './catalog-controls';
import { CatalogDetail } from './catalog-detail';
import { CatalogList } from './catalog-list';
import { CatalogSubjectForm } from './catalog-subject-form';

function CatalogPage({ search, csrfToken, isAdmin, onSearchChange, onConsumersChanged }: {
  search: CatalogSearch; csrfToken: string | null; isAdmin: boolean;
  onSearchChange: (search: CatalogSearch, replace?: boolean, ignoreBlocker?: boolean) => void;
  onConsumersChanged: () => Promise<void>;
}) {
  const client = useQueryClient();
  const detail = useQuery(catalogDetailQueryOptions(search.subject_id ?? '', Boolean(search.subject_id)));
  const [refreshError, setRefreshError] = useState<unknown>();
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const identity = catalogEditorIdentity(search);
  const latestSearch = useRef(search);
  useEffect(() => { latestSearch.current = search; }, [search]);
  async function refreshConsumers() {
    let continuation: PrincipalContinuation | undefined;
    setRefreshError(undefined);
    try {
      continuation = capturePrincipalContinuation(client);
      // 首个无缓存 GET 不会被 invalidate 自动替换，必须先取消提交前的读取。
      await client.cancelQueries({ queryKey: catalogKeys.lists() });
      if (!continuation.isCurrent() || !mounted.current) return;
      await client.invalidateQueries({ queryKey: catalogKeys.root(), refetchType: 'none' });
      if (!continuation.isCurrent() || !mounted.current) return;
      await Promise.all([client.invalidateQueries({ queryKey: catalogKeys.lists() }, { throwOnError: true }), onConsumersChanged()]);
    } catch (error) { if ((!continuation || continuation.isCurrent()) && mounted.current) setRefreshError(error); }
  }
  function saved(subject: Subject) {
    void refreshConsumers();
    const current = latestSearch.current;
    if (current.new) onSearchChange(catalogSearchSchema.parse({ ...current, new: undefined, subject_id: subject.id }), true, true);
  }
  function deleted() {
    const id = search.subject_id;
    if (!id) return;
    // URL 与详情 observer 尚未切换时保留 query，只撤销详情新鲜度并移除已删除行。
    client.setQueriesData<components['schemas']['GeoSubjectListPage']>({ queryKey: catalogKeys.lists() }, (current) => current ? { ...current, items: current.items.filter((item) => item.id !== id) } : current);
    void client.invalidateQueries({ queryKey: catalogKeys.detail(id), refetchType: 'none' });
    onSearchChange(catalogSearchSchema.parse({ ...latestSearch.current, subject_id: undefined }), true, true);
    void refreshConsumers();
  }
  async function reload() {
    if (!search.subject_id) throw new Error('没有可读取的监测对象');
    const continuation = capturePrincipalContinuation(client);
    const requestedIdentity = identity;
    await client.cancelQueries({ queryKey: catalogKeys.detail(search.subject_id) });
    continuation.assertCurrent();
    const subject = await client.fetchQuery({ ...catalogDetailQueryOptions(search.subject_id), staleTime: 0 });
    continuation.assertCurrent();
    if (!mounted.current || catalogEditorIdentity(latestSearch.current) !== requestedIdentity) throw new Error('当前对象已切换，已丢弃旧对象读取结果');
    return subject;
  }
  const hasSidePanel = Boolean(search.new || search.subject_id);
  return <section aria-labelledby="catalog-title" className="min-w-0 space-y-5">
    <PageHeader
      actions={isAdmin ? <Button onClick={() => onSearchChange(catalogSearchSchema.parse({ ...search, subject_id: undefined, new: 1 }))} type="button">新建监测对象</Button> : undefined}
      description="维护自有品牌、产品、竞品和参考型号，以及后续监测使用的身份字典。"
      eyebrow={pageEyebrows.geoCatalog}
      title="监测对象"
      titleId="catalog-title"
    />
    {!isAdmin && <CatalogNotice>ENGINEER 只读：可以搜索和查看监测对象，配置由管理员维护。</CatalogNotice>}
    {Boolean(refreshError) && <CatalogNotice error>操作已完成，但关联列表刷新失败：{catalogErrorMessage(refreshError)}<Button onClick={() => void refreshConsumers()} type="button" variant="outline">重新读取关联列表</Button></CatalogNotice>}
    <div className={cn('grid min-w-0 items-start gap-5', hasSidePanel && 'xl:grid-cols-[minmax(0,1fr)_32rem]')}>
      <div className="min-w-0">
        <CatalogList onChange={onSearchChange} search={search} />
      </div>
      {hasSidePanel && (
        <aside className="min-w-0 space-y-4 xl:sticky xl:top-20 xl:max-h-[calc(100vh-6rem)] xl:overflow-y-auto">
          {search.new && (isAdmin ? <section aria-label="创建监测身份" className="space-y-4 rounded-xl border border-border-default bg-surface-panel p-5 shadow-[var(--shadow-raised)]"><h2 className="type-section-title">新建监测对象</h2><CatalogSubjectForm csrfToken={csrfToken} key={identity} onCancel={() => onSearchChange(catalogSearchSchema.parse({ ...search, new: undefined }))} onDirtyChange={() => undefined} onSaved={saved} /></section> : <CatalogNotice>当前账号没有创建监测对象的权限。</CatalogNotice>)}
          {search.subject_id && <>
            {detail.data ? <>
              {detail.error && <CatalogNotice error>后台详情刷新失败，当前编辑输入已保留：{catalogErrorMessage(detail.error)}<Button onClick={() => void detail.refetch()} type="button" variant="outline">重试详情刷新</Button></CatalogNotice>}
              {detail.isFetching && <p className="text-xs text-text-secondary" role="status">正在刷新对象详情…</p>}
              <CatalogDetail csrfToken={csrfToken} key={identity}
                onDeleted={deleted}
                onParentFilter={() => onSearchChange(catalogSearchSchema.parse({ ...search, q: undefined, subject_type: undefined, product_id: undefined, is_active: undefined, parent_subject_id: search.subject_id, page: 1 }))}
                onReload={reload} onSaved={saved} subject={detail.data} />
            </> : detail.isPending ? <CatalogNotice>正在读取对象详情…</CatalogNotice> : <CatalogNotice error>{catalogErrorMessage(detail.error)}<div className="flex flex-wrap gap-2"><Button onClick={() => void detail.refetch()} type="button" variant="outline">重试详情</Button><Button onClick={() => onSearchChange(catalogSearchSchema.parse({ ...search, subject_id: undefined }))} type="button" variant="outline">关闭详情</Button></div></CatalogNotice>}
          </>}
        </aside>
      )}
    </div>
  </section>;
}
export { CatalogPage };
