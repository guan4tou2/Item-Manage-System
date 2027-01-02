"""RO-06：上傳被拒時回 JSON、帶穩定代碼與設定的上限；送錯格式到任何端點都不是 500。"""
import pytest

from app.config import get_settings
from tests import test_items_routes

auth_headers = test_items_routes.auth_headers

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF" + bytes(range(256))


@pytest.fixture
def media(tmp_path, monkeypatch):
    monkeypatch.setattr(get_settings(), "media_dir", str(tmp_path))
    return tmp_path


async def test_oversized_photo_reports_the_configured_limit(client, auth_headers, media, monkeypatch):
    monkeypatch.setattr(get_settings(), "max_image_bytes", 1024)
    too_big = await client.post(
        "/api/images", headers=auth_headers, files={"file": ("photo.jpg", JPEG + b"\x00" * 2000, "image/jpeg")},
    )
    assert too_big.status_code == 413
    assert too_big.headers["content-type"].startswith("application/json")
    assert too_big.json() == {"detail": {"code": "file_too_large", "max_bytes": 1024}}
    assert list(media.rglob("*.jpg")) == []

    ok = await client.post("/api/images", headers=auth_headers, files={"file": ("photo.png", PNG, "image/png")})
    assert ok.status_code == 201, ok.text


async def test_default_limit_is_ten_megabytes(client, auth_headers, media):
    response = await client.post(
        "/api/images", headers=auth_headers,
        files={"file": ("photo.jpg", b"\xff\xd8" + b"\x00" * (10 * 1024 * 1024), "image/jpeg")},
    )
    assert response.status_code == 413
    assert response.json()["detail"] == {"code": "file_too_large", "max_bytes": 10 * 1024 * 1024}


async def test_wrong_type_lists_what_is_accepted(client, auth_headers, media):
    pdf = await client.post(
        "/api/images", headers=auth_headers, files={"file": ("a.pdf", b"%PDF-1.4", "application/pdf")},
    )
    assert pdf.status_code == 415
    assert pdf.json() == {"detail": {
        "code": "unsupported_media_type", "received": "application/pdf",
        "allowed": ["image/gif", "image/jpeg", "image/png", "image/webp"],
    }}
    empty = await client.post("/api/images", headers=auth_headers, files={"file": ("a.png", b"", "image/png")})
    assert empty.status_code == 400 and empty.json() == {"detail": {"code": "empty_file"}}

    # 文件附件另外接受 PDF；內容不是 PDF 一樣拒絕。
    fake = await client.post(
        "/api/living/attachments", headers=auth_headers, files={"file": ("a.pdf", b"not a pdf", "application/pdf")},
    )
    assert fake.status_code == 415
    assert fake.json()["detail"]["code"] == "unsupported_media_type"
    assert "application/pdf" in fake.json()["detail"]["allowed"]


@pytest.mark.parametrize("path", [
    "/api/ai/drafts", "/api/ai/receipts", "/api/items", "/api/locations", "/api/lists",
])
async def test_binary_body_on_a_json_endpoint_is_422_not_500(client, auth_headers, path):
    """把照片直接（或用 multipart）送到只收 JSON 的端點：以前在回報錯誤時就當掉了。"""
    as_file = await client.post(path, headers=auth_headers, files={"file": ("photo.jpg", JPEG, "image/jpeg")})
    raw = await client.post(path, headers={**auth_headers, "Content-Type": "image/jpeg"}, content=JPEG)
    bare = await client.post(path, headers=auth_headers, content=JPEG)
    for response in (as_file, raw, bare):
        assert response.status_code == 422, response.text
        detail = response.json()["detail"]
        assert isinstance(detail, list) and detail[0]["loc"][0] == "body"
        assert "bytes>" in str(detail[0]["input"])


async def test_validation_errors_keep_their_usual_shape(client, auth_headers):
    response = await client.post("/api/items", headers=auth_headers, json={"name": "x", "quantity": -1})
    assert response.status_code == 422
    (error,) = response.json()["detail"]
    assert error["loc"] == ["body", "quantity"] and error["type"] == "greater_than_equal"
    assert error["input"] == -1 and error["ctx"] == {"ge": 0}


async def test_multipart_with_the_wrong_parts_is_4xx(client, auth_headers, media):
    cases = [
        dict(url="/api/images", data={"file": "not a file"}),
        dict(url="/api/images", files={"photo": ("a.png", PNG, "image/png")}),
        dict(url="/api/images", json={"file": "x"}),
        dict(url="/api/images", content=b"garbage", headers={"Content-Type": "multipart/form-data; boundary=x"}),
        dict(url="/api/images", content=b"garbage", headers={"Content-Type": "multipart/form-data"}),
        dict(url="/api/living/attachments", content=JPEG, headers={"Content-Type": "image/jpeg"}),
        dict(url="/api/items/bulk-import", content=JPEG, headers={"Content-Type": "text/csv"}),
        dict(url="/api/backup/import", files={"file": ("b.json", b"{}", "application/json"),
                                               "mode": ("m.bin", JPEG, "image/jpeg")}),
        dict(url="/api/backup/import", files={"file": ("b.json", JPEG, "application/json")}),
    ]
    for case in cases:
        url = case.pop("url")
        headers = {**auth_headers, **case.pop("headers", {})}
        response = await client.post(url, headers=headers, **case)
        assert 400 <= response.status_code < 500, (url, case, response.status_code, response.text)
        assert response.headers["content-type"].startswith("application/json")


async def test_csv_upload_errors_have_codes(client, auth_headers):
    url = "/api/items/bulk-import"
    wrong = await client.post(url, headers=auth_headers, files={"file": ("a.png", PNG, "image/png")})
    assert wrong.status_code == 415
    assert wrong.json()["detail"] == {
        "code": "unsupported_media_type", "received": "image/png", "allowed": ["text/csv"],
    }
    empty = await client.post(url, headers=auth_headers, files={"file": ("a.csv", b"", "text/csv")})
    assert empty.status_code == 400 and empty.json()["detail"] == {"code": "empty_file"}
    big = await client.post(
        url, headers=auth_headers, files={"file": ("a.csv", b"name\n" + b"x\n" * (3 * 1024 * 1024), "text/csv")},
    )
    assert big.status_code == 413
    assert big.json()["detail"] == {"code": "file_too_large", "max_bytes": 5 * 1024 * 1024}
