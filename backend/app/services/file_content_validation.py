"""上传文件的魔数、结构校验与安全下载响应头策略。"""

from __future__ import annotations

import codecs
import hashlib
import struct
import zipfile
import zlib
from pathlib import PurePosixPath
from typing import IO

from PIL import Image, UnidentifiedImageError

from app.errors import AppError

SAFE_INLINE_CONTENT_TYPES = frozenset(
    {
        "image/png",
        "image/jpeg",
        "image/webp",
        "image/x-icon",
        "image/vnd.microsoft.icon",
    }
)
_TEXT_CHUNK_SIZE = 64 * 1024
_DOCX_MAX_MEMBERS = 2000
_DOCX_MAX_UNCOMPRESSED_BYTES = 200 * 1024 * 1024
_DOCX_MAX_MEMBER_BYTES = 100 * 1024 * 1024
_DOCX_MAX_COMPRESSION_RATIO = 200
_DOCX_REQUIRED_MEMBERS = frozenset({"[Content_Types].xml", "word/document.xml"})
_DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def content_disposition_for(content_type: str) -> str | None:
    """非安全内联图片一律强制附件下载，防止浏览器执行上传文档或脚本。"""
    normalized = content_type.split(";", 1)[0].strip().casefold()
    if normalized in SAFE_INLINE_CONTENT_TYPES:
        return None
    return "attachment"


def _reject(detail: str) -> None:
    raise AppError("FILE_INTEGRITY_FAILED", f"文件内容与声明类型不一致：{detail}", 422)


def _validate_pillow_image(stream: IO[bytes], expected_format: str, magic: bytes) -> None:
    header = stream.read(len(magic))
    if header != magic:
        _reject(f"缺少合法的 {expected_format} 文件头")
    stream.seek(0)
    try:
        with Image.open(stream) as image:
            if image.format != expected_format:
                _reject(f"实际图片格式为 {image.format or 'UNKNOWN'}，与声明不符")
            image.verify()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError) as error:
        raise AppError(
            "FILE_INTEGRITY_FAILED", "文件内容不是有效的图片或结构已损坏", 422
        ) from error


def _validate_webp(stream: IO[bytes]) -> None:
    header = stream.read(12)
    if len(header) < 12 or header[:4] != b"RIFF" or header[8:12] != b"WEBP":
        _reject("缺少合法的 WEBP 文件头")
    stream.seek(0)
    try:
        with Image.open(stream) as image:
            if image.format != "WEBP":
                _reject("实际图片格式与 WEBP 不符")
            image.verify()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError) as error:
        raise AppError("FILE_INTEGRITY_FAILED", "文件内容不是有效的 WEBP 图片", 422) from error


def _validate_ico(stream: IO[bytes]) -> None:
    header = stream.read(6)
    if len(header) < 6:
        _reject("ICO 文件头不完整")
    reserved, image_type, count = struct.unpack("<HHH", header)
    if reserved != 0 or image_type not in {1, 2} or count < 1:
        _reject("缺少合法的 ICO/CUR 文件头")
    stream.seek(0, 2)
    total_size = stream.tell()
    if total_size < 6 + count * 16:
        _reject("ICO 目录项长度不完整")


def _validate_pdf(stream: IO[bytes]) -> None:
    head = stream.read(1024)
    if not head.lstrip(b"\xef\xbb\xbf \t\r\n").startswith(b"%PDF-"):
        _reject("缺少合法的 PDF 文件头")


def _validate_utf8_text(stream: IO[bytes]) -> None:
    decoder = codecs.getincrementaldecoder("utf-8")(errors="strict")
    has_bytes = False
    while True:
        chunk = stream.read(_TEXT_CHUNK_SIZE)
        if not chunk:
            break
        has_bytes = True
        if b"\x00" in chunk:
            _reject("文本文件包含非法空字节")
        try:
            decoder.decode(chunk, final=False)
        except UnicodeDecodeError as error:
            raise AppError(
                "FILE_INTEGRITY_FAILED", "文本文件必须为有效的 UTF-8 编码", 422
            ) from error
    if not has_bytes:
        _reject("文件内容不能为空")
    try:
        decoder.decode(b"", final=True)
    except UnicodeDecodeError as error:
        raise AppError("FILE_INTEGRITY_FAILED", "文本文件 UTF-8 编码不完整", 422) from error


def _has_unsafe_zip_path(name: str) -> bool:
    if not name or name.startswith(("/", "\\")) or "\x00" in name:
        return True
    normalized = name.replace("\\", "/")
    return ".." in PurePosixPath(normalized).parts


def _validate_docx(stream: IO[bytes]) -> None:
    magic = stream.read(4)
    if magic != b"PK\x03\x04":
        _reject("缺少合法的 DOCX/ZIP 文件头")
    stream.seek(0)
    try:
        with zipfile.ZipFile(stream, "r") as archive:
            infos = archive.infolist()
            if len(infos) > _DOCX_MAX_MEMBERS:
                _reject("DOCX 压缩包条目数量超过安全限制")
            names: set[str] = set()
            total_uncompressed = 0
            for info in infos:
                if _has_unsafe_zip_path(info.filename):
                    _reject("DOCX 压缩包包含非法路径")
                names.add(info.filename)
                if info.file_size > _DOCX_MAX_MEMBER_BYTES:
                    _reject("DOCX 单条目解压体积超过安全限制")
                total_uncompressed += info.file_size
                if total_uncompressed > _DOCX_MAX_UNCOMPRESSED_BYTES:
                    _reject("DOCX 解压总体积超过安全限制")
                if (
                    info.compress_size > 0
                    and info.file_size > 1024 * 1024
                    and info.file_size / info.compress_size > _DOCX_MAX_COMPRESSION_RATIO
                ):
                    _reject("DOCX 压缩比异常")
            if not _DOCX_REQUIRED_MEMBERS.issubset(names):
                _reject("压缩包缺少必要的 DOCX 结构文件")
            for required in _DOCX_REQUIRED_MEMBERS:
                with archive.open(required, "r") as member:
                    if not member.read(1024 * 1024):
                        _reject("DOCX 核心结构文件为空")
    except (zipfile.BadZipFile, zipfile.LargeZipFile, zlib.error, RuntimeError, OSError) as error:
        raise AppError("FILE_INTEGRITY_FAILED", "DOCX 文件结构无效或已损坏", 422) from error


def measure_stream(stream: IO[bytes]) -> tuple[int, str]:
    """流式统计字节大小与 SHA-256，完成后复位流指针。"""
    hasher = hashlib.sha256()
    size = 0
    stream.seek(0)
    while chunk := stream.read(_TEXT_CHUNK_SIZE):
        size += len(chunk)
        hasher.update(chunk)
    stream.seek(0)
    return size, hasher.hexdigest()


def validate_file_content(stream: IO[bytes], content_type: str) -> None:
    """按声明的 MIME 类型校验真实文件魔数与基本结构，完成后复位流指针。"""
    normalized = content_type.split(";", 1)[0].strip().casefold()
    stream.seek(0)
    try:
        if normalized == "image/png":
            _validate_pillow_image(stream, "PNG", b"\x89PNG\r\n\x1a\n")
        elif normalized == "image/jpeg":
            _validate_pillow_image(stream, "JPEG", b"\xff\xd8\xff")
        elif normalized == "image/webp":
            _validate_webp(stream)
        elif normalized in {"image/x-icon", "image/vnd.microsoft.icon"}:
            _validate_ico(stream)
        elif normalized == "application/pdf":
            _validate_pdf(stream)
        elif normalized in {"text/plain", "text/markdown"}:
            _validate_utf8_text(stream)
        elif normalized == _DOCX_MIME:
            _validate_docx(stream)
        else:
            _reject("不支持校验该文件类型")
    finally:
        stream.seek(0)
