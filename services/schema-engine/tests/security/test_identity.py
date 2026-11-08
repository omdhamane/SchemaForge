"""Per-start service identity (T026, FR-044, Constitution IV.1; ADR-0007).

The engine writes a fresh token at every start; only requests carrying it reach /api/v1/*.
"""

import logging
import os
import re
import stat
from pathlib import Path

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from schema_engine.api.app import Settings, create_app
from schema_engine.api.auth import require_service_identity
from schema_engine.identity import TokenVerifier, write_token

TOKEN_SHAPE = re.compile(r"[A-Za-z0-9_-]{43}")


class TestWriteToken:
    def test_writes_43_base64url_characters(self, tmp_path: Path) -> None:
        path = tmp_path / "token"
        token = write_token(path)
        assert TOKEN_SHAPE.fullmatch(token)
        assert path.read_text(encoding="ascii") == token

    def test_each_start_writes_a_different_token(self, tmp_path: Path) -> None:
        path = tmp_path / "token"
        tokens = {write_token(path) for _ in range(20)}
        assert len(tokens) == 20
        assert path.read_text(encoding="ascii") in tokens

    def test_replaces_atomically_and_leaves_no_temporary_files(self, tmp_path: Path) -> None:
        path = tmp_path / "token"
        write_token(path)
        write_token(path)
        assert sorted(p.name for p in tmp_path.iterdir()) == ["token"]

    @pytest.mark.skipif(os.name == "nt", reason="POSIX permission bits")
    def test_file_mode_is_0440(self, tmp_path: Path) -> None:
        path = tmp_path / "token"
        write_token(path)
        assert stat.S_IMODE(path.stat().st_mode) == 0o440


class TestTokenVerifier:
    def test_accepts_only_the_exact_bearer_token(self) -> None:
        verifier = TokenVerifier("a" * 43)
        assert verifier.verify("Bearer " + "a" * 43)
        for header in [
            None,
            "",
            "Bearer",
            "Bearer ",
            "bearer " + "a" * 43,
            "a" * 43,
            "Bearer " + "a" * 42,
            "Bearer " + "a" * 43 + " ",
            "Basic xyz",
            "Bearer " + "b" * 43,
        ]:
            assert not verifier.verify(header), header

    def test_uses_a_constant_time_comparison(self, monkeypatch: pytest.MonkeyPatch) -> None:
        calls: list[tuple[bytes, bytes]] = []
        import hmac

        real = hmac.compare_digest

        def spy(a: bytes, b: bytes) -> bool:
            calls.append((a, b))
            return real(a, b)

        monkeypatch.setattr("schema_engine.identity.hmac.compare_digest", spy)
        TokenVerifier("x" * 43).verify("Bearer " + "y" * 43)
        assert calls


def _guarded_app(token_file: Path) -> FastAPI:
    app = create_app(Settings(identity_file=token_file))

    @app.post("/api/v1/_probe", dependencies=[Depends(require_service_identity)])
    def probe() -> dict[str, bool]:
        return {"ok": True}

    return app


class TestAuthDependency:
    def test_rejects_missing_malformed_and_wrong_tokens_identically(self, tmp_path: Path) -> None:
        token_file = tmp_path / "token"
        with TestClient(_guarded_app(token_file)) as client:
            token = token_file.read_text(encoding="ascii")
            bodies = []
            for headers in [
                {},
                {"Authorization": "Bearer"},
                {"Authorization": "Bearer " + "z" * 43},
            ]:
                response = client.post("/api/v1/_probe", headers=headers)
                assert response.status_code == 401
                body = response.json()
                bodies.append({k: v for k, v in body.items() if k != "correlationId"})
            assert bodies[0] == bodies[1] == bodies[2]
            assert bodies[0]["code"] == "UNAUTHENTICATED"
            ok = client.post("/api/v1/_probe", headers={"Authorization": f"Bearer {token}"})
            assert ok.status_code == 200

    def test_token_from_an_earlier_start_is_rejected(self, tmp_path: Path) -> None:
        token_file = tmp_path / "token"
        with TestClient(_guarded_app(token_file)):
            old = token_file.read_text(encoding="ascii")
        with TestClient(_guarded_app(token_file)) as client:
            response = client.post("/api/v1/_probe", headers={"Authorization": f"Bearer {old}"})
            assert response.status_code == 401

    def test_health_endpoints_need_no_token(self, tmp_path: Path) -> None:
        with TestClient(_guarded_app(tmp_path / "token")) as client:
            assert client.get("/health/live").status_code == 200
            assert client.get("/health/ready").status_code == 200

    def test_token_never_appears_in_logs(
        self, tmp_path: Path, caplog: pytest.LogCaptureFixture
    ) -> None:
        token_file = tmp_path / "token"
        caplog.set_level(logging.DEBUG)
        with TestClient(_guarded_app(token_file)) as client:
            token = token_file.read_text(encoding="ascii")
            client.post("/api/v1/_probe", headers={"Authorization": f"Bearer {token}"})
            client.post("/api/v1/_probe", headers={"Authorization": f"Bearer {token}x"})
        assert token not in caplog.text
        assert "Authorization" not in caplog.text
