"""AI 供應商層：選擇規則、Cloudflare 請求內容、回應形狀與錯誤處理。"""
from __future__ import annotations

import base64
import io
import json
from unittest.mock import MagicMock

import httpx
import pytest
from PIL import Image as PilImage

from app.config import Settings, get_settings
from app.services import ai_provider
from app.services.ai_mode import active_provider, ai_enabled
from app.services.ai_provider import AiImage, AiUpstreamError, generate_json, normalize_image

_CF = {"cloudflare_ai_account_id": "acct", "cloudflare_ai_api_token": "secret-token"}


@pytest.mark.parametrize(
    ("values", "expected"),
    [
        ({}, None),
        ({"gemini_api_key": "k"}, "gemini"),
        (_CF, "cloudflare"),
        ({"gemini_api_key": "k", **_CF}, "gemini"),
        ({"gemini_api_key": "k", **_CF, "ai_provider": "cloudflare"}, "cloudflare"),
        # 指定的那一家沒設好時停用 AI，不改送到另一家
        ({"gemini_api_key": "k", "ai_provider": "cloudflare"}, None),
        ({"cloudflare_ai_api_token": "only-token"}, None),
    ],
)
def test_provider_choice(values, expected):
    settings = Settings(_env_file=None, environment="dev", **values)
    assert active_provider(settings) == expected
    assert ai_enabled(settings) is (expected is not None)


@pytest.fixture
def cloudflare(monkeypatch):
    """設定成 Cloudflare 並攔下對外請求；回傳 (requests, set_reply)。"""
    for key, value in (
        ("AI_PROVIDER", "cloudflare"),
        ("CLOUDFLARE_AI_ACCOUNT_ID", "acct"),
        ("CLOUDFLARE_AI_API_TOKEN", "secret-token"),
    ):
        monkeypatch.setenv(key, value)
    get_settings.cache_clear()
    requests: list[httpx.Request] = []
    reply: dict = {"value": httpx.Response(200, json={"result": {"response": "{}"}})}

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if isinstance(reply["value"], Exception):
            raise reply["value"]
        return reply["value"]

    real = httpx.AsyncClient
    monkeypatch.setattr(
        ai_provider.httpx, "AsyncClient",
        lambda **kwargs: real(transport=httpx.MockTransport(handler), **kwargs),
    )
    yield requests, lambda value: reply.update(value=value)
    get_settings.cache_clear()


def _photo(size=(3000, 2000), orientation: int | None = None) -> bytes:
    image = PilImage.new("RGB", size, "white")
    exif = PilImage.Exif()
    if orientation:
        exif[0x0112] = orientation
        exif.get_ifd(0x8825)[1] = "N"  # GPS
    out = io.BytesIO()
    image.save(out, format="JPEG", exif=exif)
    return out.getvalue()


async def test_cloudflare_request_shape(cloudflare):
    requests, _ = cloudflare
    await generate_json(["提示", AiImage(_photo(), "image/jpeg")], temperature=0.2)
    request = requests[0]
    assert str(request.url) == (
        "https://api.cloudflare.com/client/v4/accounts/acct/ai/run/@cf/google/gemma-4-26b-a4b-it"
    )
    assert request.headers["authorization"] == "Bearer secret-token"
    body = json.loads(request.content)
    assert body["chat_template_kwargs"] == {"enable_thinking": False}
    assert body["temperature"] == 0.2
    text, image = body["messages"][0]["content"]
    assert text == {"type": "text", "text": "提示"}
    prefix, encoded = image["image_url"]["url"].split(",", 1)
    assert prefix == "data:image/jpeg;base64"
    with PilImage.open(io.BytesIO(base64.b64decode(encoded))) as sent:
        assert max(sent.size) == 1600


@pytest.mark.parametrize(
    "result",
    [
        {"response": '{"a": "中文"}'},
        {"response": {"a": "中文"}},
        {"response": '```json\n{"a": "中文"}\n```'},
        {"choices": [{"message": {"content": '{"a": "中文"}'}}]},
    ],
)
async def test_cloudflare_response_shapes(cloudflare, result):
    _, reply = cloudflare
    reply(httpx.Response(200, json={"result": result}))
    assert json.loads(await generate_json(["x"])) == {"a": "中文"}


@pytest.mark.parametrize(
    "value",
    [
        httpx.Response(401, json={"errors": [{"message": "bad secret-token"}]}),
        httpx.Response(429, text="quota"),
        httpx.Response(200, text="not json"),
        httpx.Response(200, json={"result": {}}),
        httpx.Response(200, json={"result": None}),
        httpx.ConnectTimeout("secret-token"),
    ],
)
async def test_cloudflare_failures_do_not_leak(cloudflare, value):
    _, reply = cloudflare
    reply(value)
    with pytest.raises(AiUpstreamError) as caught:
        await generate_json(["x"])
    assert "secret-token" not in str(caught.value)


def test_normalize_image_turns_upright_and_drops_exif():
    image = normalize_image(_photo((400, 200), orientation=6))
    with PilImage.open(io.BytesIO(image.data)) as result:
        assert result.size == (200, 400)
        assert not dict(result.getexif())


def test_normalize_image_rejects_broken_file():
    with pytest.raises(AiUpstreamError):
        normalize_image(b"not an image")


async def test_gemini_photo_has_no_location(monkeypatch):
    """手機照片的拍攝地點不能送出去；不論用哪一家。"""
    monkeypatch.setenv("AI_PROVIDER", "gemini")
    monkeypatch.setenv("GEMINI_API_KEY", "k")
    get_settings.cache_clear()
    client = MagicMock()
    client.models.generate_content.return_value.text = "{}"
    monkeypatch.setattr("google.genai.Client", lambda api_key: client)
    try:
        await generate_json(["提示", AiImage(_photo((400, 200), orientation=6), "image/jpeg")])
    finally:
        get_settings.cache_clear()

    prompt, photo = client.models.generate_content.call_args.kwargs["contents"]
    assert prompt == "提示"
    with PilImage.open(io.BytesIO(photo.inline_data.data)) as sent:
        assert sent.size == (200, 400)
        assert not dict(sent.getexif())
