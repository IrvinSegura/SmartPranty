"""Password hashing and session tokens, built on the standard library (no extra dependencies)."""

import base64
import hashlib
import hmac
import secrets
import threading

from app.core.config import settings

# scrypt cost parameters (OWASP minimum for interactive logins). Stored with each hash so they can be raised later.
_SCRYPT_N = 2**14
_SCRYPT_R = 8
_SCRYPT_P = 1
_KEY_BYTES = 32


def _b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")


# A burst of sign-ins must not exhaust memory or starve the other endpoints of CPU.
_hash_slots = threading.BoundedSemaphore(max(1, settings.max_concurrent_password_hashes))


def _scrypt(password: str, salt: bytes, n: int, r: int, p: int) -> bytes:
    with _hash_slots:
        return hashlib.scrypt(password.encode("utf-8"), salt=salt, n=n, r=r, p=p, dklen=_KEY_BYTES)


def hash_password(password: str) -> str:
    """Returns "scrypt$n$r$p$salt$hash" so verification needs nothing but the stored string."""
    salt = secrets.token_bytes(16)
    digest = _scrypt(password, salt, _SCRYPT_N, _SCRYPT_R, _SCRYPT_P)
    return f"scrypt${_SCRYPT_N}${_SCRYPT_R}${_SCRYPT_P}${_b64(salt)}${_b64(digest)}"


def verify_password(password: str, stored: str) -> bool:
    try:
        scheme, n, r, p, salt, digest = stored.split("$")
        if scheme != "scrypt":
            return False
        actual = _scrypt(password, base64.b64decode(salt), int(n), int(r), int(p))
    except ValueError:
        return False
    return hmac.compare_digest(actual, base64.b64decode(digest))


# Verified when the email does not exist, so a failed login takes the same time either way.
DUMMY_PASSWORD_HASH = hash_password(secrets.token_urlsafe(16))


def new_session_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    """Only the SHA-256 of a token is stored: a leaked database row cannot be replayed as a session."""
    return hashlib.sha256(token.encode("ascii", errors="ignore")).hexdigest()
