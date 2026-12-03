import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { FormProvider, useForm } from 'react-hook-form';

import {
  capturePrincipalContinuation,
  type PrincipalContinuation,
} from '@/app/auth/principal-epoch';
import { DirtyGuard } from '@/design-system/forms/dirty-guard';
import { pageEyebrows } from '@/shared/ui-copy';
import { FormField } from '@/design-system/forms/form-field';
import {
  ErrorSummary,
  FormActions,
  FormSection,
  type ErrorSummaryItem,
} from '@/design-system/forms/form-layout';
import { PageHeader } from '@/design-system/layout/page-header';
import { Button } from '@/design-system/primitives/button';
import { Input } from '@/design-system/primitives/input';
import { KeyValueList, Panel } from '@/design-system/workspace/panel';
import { createProduct, mapProductCreateError } from './new-product.api';
import {
  newProductFormSchema,
  toProductCreate,
  type NewProductField,
  type NewProductFormValues,
} from './new-product.model';
import { productsKeys } from './product.api';

type NewProductPageProps = {
  csrfToken: string | null;
  onCancel: () => void;
  onCreated: (productId: string) => void;
};

const fieldIds: Record<NewProductField, string> = {
  part_number: 'new-product-part-number',
  brand: 'new-product-brand',
  category: 'new-product-category',
};

function NewProductPage({ csrfToken, onCancel, onCreated }: NewProductPageProps) {
  const queryClient = useQueryClient();
  const [requestId, setRequestId] = useState<string>();
  const [createdProduct, setCreatedProduct] = useState<{
    id: string;
    continuation: PrincipalContinuation;
  }>();
  const form = useForm<NewProductFormValues>({
    defaultValues: { part_number: '', brand: '', category: '' },
    resolver: zodResolver(newProductFormSchema),
  });
  const create = useMutation({ mutationFn: (values: NewProductFormValues) => createProduct(toProductCreate(values), csrfToken) });
  const isDirty = form.formState.isDirty;

  useEffect(() => {
    if (!createdProduct || isDirty || !createdProduct.continuation.isCurrent()) return;
    onCreated(createdProduct.id);
  }, [createdProduct, isDirty, onCreated]);

  async function submit(values: NewProductFormValues) {
    form.clearErrors();
    setRequestId(undefined);
    create.reset();
    const continuation = capturePrincipalContinuation(queryClient);
    try {
      const product = await create.mutateAsync(values);
      if (!continuation.isCurrent()) return;
      form.reset(values);
      await queryClient.invalidateQueries({ queryKey: productsKeys.lists() });
      if (!continuation.isCurrent()) return;
      setCreatedProduct({ id: product.id, continuation });
    } catch (error) {
      if (!continuation.isCurrent()) return;
      const mapped = mapProductCreateError(error);
      for (const [field, message] of Object.entries(mapped.fields)) {
        form.setError(field as NewProductField, { type: 'server', message });
      }
      if (mapped.formMessage) {
        form.setError('root.server', { type: 'server', message: mapped.formMessage });
      }
      setRequestId(mapped.requestId);
    }
  }

  const summaryErrors: ErrorSummaryItem[] = (Object.keys(fieldIds) as NewProductField[]).flatMap((field) => {
    const message = form.formState.errors[field]?.message;
    return message ? [{ id: field, fieldId: fieldIds[field], message }] : [];
  });
  const formMessage = form.formState.errors.root?.server?.message;
  if (formMessage) summaryErrors.push({ id: 'form', message: formMessage });
  if (requestId) summaryErrors.push({ id: 'request-id', message: `请求 ID：${requestId}` });

  return (
    <section className="space-y-6" aria-labelledby="new-product-title">
      <PageHeader
        description="创建产品身份后，将自动进入产品详情页以继续录入事实 Markdown 或挂接产品手册附件。"
        eyebrow={pageEyebrows.products}
        title="新建产品"
        titleId="new-product-title"
      />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)]">
        <FormProvider {...form}>
          <form
            className="min-w-0 space-y-5"
            noValidate
            onSubmit={form.handleSubmit(submit, () => {
              create.reset();
              setRequestId(undefined);
            })}
          >
            <ErrorSummary errors={summaryErrors} />
            <FormSection description="品牌与产品型号组合用于唯一识别产品。" title="产品身份">
              <FormField<NewProductFormValues, 'part_number'>
                description="填写产品的正式型号。"
                id={fieldIds.part_number}
                label="产品型号"
                name="part_number"
                required
                render={(context) => (
                  <Input
                    {...context.field}
                    aria-describedby={context['aria-describedby']}
                    aria-invalid={context['aria-invalid']}
                    aria-required={context['aria-required']}
                    autoComplete="off"
                    disabled={create.isPending}
                    id={context.inputId}
                    maxLength={160}
                  />
                )}
              />
              <FormField<NewProductFormValues, 'brand'>
                description="填写产品所属品牌。"
                id={fieldIds.brand}
                label="品牌"
                name="brand"
                required
                render={(context) => (
                  <Input
                    {...context.field}
                    aria-describedby={context['aria-describedby']}
                    aria-invalid={context['aria-invalid']}
                    aria-required={context['aria-required']}
                    autoComplete="organization"
                    disabled={create.isPending}
                    id={context.inputId}
                    maxLength={160}
                  />
                )}
              />
              <FormField<NewProductFormValues, 'category'>
                description="填写产品所属类别。"
                id={fieldIds.category}
                label="类别"
                name="category"
                required
                render={(context) => (
                  <Input
                    {...context.field}
                    aria-describedby={context['aria-describedby']}
                    aria-invalid={context['aria-invalid']}
                    aria-required={context['aria-required']}
                    autoComplete="off"
                    disabled={create.isPending}
                    id={context.inputId}
                    maxLength={160}
                  />
                )}
              />
            </FormSection>
            <FormActions>
              <Button disabled={create.isPending} onClick={onCancel} type="button" variant="outline">取消</Button>
              <Button disabled={create.isPending} type="submit">
                {create.isPending ? '创建中…' : '创建产品'}
              </Button>
            </FormActions>
          </form>
        </FormProvider>

        <Panel description="产品建档后的推荐维护顺序与合规底线。" title="录入说明">
          <KeyValueList
            items={[
              { label: '唯一性规则', value: '品牌 + 产品型号在空间内保持唯一，避免重复建档。' },
              { label: '事实正文', value: '建档后可在事实工作台维护 Markdown 规格，并提交审核冻结版本。' },
              { label: '附件挂接', value: '支持在产品详情页上传 PDF / Markdown / TXT / DOCX 手册附件。' },
              { label: '外发底线', value: '仅标为 PUBLIC 的产品事实允许生成提示词复制包或调用系统 AI。' },
            ]}
          />
        </Panel>
      </div>
      <DirtyGuard when={isDirty} />
    </section>
  );
}

export { NewProductPage };
export type { NewProductPageProps };
