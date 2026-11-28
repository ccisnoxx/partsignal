import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { FormProvider, useForm, useWatch, type FieldPath } from 'react-hook-form';

import {
  capturePrincipalContinuation,
  type PrincipalContinuation,
} from '@/app/auth/principal-epoch';
import { DirtyGuard } from '@/design-system/forms/dirty-guard';
import { FormField } from '@/design-system/forms/form-field';
import { ErrorSummary, type ErrorSummaryItem } from '@/design-system/forms/form-layout';
import { InlineBanner } from '@/design-system/feedback/inline-banner';
import { Button, buttonVariants } from '@/design-system/primitives/button';
import { Input } from '@/design-system/primitives/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/design-system/primitives/select';
import { Textarea } from '@/design-system/primitives/textarea';
import { StickyActionBar, type StickyAction } from '@/design-system/workspace/sticky-action-bar';
import { WorkspaceShell } from '@/design-system/workspace/workspace-shell';
import { productsKeys, productsListQueryOptions } from '@/domains/product/product.api';
import type { components } from '@/shared/api/generated/schema';
import {
  createGeoObservation,
  geoKeys,
  geoPublicationCandidatesQueryOptions,
  queryTopicsQueryOptions,
} from './geo.api';
import { GeoEvidenceUploadView, useGeoEvidenceUpload, type GeoEvidenceUploadController } from './geo-evidence-upload';
import {
  accuracyLabels,
  accuracyValues,
  emptyGeoObservationValues,
  mapGeoObservationCreateError,
  newGeoObservationFormSchema,
  syncArticleResults,
  toGeoObservationCreate,
  type NewGeoObservationField,
  type NewGeoObservationFormValues,
} from './new-geo-observation.model';

type FileRecord = components['schemas']['FileRecord'];
type GeoPublicationCandidateList = components['schemas']['GeoPublicationCandidateList'];
type ProductList = components['schemas']['ProductList'];
type ProductListItem = components['schemas']['ProductListItem'];
type QueryTopic = components['schemas']['QueryTopic'];
type QueryTopicList = components['schemas']['QueryTopicList'];

type NewGeoObservationPageProps = {
  csrfToken: string | null;
  onCancel: () => void;
  onCreated: (observationId: string) => void;
  queryTopicId?: string;
  geoPlatform?: string;
};

const fieldIds: Record<Exclude<NewGeoObservationField, 'article_results' | 'attachment_file_ids'>, string> = {
  product_id: 'new-geo-product',
  query_topic_id: 'new-geo-query-topic',
  search_platform: 'new-geo-platform',
  search_query: 'new-geo-search-query',
  tested_at: 'new-geo-tested-at',
  notes: 'new-geo-notes',
};

function NewGeoObservationPage({
  csrfToken,
  onCancel,
  onCreated,
  queryTopicId,
  geoPlatform,
}: NewGeoObservationPageProps) {
  const queryClient = useQueryClient();
  const [productSearch, setProductSearch] = useState('');
  const [productSearchInput, setProductSearchInput] = useState('');
  const [requestId, setRequestId] = useState<string>();
  const [candidateStale, setCandidateStale] = useState(false);
  const [uploadedFiles, setUploadedFiles] = useState<FileRecord[]>([]);
  const [created, setCreated] = useState<{
    continuation: PrincipalContinuation;
    id: string;
  }>();
  const acceptedId = useRef<string | undefined>(undefined);
  const [uploadBlocking, setUploadBlocking] = useState(false);
  const uploadBlockingRef = useRef(false);
  const uploadedFilesRef = useRef<FileRecord[]>([]);
  const updateUploadBlocking = useCallback((blocking: boolean) => {
    uploadBlockingRef.current = blocking;
    setUploadBlocking(blocking);
  }, []);
  const appliedQueryTopicId = useRef<string | undefined>(undefined);
  const appliedGeoPlatform = useRef<string | undefined>(undefined);
  const submitting = useRef(false);
  const formElement = useRef<HTMLFormElement>(null);
  const form = useForm<NewGeoObservationFormValues>({
    defaultValues: emptyGeoObservationValues(),
    resolver: zodResolver(newGeoObservationFormSchema),
  });
  const selectedProductId = useWatch({ control: form.control, name: 'product_id' });
  const productsSearch = useMemo(() => ({
    q: productSearch || undefined,
    page: 1,
    pageSize: 20 as const,
    sort: 'UPDATED_DESC' as const,
  }), [productSearch]);
  const products = useQuery(productsListQueryOptions(productsSearch));
  const topics = useQuery(queryTopicsQueryOptions());
  const candidates = useQuery(geoPublicationCandidatesQueryOptions(selectedProductId));
  const create = useMutation({
    mutationFn: ({ values }: {
      continuation: PrincipalContinuation;
      values: NewGeoObservationFormValues;
    }) => (
      createGeoObservation(toGeoObservationCreate(values), csrfToken)
    ),
  });
  const upload = useGeoEvidenceUpload({
    csrfToken,
    disabled: create.isPending || Boolean(created),
    onBlockingChange: updateUploadBlocking,
    onUploaded: (file) => {
      if (acceptedId.current) return;
      if (uploadedFilesRef.current.some((item) => item.id === file.id)) return;
      const next = [...uploadedFilesRef.current, file];
      uploadedFilesRef.current = next;
      setUploadedFiles(next);
      form.setValue('attachment_file_ids', next.map((item) => item.id), {
        shouldDirty: true,
        shouldValidate: true,
      });
    },
  });
  const removeFile = (fileId: string) => {
    if (acceptedId.current) return;
    const next = uploadedFilesRef.current.filter((item) => item.id !== fileId);
    uploadedFilesRef.current = next;
    setUploadedFiles(next);
    form.setValue('attachment_file_ids', next.map((item) => item.id), {
      shouldDirty: true,
      shouldValidate: true,
    });
  };
  const isDirty = form.formState.isDirty;
  const handoffError = queryTopicId
    && topics.data
    && !topics.data.items.some((topic) => topic.id === queryTopicId)
    ? `URL 指定的 Query Topic 不存在：${queryTopicId}`
    : undefined;

  useEffect(() => {
    if (!queryTopicId) {
      appliedQueryTopicId.current = undefined;
      return;
    }
    if (!topics.data) return;
    if (!topics.data.items.some((topic) => topic.id === queryTopicId)) return;
    if (appliedQueryTopicId.current === queryTopicId) return;
    form.setValue('query_topic_id', queryTopicId, {
      shouldDirty: false,
      shouldValidate: true,
    });
    appliedQueryTopicId.current = queryTopicId;
  }, [form, queryTopicId, topics.data]);

  useEffect(() => {
    if (!geoPlatform) {
      appliedGeoPlatform.current = undefined;
      return;
    }
    if (appliedGeoPlatform.current === geoPlatform) return;
    if (form.getFieldState('search_platform').isDirty) return;
    form.setValue('search_platform', geoPlatform, {
      shouldDirty: false,
      shouldValidate: true,
    });
    appliedGeoPlatform.current = geoPlatform;
  }, [form, geoPlatform]);

  useEffect(() => {
    if (!candidates.isSuccess || candidates.isFetching || acceptedId.current) return;
    form.setValue(
      'article_results',
      syncArticleResults(candidates.data.items, form.getValues('article_results')),
      { shouldDirty: isDirty, shouldValidate: false },
    );
  }, [candidates.data, candidates.isSuccess, candidates.isFetching, form, isDirty]);

  useEffect(() => {
    if (created && !isDirty && created.continuation.isCurrent()) onCreated(created.id);
  }, [created, isDirty, onCreated]);

  function submissionBlocked() {
    const productId = form.getValues('product_id');
    const current = queryClient.getQueryState<GeoPublicationCandidateList>(geoKeys.publicationCandidates(productId));
    return Boolean(acceptedId.current || uploadBlockingRef.current || candidateStale
      || blocked || productId !== selectedProductId || current?.status !== 'success'
      || current.fetchStatus !== 'idle' || !current.data?.items.length);
  }

  async function submit(values: NewGeoObservationFormValues) {
    if (submissionBlocked()) return;
    const currentCandidates = queryClient.getQueryData<GeoPublicationCandidateList>(geoKeys.publicationCandidates(values.product_id));
    if (!currentCandidates || currentCandidates.items.length !== values.article_results.length
      || currentCandidates.items.some((item, index) => item.published_article_id !== values.article_results[index]?.published_article_id)) return;
    const continuation = capturePrincipalContinuation(queryClient);
    form.clearErrors();
    setRequestId(undefined);
    create.reset();
    try {
      const observation = await create.mutateAsync({ continuation, values });
      if (!continuation.isCurrent()) return;
      acceptedId.current = observation.id;
      form.reset(values);
      setCreated({ continuation, id: observation.id });
      void Promise.allSettled([
        queryClient.invalidateQueries({ queryKey: geoKeys.lists() }),
        queryClient.invalidateQueries({ queryKey: geoKeys.insights() }),
        queryClient.invalidateQueries({ queryKey: geoKeys.topicLists() }),
        queryClient.invalidateQueries({ queryKey: productsKeys.detail(values.product_id) }),
      ]);
    } catch (error) {
      if (!continuation.isCurrent()) return;
      const mapped = mapGeoObservationCreateError(error);
      for (const [field, message] of Object.entries(mapped.fields)) {
        form.setError(field as FieldPath<NewGeoObservationFormValues>, {
          type: 'server',
          message,
        });
      }
      if (mapped.formMessage) {
        form.setError('root.server', { type: 'server', message: mapped.formMessage });
      }
      setCandidateStale(mapped.code === 'GEO_PUBLICATIONS_CHANGED');
      setRequestId(mapped.requestId);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    if (submitting.current || submissionBlocked()) {
      event.preventDefault();
      return;
    }
    submitting.current = true;
    void form.handleSubmit(submit, () => {
      create.reset();
      setRequestId(undefined);
    })(event).finally(() => {
      submitting.current = false;
    });
  }

  async function refreshCandidates() {
    const productId = form.getValues('product_id');
    const result = await candidates.refetch();
    if (result.isSuccess && !result.isFetching && productId === form.getValues('product_id') && !acceptedId.current) {
      form.setValue('article_results', syncArticleResults(result.data.items, form.getValues('article_results')), {
        shouldDirty: true,
        shouldValidate: false,
      });
      form.clearErrors('root.server');
      setCandidateStale(false);
      setRequestId(undefined);
    }
  }

  const articleResults = useWatch({ control: form.control, name: 'article_results' });
  const summaryErrors = buildSummaryErrors(form.formState.errors, candidates.data?.items ?? []);
  const formMessage = form.formState.errors.root?.server?.message;
  if (formMessage) summaryErrors.push({ id: 'form', message: formMessage });
  if (requestId) summaryErrors.push({ id: 'request-id', message: `请求 ID：${requestId}` });
  const locked = create.isPending || Boolean(created);
  const blocked = locked
    || uploadBlocking
    || candidates.isFetching
    || !candidates.isSuccess
    || products.isPending
    || topics.isPending
    || Boolean(products.error)
    || Boolean(topics.error)
    || Boolean(handoffError)
    || !topics.data?.items.length
    || candidateStale
    || !selectedProductId
    || !candidates.data?.items.length;
  const actions: StickyAction[] = [
    {
      key: 'cancel',
      label: '取消',
      intent: 'secondary',
      enabled: !locked,
      disabledReason: '正在创建观测',
      onSelect: onCancel,
    },
    {
      key: 'create',
      label: locked ? '创建中…' : '创建 Observation',
      intent: 'primary',
      enabled: !blocked,
      disabledReason: uploadBlocking ? '请先完成或放弃证据上传' : candidates.isFetching ? '正在读取 Published Article 候选' : candidates.isError ? 'Published Article 候选读取失败' : submitDisabledReason({
        candidateStale,
        candidates: candidates.data?.items.length ?? 0,
        createPending: locked,
        handoffError: Boolean(handoffError),
        productsFailed: Boolean(products.error),
        productsPending: products.isPending,
        selectedProductId,
        topicsFailed: Boolean(topics.error),
        topicsPending: topics.isPending,
        topics: topics.data?.items.length ?? 0,
      }),
      onSelect: () => formElement.current?.requestSubmit(),
    },
  ];

  return (
    <section aria-labelledby="new-geo-observation-title" className="min-w-0 space-y-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="type-eyebrow">LEGACY ENTRY · FROZEN</p>
          <h1 className="type-page-title" id="new-geo-observation-title">新建 GEO Observation</h1>
          <p className="max-w-3xl text-[13px] text-text-secondary">
            旧版文章搜索观测入口已冻结为只读历史；新人工监测请统一前往「今日监测」录入回答级 GeoObservationRun。
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a className={buttonVariants({ size: 'sm' })} href="/geo/today">前往今日监测</a>
          <a className={buttonVariants({ size: 'sm', variant: 'outline' })} href="/geo/observations?page=1&pageSize=20">返回历史观测列表</a>
        </div>
      </header>

      <InlineBanner
        actions={<a className={buttonVariants({ size: 'sm', variant: 'outline' })} href="/geo/today">切换到今日监测</a>}
        role="status"
        title="旧版观测录入入口已冻结（HTTP 410）"
        tone="warning"
      >
        服务端已停止接收旧版 <code>MANUAL_ARTICLE_SEARCH</code> 写入（<code>LEGACY_OBSERVATION_ENTRY_FROZEN</code>），所有新人工监测与补录统一写入回答级 <code>GeoObservationRun</code>。
      </InlineBanner>

      <FormProvider {...form}>
        <form className="min-w-0 space-y-4" noValidate onSubmit={handleSubmit} ref={formElement}>
          <ErrorSummary errors={summaryErrors} title="GEO Observation 尚未创建" />
          {candidateStale && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning/10 p-3" role="alert">
              <span>Published Article 候选已经变化。请重新读取后确认新增或移除的文章。</span>
              <Button disabled={locked || candidates.isFetching} onClick={() => void refreshCandidates()} type="button" variant="outline">
                重新读取候选
              </Button>
            </div>
          )}
          <WorkspaceShell
            ariaLabel="新建 GEO Observation 工作区"
            context={{
              label: '观测上下文',
              content: (
                <ContextPanel
                  createPending={locked}
                  handoffError={handoffError}
                  onProductSearch={() => setProductSearch(productSearchInput.trim())}
                  onProductSearchInput={setProductSearchInput}
                  productSearchInput={productSearchInput}
                  products={products}
                  topics={topics}
                  onProductChange={(productId) => {
                    form.setValue('product_id', productId, { shouldDirty: true, shouldValidate: true });
                    form.setValue('article_results', [], { shouldDirty: true });
                    form.clearErrors('article_results');
                    setCandidateStale(false);
                  }}
                />
              ),
            }}
            main={{
              label: '逐篇观测结果',
              content: (
                <MainPanel
                  articleResults={articleResults}
                  candidates={candidates}
                  createPending={locked}
                  selectedProductId={selectedProductId}
                />
              ),
            }}
            reference={{
              label: '证据与备注',
              content: (
                <ReferencePanel
                  createPending={locked}
                  upload={upload}
                  onRemove={removeFile}
                  uploadedFiles={uploadedFiles}
                />
              ),
            }}
          />
          <StickyActionBar
            actions={actions}
            status={<span aria-live="polite">{created ? '已创建，正在打开详情…' : create.isPending ? '正在提交并由服务端校验候选…' : '尚未创建'}</span>}
          />
        </form>
      </FormProvider>
      <DirtyGuard when={isDirty || uploadBlocking} />
    </section>
  );
}

function ContextPanel({
  createPending,
  handoffError,
  onProductChange,
  onProductSearch,
  onProductSearchInput,
  productSearchInput,
  products,
  topics,
}: {
  createPending: boolean;
  handoffError?: string;
  onProductChange: (productId: string) => void;
  onProductSearch: () => void;
  onProductSearchInput: (value: string) => void;
  productSearchInput: string;
  products: UseQueryResult<ProductList>;
  topics: UseQueryResult<QueryTopicList>;
}) {
  const productItems = products.data?.items ?? [];
  const topicItems = topics.data?.items ?? [];
  return (
    <div className="space-y-5 p-4">
      <div className="space-y-2">
        <label className="type-label block" htmlFor="new-geo-product-search">搜索产品</label>
        <div className="flex gap-2">
          <Input
            disabled={createPending}
            id="new-geo-product-search"
            maxLength={200}
            onChange={(event) => onProductSearchInput(event.currentTarget.value)}
            placeholder="品牌或型号"
            value={productSearchInput}
          />
          <Button disabled={createPending} onClick={onProductSearch} type="button" variant="outline">搜索</Button>
        </div>
        {products.isPending && <p aria-live="polite" className="text-sm text-text-secondary">正在读取产品…</p>}
        {products.error && <QueryProblem error={products.error} onRetry={() => void products.refetch()} />}
        {products.data && productItems.length === 0 && <p className="text-sm text-text-secondary">没有匹配产品。</p>}
      </div>
      <FormField<NewGeoObservationFormValues, 'product_id'>
        description="搜索结果来自服务端；选择后再读取该产品的权威文章候选。"
        id={fieldIds.product_id}
        label="Product"
        name="product_id"
        required
        render={(context) => (
          <FormSelect
            context={context}
            disabled={createPending || products.isPending || Boolean(products.error)}
            items={productItems.map(productOption)}
            onChange={onProductChange}
            placeholder="选择产品"
            value={context.field.value}
          />
        )}
      />
      <FormField<NewGeoObservationFormValues, 'query_topic_id'>
        description="使用已配置的标准 Query Topic，不在本页创建或推导问题主题。"
        id={fieldIds.query_topic_id}
        label="Query Topic"
        name="query_topic_id"
        required
        render={(context) => (
          <>
            <FormSelect
              context={context}
              disabled={createPending || topics.isPending || Boolean(topics.error)}
              items={topicItems.map(topicOption)}
              onChange={context.field.onChange}
              placeholder="选择 Query Topic"
              value={context.field.value}
            />
            {topics.isPending && <p aria-live="polite" className="mt-2 text-sm text-text-secondary">正在读取 Query Topic…</p>}
            {topics.error && <QueryProblem error={topics.error} onRetry={() => void topics.refetch()} />}
            {handoffError && <p className="mt-2 text-sm text-destructive" role="alert">{handoffError}</p>}
            {topics.data && topicItems.length === 0 && (
              <p className="mt-2 text-sm text-warning" role="status">当前没有 Query Topic，暂时无法创建 Observation。</p>
            )}
          </>
        )}
      />
      <FormField<NewGeoObservationFormValues, 'search_platform'>
        description="填写实际执行人工搜索的 GEO 平台。"
        id={fieldIds.search_platform}
        label="GEO platform"
        name="search_platform"
        required
        render={(context) => (
          <Input {...inputAria(context)} {...context.field} disabled={createPending} id={context.inputId} maxLength={160} placeholder="例如 DeepSeek" />
        )}
      />
      <FormField<NewGeoObservationFormValues, 'tested_at'>
        id={fieldIds.tested_at}
        label="观测时间"
        name="tested_at"
        required
        render={(context) => (
          <Input {...inputAria(context)} {...context.field} disabled={createPending} id={context.inputId} type="datetime-local" />
        )}
      />
    </div>
  );
}

function MainPanel({
  articleResults,
  candidates,
  createPending,
  selectedProductId,
}: {
  articleResults: NewGeoObservationFormValues['article_results'];
  candidates: UseQueryResult<GeoPublicationCandidateList>;
  createPending: boolean;
  selectedProductId: string;
}) {
  return (
    <div className="space-y-5 p-4">
      <FormField<NewGeoObservationFormValues, 'search_query'>
        description="填写在 GEO 平台实际提交的问题；不使用 Query Topic 文案自动代填。"
        id={fieldIds.search_query}
        label="实际搜索问题"
        name="search_query"
        required
        render={(context) => (
          <Textarea {...inputAria(context)} {...context.field} disabled={createPending} id={context.inputId} rows={3} />
        )}
      />
      <div className="space-y-3">
        <div>
          <h2 className="type-section-title">Published Article 结果</h2>
          <p className="mt-1 text-sm text-text-secondary">发现、提及互相独立且必须显式选择；准确性可以留空。</p>
        </div>
        {!selectedProductId && <p className="rounded-lg border border-border-subtle p-3 text-sm text-text-secondary">请先选择 Product。</p>}
        {selectedProductId && candidates.isLoading && <p aria-live="polite" className="rounded-lg border border-border-subtle p-3 text-sm text-text-secondary">正在读取权威 Published Article 候选…</p>}
        {selectedProductId && candidates.error && <QueryProblem error={candidates.error} onRetry={() => void candidates.refetch()} />}
        {candidates.data && candidates.data.items.length === 0 && (
          <div className="space-y-3 rounded-lg border border-warning/30 bg-warning/10 p-3" role="status">
            <p>该 Product 当前没有符合 GEO 资格的 Published Article，无法创建 Observation。</p>
            <a className={buttonVariants({ variant: 'outline' })} href="/publishing/articles?page=1&pageSize=20">查看 Published Articles</a>
          </div>
        )}
        {candidates.data?.items.map((candidate, index) => (
          <fieldset className="min-w-0 space-y-4 rounded-xl border border-border-subtle p-4" key={candidate.published_article_id}>
            <legend className="max-w-full px-1 font-medium text-text-primary">{candidate.title}</legend>
            <div className="min-w-0 text-sm text-text-secondary">
              <p>{candidate.platform_name}</p>
              <a className="break-all text-link underline-offset-2 hover:underline" href={candidate.final_url} rel="noreferrer" target="_blank">打开 Published Article</a>
            </div>
            <div className="grid min-w-0 gap-4 md:grid-cols-3">
              <ArticleSelect index={index} kind="discovered" label="是否发现" value={articleResults[index]?.discovered ?? null} disabled={createPending} />
              <ArticleSelect index={index} kind="mentioned" label="是否提及" value={articleResults[index]?.mentioned ?? null} disabled={createPending} />
              <AccuracySelect index={index} value={articleResults[index]?.accuracy ?? null} disabled={createPending} />
            </div>
          </fieldset>
        ))}
      </div>
    </div>
  );
}

function ReferencePanel({
  createPending,
  upload,
  onRemove,
  uploadedFiles,
}: {
  createPending: boolean;
  upload: GeoEvidenceUploadController;
  onRemove: (fileId: string) => void;
  uploadedFiles: FileRecord[];
}) {
  return (
    <div className="space-y-5 p-4">
      <section className="space-y-3" aria-labelledby="new-geo-evidence-title">
        <div>
          <h2 className="type-section-title" id="new-geo-evidence-title">Evidence attachments</h2>
          <p className="mt-1 text-sm text-text-secondary">可选截图只作为人工证据，系统不会解析或推导结果。</p>
        </div>
        <GeoEvidenceUploadView controller={upload} />
        {uploadedFiles.length > 0 && (
          <ul className="space-y-2">
            {uploadedFiles.map((file) => (
              <li className="flex min-w-0 items-center justify-between gap-2 rounded-lg border border-border-subtle p-2 text-sm" key={file.id}>
                <span className="min-w-0 break-all">{file.original_filename}</span>
                <Button disabled={createPending} onClick={() => onRemove(file.id)} size="sm" type="button" variant="outline">移除</Button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <FormField<NewGeoObservationFormValues, 'notes'>
        description="可选人工说明；不用于替代逐篇事实。"
        id={fieldIds.notes}
        label="Notes"
        name="notes"
        render={(context) => (
          <Textarea {...inputAria(context)} {...context.field} disabled={createPending} id={context.inputId} rows={5} />
        )}
      />
    </div>
  );
}

function ArticleSelect({
  disabled,
  index,
  kind,
  label,
  value,
}: {
  disabled: boolean;
  index: number;
  kind: 'discovered' | 'mentioned';
  label: string;
  value: boolean | null;
}) {
  const name = `article_results.${index}.${kind}` as const;
  const id = `new-geo-article-${index}-${kind}`;
  return (
    <FormField<NewGeoObservationFormValues, typeof name>
      id={id}
      label={label}
      name={name}
      required
      render={(context) => (
        <FormSelect
          context={context}
          disabled={disabled}
          items={[{ label: '是', value: 'true' }, { label: '否', value: 'false' }]}
          onChange={(next) => context.field.onChange(next === 'true')}
          placeholder="请选择"
          value={value === null ? '' : String(value)}
        />
      )}
    />
  );
}

function AccuracySelect({ disabled, index, value }: { disabled: boolean; index: number; value: string | null }) {
  const name = `article_results.${index}.accuracy` as const;
  return (
    <FormField<NewGeoObservationFormValues, typeof name>
      id={`new-geo-article-${index}-accuracy`}
      label="准确性"
      name={name}
      render={(context) => (
        <FormSelect
          context={context}
          disabled={disabled}
          items={[
            { label: '未判断', value: 'UNASSESSED' },
            ...accuracyValues.map((item) => ({ label: accuracyLabels[item], value: item })),
          ]}
          onChange={(next) => context.field.onChange(next === 'UNASSESSED' ? null : next)}
          placeholder="未判断"
          value={value ?? 'UNASSESSED'}
        />
      )}
    />
  );
}

type SelectContext = {
  inputId: string;
  'aria-describedby'?: string;
  'aria-invalid': boolean;
  'aria-required'?: boolean;
};

function FormSelect({
  context,
  disabled,
  items,
  onChange,
  placeholder,
  value,
}: {
  context: SelectContext;
  disabled: boolean;
  items: { label: string; value: string }[];
  onChange: (value: string) => void;
  placeholder: string;
  value: string;
}) {
  return (
    <Select disabled={disabled} items={items} onValueChange={(next) => next && onChange(next)} value={value || null}>
      <SelectTrigger className="w-full max-w-full" id={context.inputId} {...inputAria(context)}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false}>
        {items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function QueryProblem({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div className="mt-2 space-y-2 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-sm" role="alert">
      <p>{errorMessage(error)}</p>
      <Button onClick={onRetry} size="sm" type="button" variant="outline">重试</Button>
    </div>
  );
}

function productOption(product: ProductListItem) {
  return { value: product.id, label: `${product.brand} · ${product.part_number}` };
}

function topicOption(topic: QueryTopic) {
  return { value: topic.id, label: topic.canonical_question };
}

function inputAria(context: SelectContext) {
  return {
    'aria-describedby': context['aria-describedby'],
    'aria-invalid': context['aria-invalid'],
    'aria-required': context['aria-required'],
  };
}

function buildSummaryErrors(
  errors: ReturnType<typeof useForm<NewGeoObservationFormValues>>['formState']['errors'],
  candidates: readonly components['schemas']['GeoPublicationCandidate'][],
) {
  const summary: ErrorSummaryItem[] = [];
  for (const field of Object.keys(fieldIds) as (keyof typeof fieldIds)[]) {
    const message = errors[field]?.message;
    if (typeof message === 'string') summary.push({ id: field, fieldId: fieldIds[field], message });
  }
  if (typeof errors.article_results?.message === 'string') {
    summary.push({ id: 'article-results', message: errors.article_results.message });
  }
  candidates.forEach((candidate, index) => {
    const row = errors.article_results?.[index];
    for (const field of ['discovered', 'mentioned', 'accuracy'] as const) {
      const message = row?.[field]?.message;
      if (typeof message === 'string') {
        summary.push({
          id: `article-${index}-${field}`,
          fieldId: `new-geo-article-${index}-${field}`,
          message: `${candidate.title}：${message}`,
        });
      }
    }
  });
  return summary;
}

function submitDisabledReason(state: {
  candidateStale: boolean;
  candidates: number;
  createPending: boolean;
  handoffError: boolean;
  productsFailed: boolean;
  productsPending: boolean;
  selectedProductId: string;
  topicsFailed: boolean;
  topicsPending: boolean;
  topics: number;
}) {
  if (state.createPending) return '正在创建观测';
  if (state.productsPending || state.topicsPending) return '正在读取创建选项';
  if (state.productsFailed || state.topicsFailed) return '创建选项读取失败';
  if (state.handoffError) return 'URL 指定的 Query Topic 不存在';
  if (state.topics === 0) return '当前没有可用 Query Topic';
  if (!state.selectedProductId) return '请先选择 Product';
  if (state.candidateStale) return '请先重新读取 Published Article 候选';
  if (state.candidates === 0) return '当前 Product 没有合格 Published Article';
  return undefined;
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export { NewGeoObservationPage };
export type { NewGeoObservationPageProps };
