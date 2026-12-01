"""Slice 1B：基于产品 PUBLIC 资料的一键复制提示词包与系统内轻量 AI 生成草稿。"""

from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import AppError, not_found
from app.models.ai_generation import AIChannel, AIModel
from app.models.configuration import PlatformProfile, PlatformPrompt, PlatformPromptVersion
from app.models.identity import User
from app.models.product_facts import Product
from app.schemas.articles import (
    ArticleDetail,
    ArticleGenerateDraftRequest,
    ArticleGenerationModelList,
    ProductPromptCopyBundleOut,
    ProductPromptCopyBundleRequest,
)
from app.schemas.configuration import AIProtocolType
from app.schemas.content import GenerationOptionModel
from app.services.ai_provider import AIProvider
from app.services.article_ai_jobs import (
    ResolvedPromptTemplate,
    execute_durable_article_draft_job,
)

_DEFAULT_SYSTEM_PROMPT = (
    "你是电子元器件与工业产品的技术内容编辑。请严格依据提供的公开产品资料撰写清晰、准确、可读的"
    " Markdown 技术文章；严禁编造资料中未出现的技术参数、认证或替代承诺。"
)


def _require_public_product_material(product: Product) -> str:
    """强制 PUBLIC 外发分级门禁：严禁将 INTERNAL/RESTRICTED 或内部溯源字段外发/复制给外部模型。"""
    if product.status != "ACTIVE":
        raise AppError("INVALID_STATE_TRANSITION", "已停用产品不能用于 AI 内容生成或复制", 409)
    if product.facts_classification != "PUBLIC":
        raise AppError(
            "AI_DATA_CLASSIFICATION_FORBIDDEN",
            "仅标记为 PUBLIC 的产品资料允许外发给系统 AI 或一键复制到外部 AI",
            409,
        )
    body = product.facts_body_markdown.strip()
    if not body:
        raise AppError(
            "VALIDATION_ERROR",
            "请先填写产品资料 Markdown 后再使用提示词组合或生成",
            422,
        )
    return body


def _resolve_prompt_template(
    db: Session,
    *,
    prompt_version_id: uuid.UUID | None,
    platform_profile_id: uuid.UUID | None,
) -> ResolvedPromptTemplate:
    if prompt_version_id is not None:
        version = db.get(PlatformPromptVersion, prompt_version_id)
        if version is None:
            raise not_found("提示词版本")
        prompt = db.get(PlatformPrompt, version.prompt_id)
        return ResolvedPromptTemplate(
            prompt_version_id=version.id,
            prompt_name=prompt.name if prompt else None,
            prompt_version=version.version,
            system_prompt=version.template_markdown,
        )
    if platform_profile_id is not None:
        profile = db.get(PlatformProfile, platform_profile_id)
        if profile is None:
            raise not_found("目标平台")
        if profile.platform_prompt_version_id is not None:
            version = db.get(PlatformPromptVersion, profile.platform_prompt_version_id)
            if version is not None:
                prompt = db.get(PlatformPrompt, version.prompt_id)
                return ResolvedPromptTemplate(
                    prompt_version_id=version.id,
                    prompt_name=prompt.name if prompt else profile.name,
                    prompt_version=version.version,
                    system_prompt=version.template_markdown,
                )
        if profile.platform_prompt_id is not None:
            prompt = db.get(PlatformPrompt, profile.platform_prompt_id)
            if prompt is not None:
                return ResolvedPromptTemplate(
                    prompt_version_id=None,
                    prompt_name=prompt.name,
                    prompt_version=None,
                    system_prompt=prompt.template_markdown,
                )
    return ResolvedPromptTemplate(
        prompt_version_id=None,
        prompt_name=None,
        prompt_version=None,
        system_prompt=_DEFAULT_SYSTEM_PROMPT,
    )


def _build_public_user_prompt(
    product: Product,
    *,
    facts_markdown: str,
    writing_goal: str,
    target_audience: str,
    target_question: str,
) -> str:
    """只组装公开产品资料与写作上下文，绝不包含 source_owner 等内部溯源字段。"""
    sections: list[str] = [
        f"## 产品标识\n- 品牌：{product.brand}\n- 型号：{product.part_number}"
        f"\n- 类别：{product.category}"
    ]
    if product.summary.strip():
        sections.append(f"## 产品简介\n{product.summary.strip()}")
    if product.datasheet_url:
        sections.append(f"## 公开数据手册链接\n{product.datasheet_url}")
    if product.facts_applicable_region:
        sections.append(f"## 适用区域\n{product.facts_applicable_region}")
    if product.facts_approved_claims_summary:
        sections.append(f"## 可公开核心卖点\n{product.facts_approved_claims_summary}")
    if product.facts_content_restrictions:
        sections.append(f"## 内容表述约束\n{product.facts_content_restrictions}")
    sections.append(f"## 产品公开资料（PUBLIC）\n{facts_markdown}")
    task_lines: list[str] = []
    if writing_goal.strip():
        task_lines.append(f"- 写作目的：{writing_goal.strip()}")
    if target_audience.strip():
        task_lines.append(f"- 目标受众：{target_audience.strip()}")
    if target_question.strip():
        task_lines.append(f"- 要回答的核心问题：{target_question.strip()}")
    if task_lines:
        sections.append("## 本次写作要求\n" + "\n".join(task_lines))
    sections.append(
        "## 合规边界\n仅使用以上公开资料中的事实；"
        "未知参数与未提及认证必须省略或说明未提供，严禁杜撰。"
    )
    return "\n\n".join(sections)


def build_product_prompt_copy_bundle(
    db: Session,
    *,
    product_id: uuid.UUID,
    payload: ProductPromptCopyBundleRequest,
) -> ProductPromptCopyBundleOut:
    product = db.get(Product, product_id)
    if product is None:
        raise not_found("产品")
    facts_markdown = _require_public_product_material(product)
    prompt_tpl = _resolve_prompt_template(
        db,
        prompt_version_id=payload.platform_prompt_version_id,
        platform_profile_id=payload.platform_profile_id,
    )
    user_prompt = _build_public_user_prompt(
        product,
        facts_markdown=facts_markdown,
        writing_goal=payload.writing_goal,
        target_audience=payload.target_audience,
        target_question=payload.target_question,
    )
    combined = (
        f"# 写作指令（System）\n\n{prompt_tpl.system_prompt}\n\n---\n\n"
        f"# 产品公开资料与写作任务（User）\n\n{user_prompt}"
    )
    return ProductPromptCopyBundleOut(
        product_id=product.id,
        product_label=f"{product.brand} {product.part_number}",
        facts_classification="PUBLIC",
        prompt_template_name=prompt_tpl.prompt_name,
        prompt_version_number=prompt_tpl.prompt_version,
        system_prompt=prompt_tpl.system_prompt,
        user_prompt=user_prompt,
        combined_copy_text=combined,
    )


def list_article_generation_models(db: Session) -> ArticleGenerationModelList:
    """返回已启用、测试通过且协议受支持的脱敏 AI 模型选项，供管理员与运营人员安全选择。"""
    # 仅投影脱敏标量列，避免加载 AIChannel 实体及其加密密钥/敏感 Header 关联。
    rows = db.execute(
        select(
            AIModel.id,
            AIChannel.id,
            AIChannel.name,
            AIModel.display_name,
            AIModel.model_id,
        )
        .join(AIChannel, AIChannel.id == AIModel.channel_id)
        .where(
            AIModel.is_enabled.is_(True),
            AIModel.test_status == "PASSED",
            AIChannel.is_enabled.is_(True),
            AIChannel.protocol_type == AIProtocolType.OPENAI_COMPATIBLE_CHAT_COMPLETIONS.value,
        )
        .order_by(AIChannel.name, AIModel.display_name, AIChannel.id, AIModel.id)
    ).all()
    return ArticleGenerationModelList(
        items=[
            GenerationOptionModel(
                id=model_pk,
                channel_id=channel_pk,
                channel_name=channel_name,
                display_name=display_name,
                model_id=model_id,
            )
            for model_pk, channel_pk, channel_name, display_name, model_id in rows
        ]
    )


def generate_article_draft_from_product(
    db: Session,
    *,
    payload: ArticleGenerateDraftRequest,
    actor: User,
    idempotency_key: str,
    request_id: str,
    provider: AIProvider | None = None,
) -> ArticleDetail:
    """通过持久化 Job/Outbox 调用系统 AI 生成草稿并自动冻结后台追溯快照。"""
    return execute_durable_article_draft_job(
        db,
        payload=payload,
        actor=actor,
        idempotency_key=idempotency_key,
        request_id=request_id,
        require_public_material=_require_public_product_material,
        resolve_prompt=_resolve_prompt_template,
        build_user_prompt=_build_public_user_prompt,
        provider=provider,
    )
