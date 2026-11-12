"""Per-start service credentials, one per allowed caller (FR-044; ADR-0007, ADR-0014).

At every start the engine writes a new random token for each caller to `<dir>/<caller>/token` on a
volume. Each caller mounts only its own subdirectory (read-only) and sends the token as
`Authorization: Bearer <token>`. Nothing is committed, configured or logged, and a token from an
earlier start stops working because the file is replaced. The caller's name, never its token, is
logged with each request.
"""

import base64
import hmac
import os
import re
import secrets
import tempfile
import time
from pathlib import Path

TOKEN_BYTES = 32  # 256 bits; base64url without padding is 43 characters
_BEARER = "Bearer "
_CALLER = re.compile(r"[a-z-]{1,32}")
DEFAULT_CALLERS = ("gateway", "orchestrator")


def parse_callers(value: str | None) -> tuple[str, ...]:
    """`SF_SERVICE_CALLERS` ("gateway,orchestrator"); the default when unset or empty."""
    if not value or not value.strip():
        return DEFAULT_CALLERS
    return tuple(part.strip() for part in value.split(",") if part.strip())


def write_tokens(token_file: Path, callers: tuple[str, ...]) -> dict[str, str]:
    """Writes a fresh token for each caller to `<dir of token_file>/<caller>/<name>`."""
    if not callers or len(set(callers)) != len(callers):
        raise ValueError("callers must be a non-empty list without repeats")
    if not all(_CALLER.fullmatch(caller) for caller in callers):
        raise ValueError("caller names are lowercase letters and hyphens")
    return {caller: write_token(token_file.parent / caller / token_file.name) for caller in callers}


def write_token(path: Path) -> str:
    """Writes a fresh token to `path` atomically (mode 0440) and returns it."""
    token = base64.urlsafe_b64encode(secrets.token_bytes(TOKEN_BYTES)).rstrip(b"=").decode("ascii")
    path.parent.mkdir(parents=True, exist_ok=True)
    previous_umask = os.umask(0o337)
    try:
        # A temporary file in the same directory, then a rename: readers never see a partial
        # token, and the rename replaces the previous start's token in one step.
        fd, temp_name = tempfile.mkstemp(prefix=".token-", dir=path.parent)
    finally:
        os.umask(previous_umask)
    try:
        with os.fdopen(fd, "w", encoding="ascii") as handle:
            handle.write(token)
        os.chmod(temp_name, 0o440)
        if os.name == "nt":
            _replace_on_windows(temp_name, path)
        else:
            os.replace(temp_name, path)
    except BaseException:
        if os.name == "nt" and Path(temp_name).exists():
            os.chmod(temp_name, 0o600)
        Path(temp_name).unlink(missing_ok=True)
        raise
    return token


def _replace_on_windows(temp_name: str, path: Path) -> None:
    """Development on Windows only; the container (Linux) never takes this path.

    Windows refuses to replace a read-only file (POSIX checks only the directory), and a file
    scanner can hold a just-written file for a moment ("Access is denied"), so retry briefly.
    """
    for attempt in range(20):
        try:
            if path.exists():
                os.chmod(path, 0o600)
            os.replace(temp_name, path)
            return
        except PermissionError:
            if attempt == 19:
                raise
            time.sleep(0.05)


class TokenVerifier:
    """Checks `Authorization` headers against this start's tokens in constant time.

    Built from one token (named "gateway") or a caller → token mapping; `verify` returns the
    caller's name, or None.
    """

    def __init__(self, tokens: str | dict[str, str]) -> None:
        mapping = {"gateway": tokens} if isinstance(tokens, str) else tokens
        self._expected = {caller: token.encode("ascii") for caller, token in mapping.items()}

    def verify(self, authorization: str | None) -> str | None:
        if not authorization or not authorization.startswith(_BEARER):
            return None
        presented = authorization[len(_BEARER) :].encode("utf-8", "surrogatepass")
        match: str | None = None
        # compare_digest takes time independent of where the values differ; every caller's token
        # is compared, so the time doesn't depend on which one matched either.
        for caller, expected in self._expected.items():
            if hmac.compare_digest(presented, expected):
                match = caller
        return match
