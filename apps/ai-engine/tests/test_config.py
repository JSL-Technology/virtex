"""How the engine reaches its database: over a checked connection wherever an authority is given."""

from pathlib import Path

import pytest

from virtex_ai_engine import config

PEM = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n"


@pytest.fixture(autouse=True)
def _no_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("DB_SSL_CA", "AI_ENGINE_DB_SSLMODE"):
        monkeypatch.delenv(name, raising=False)


def test_checks_nothing_when_no_authority_is_given() -> None:
    settings = config.load()
    assert settings.db_sslmode == "prefer"
    assert "sslrootcert" not in settings.dsn


def test_checks_the_server_against_the_authority_given_as_text(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DB_SSL_CA", PEM)
    settings = config.load()
    assert settings.db_sslrootcert is not None
    assert Path(settings.db_sslrootcert).read_text() == PEM
    assert f"sslmode=verify-full sslrootcert={settings.db_sslrootcert} " in settings.dsn


def test_checks_the_server_against_the_authority_in_a_file(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DB_SSL_CA", "/etc/ssl/db.pem")
    assert "sslmode=verify-full sslrootcert=/etc/ssl/db.pem " in config.load().dsn


def test_leaves_the_mode_to_whoever_sets_it(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DB_SSL_CA", "/etc/ssl/db.pem")
    monkeypatch.setenv("AI_ENGINE_DB_SSLMODE", "require")
    assert config.load().db_sslmode == "require"
