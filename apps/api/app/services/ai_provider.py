"""AI 供應商：把「一段提示＋圖片 → 一段 JSON 文字」送到 Gemini 或 Cloudflare Workers AI。

呼叫端只認得 `generate_json()` 與 `AiUpstreamError`；解析、白名單與配額都在外面，
兩家供應商共用同一套。選擇規則見 `ai_mode.active_provider()`。
"""
from __future__ import annotations

import asyncio
import base64
import io
import json
import logging
from dataclasses import dataclass
from typing import Any, Sequence

import httpx
from PIL import Image as PilImage
from PIL import ImageOps

from app.config import get_settings
from app.services.ai_mode import active_provider

logger = logging.getLogger(__name__)

_CLOUDFLARE_URL = "https://api.cloudflare.com/client/v4/accounts/{account}/ai/run/{model}"
#: 看圖加上輸出長清單可能要十幾秒；nginx 的上游逾時是 60 秒，要比它早放棄。
_TIMEOUT = httpx.Timeout(50.0, connect=10.0)
#: 送出前縮到這個邊長：辨識夠用，也不把整張原圖（常有 5–10 MB）傳出去。
_MAX_SIDE = 1600
#: Gemini 看得懂更大的圖；長收據縮太小字會糊掉。
_GEMINI_MAX_SIDE = 3072
_MAX_TOKENS = 4096


class AiUpstreamError(Exception):
    """AI 呼叫失敗（SDK 缺失、連線錯誤、空回應、非 JSON）。"""


@dataclass(frozen=True)
class AiImage:
    data: bytes
    mime_type: str


def normalize_image(data: bytes, max_side: int = _MAX_SIDE) -> AiImage:
    """轉正、縮小並重新編碼成 JPEG；同時去掉 EXIF（手機照片常帶拍攝地點）。

    轉正很重要：瀏覽器顯示時會套用 EXIF 方向，模型回報的座標要以同一個方向為準。
    """
    try:
        with PilImage.open(io.BytesIO(data), formats=("JPEG", "PNG", "WEBP", "GIF")) as source:
            image = ImageOps.exif_transpose(source).convert("RGB")
    except Exception as exc:
        # Pillow 對壞檔會丟出多種例外；對使用者都是同一件事：這張圖讀不出來。
        raise AiUpstreamError("image could not be read") from exc
    image.thumbnail((max_side, max_side))
    out = io.BytesIO()
    image.save(out, format="JPEG", quality=85)
    return AiImage(out.getvalue(), "image/jpeg")


def _strip_fences(text: str) -> str:
    """有些模型仍會把 JSON 包在 ```json … ``` 裡。"""
    stripped = text.strip()
    if stripped.startswith("```"):
        stripped = stripped.split("\n", 1)[1] if "\n" in stripped else ""
        stripped = stripped.rsplit("```", 1)[0]
    return stripped.strip()


async def generate_json(
    parts: Sequence[str | AiImage], *, temperature: float = 0.0, operation: str = "generate"
) -> str:
    """送出一次請求，回傳模型的原始 JSON 文字；失敗一律 `AiUpstreamError`。"""
    if active_provider() == "cloudflare":
        return await _cloudflare(parts, temperature=temperature, operation=operation)
    return await _gemini(parts, temperature=temperature, operation=operation)


async def _gemini(parts: Sequence[str | AiImage], *, temperature: float, operation: str) -> str:
    try:
        from google import genai
        from google.genai import types as genai_types
    except ImportError as exc:
        raise AiUpstreamError(f"AI SDK not installed: {exc}") from exc

    settings = get_settings()
    client = genai.Client(api_key=settings.gemini_api_key)
    contents: list[Any] = []
    for part in parts:
        if isinstance(part, AiImage):
            image = await asyncio.to_thread(normalize_image, part.data, _GEMINI_MAX_SIDE)
            contents.append(genai_types.Part.from_bytes(data=image.data, mime_type=image.mime_type))
        else:
            contents.append(part)
    try:
        # SDK 的同步呼叫會卡住整個事件迴圈：辨識期間其他人的請求都得等，所以放到執行緒。
        result = await asyncio.to_thread(
            client.models.generate_content,
            model=settings.gemini_model,
            contents=contents[0] if len(contents) == 1 else contents,
            config=genai_types.GenerateContentConfig(
                response_mime_type="application/json",
                temperature=temperature,
            ),
        )
    except Exception as exc:
        logger.warning("gemini %s call failed", operation, exc_info=True)
        raise AiUpstreamError(f"upstream AI error: {exc}") from exc
    return result.text or ""


async def _cloudflare(parts: Sequence[str | AiImage], *, temperature: float, operation: str) -> str:
    settings = get_settings()
    content: list[dict[str, Any]] = []
    for part in parts:
        if isinstance(part, AiImage):
            image = await asyncio.to_thread(normalize_image, part.data)
            encoded = base64.b64encode(image.data).decode("ascii")
            content.append(
                {"type": "image_url", "image_url": {"url": f"data:{image.mime_type};base64,{encoded}"}}
            )
        else:
            content.append({"type": "text", "text": part})

    url = _CLOUDFLARE_URL.format(
        account=settings.cloudflare_ai_account_id, model=settings.cloudflare_ai_model
    )
    body = {
        "messages": [{"role": "user", "content": content}],
        "max_tokens": _MAX_TOKENS,
        "temperature": temperature,
        # 思考過程會吃掉輸出額度（曾因此回空字串），這些任務也用不到。
        "chat_template_kwargs": {"enable_thinking": False},
    }
    try:
        async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
            response = await client.post(
                url, json=body, headers={"Authorization": f"Bearer {settings.cloudflare_ai_api_token}"}
            )
    except httpx.HTTPError as exc:
        logger.warning("cloudflare %s call failed: %s", operation, type(exc).__name__)
        raise AiUpstreamError(f"upstream AI error: {type(exc).__name__}") from exc
    if response.status_code != 200:
        # 回應內容只進記錄檔；狀態碼就足以分辨權杖錯誤（401／403）與免費額度用完（429）。
        logger.warning(
            "cloudflare %s call failed: HTTP %s %s", operation, response.status_code, response.text[:300]
        )
        raise AiUpstreamError(f"upstream AI error: HTTP {response.status_code}")
    return _strip_fences(_cloudflare_text(response))


def _cloudflare_text(response: httpx.Response) -> str:
    """不同模型的回應形狀不同：`result.response` 或 OpenAI 相容的 `choices`。"""
    try:
        result = response.json()["result"]
        value = result.get("response")
        if value is None:
            value = result["choices"][0]["message"]["content"]
    except (ValueError, KeyError, IndexError, TypeError, AttributeError) as exc:
        raise AiUpstreamError("unexpected AI response") from exc
    if isinstance(value, (dict, list)):
        # Workers AI 看到合法 JSON 時可能已經先解析好。
        return json.dumps(value, ensure_ascii=False)
    return str(value or "")
