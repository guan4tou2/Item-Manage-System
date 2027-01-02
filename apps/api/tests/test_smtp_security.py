"""SMTP 連線加密可選：STARTTLS（587）或隱含 TLS（465），兩者都驗證憑證。"""
import pytest
from pydantic import ValidationError

from app.config import Settings
from app.services import external_notifications as ext


class _Settings:
    smtp_host = "smtp.test"
    smtp_from = "no-reply@test.io"
    smtp_user = "user"
    smtp_password = "secret"
    smtp_port = 587
    smtp_security = "auto"


async def _config(monkeypatch, **overrides) -> dict:
    captured: dict = {}

    class FakeFastMail:
        def __init__(self, conf):
            pass

        async def send_message(self, message):
            captured["sent"] = True

    class FakeConnectionConfig:
        def __init__(self, **kwargs):
            captured.update(kwargs)

    settings = _Settings()
    for key, value in overrides.items():
        setattr(settings, key, value)
    monkeypatch.setattr(ext, "get_settings", lambda: settings)
    monkeypatch.setattr("fastapi_mail.FastMail", FakeFastMail)
    monkeypatch.setattr("fastapi_mail.ConnectionConfig", FakeConnectionConfig)
    assert await ext.deliver_email("u@t.io", "主旨", "內容") is True
    assert captured["sent"] is True
    return captured


@pytest.mark.parametrize(("security", "port", "starttls", "ssl_tls"), [
    ("auto", 587, True, False),   # 既有設定：行為不變
    ("auto", 25, True, False),
    ("auto", 2525, True, False),
    ("auto", 465, False, True),   # Cloudflare smtp.mx.cloudflare.net:465 只收隱含 TLS
    ("ssl", 465, False, True),
    ("ssl", 2465, False, True),   # 非標準連接埠也能指定隱含 TLS
    ("starttls", 587, True, False),
    ("starttls", 465, True, False),  # 明確指定優先於連接埠
])
async def test_connection_flags(monkeypatch, security, port, starttls, ssl_tls):
    config = await _config(monkeypatch, smtp_security=security, smtp_port=port)
    assert (config["MAIL_STARTTLS"], config["MAIL_SSL_TLS"]) == (starttls, ssl_tls)
    assert config["MAIL_PORT"] == port
    # 不論哪一種都驗證伺服器憑證，也不會兩種同時開或同時關（不會退回明文）。
    assert config["VALIDATE_CERTS"] is True
    assert config["MAIL_STARTTLS"] != config["MAIL_SSL_TLS"]


async def test_settings_without_the_new_field_keep_starttls(monkeypatch):
    class Legacy:
        smtp_host, smtp_from, smtp_user, smtp_password, smtp_port = "smtp.test", "a@t.io", "", "", 587

    captured: dict = {}
    monkeypatch.setattr(ext, "get_settings", lambda: Legacy())
    monkeypatch.setattr("fastapi_mail.FastMail", type("F", (), {
        "__init__": lambda self, conf: None, "send_message": lambda self, message: _noop(),
    }))
    monkeypatch.setattr("fastapi_mail.ConnectionConfig", lambda **kwargs: captured.update(kwargs))
    assert await ext.deliver_email("u@t.io", "s", "b") is True
    assert (captured["MAIL_STARTTLS"], captured["MAIL_SSL_TLS"]) == (True, False)


async def _noop():
    return None


def test_setting_default_and_validation(monkeypatch):
    monkeypatch.delenv("SMTP_SECURITY", raising=False)
    assert Settings(_env_file=None).smtp_security == "auto"
    monkeypatch.setenv("SMTP_SECURITY", "ssl")
    assert Settings(_env_file=None).smtp_security == "ssl"
    monkeypatch.setenv("SMTP_SECURITY", "none")
    with pytest.raises(ValidationError):
        Settings(_env_file=None)


def test_real_connection_config_accepts_both_modes():
    from fastapi_mail import ConnectionConfig

    for port, security in ((587, "auto"), (465, "auto")):
        starttls, ssl_tls = ext.smtp_tls_flags(security, port)
        conf = ConnectionConfig(
            MAIL_USERNAME="u", MAIL_PASSWORD="p", MAIL_FROM="a@t.io", MAIL_PORT=port, MAIL_SERVER="smtp.test",
            MAIL_STARTTLS=starttls, MAIL_SSL_TLS=ssl_tls, USE_CREDENTIALS=True, VALIDATE_CERTS=True,
        )
        assert (conf.MAIL_STARTTLS, conf.MAIL_SSL_TLS) == (port != 465, port == 465)
