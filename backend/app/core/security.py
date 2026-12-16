"""Request authentication: verify a bearer JWT from any OIDC issuer (Supabase Auth by default).

The frontend already holds a Supabase access token; the backend only verifies it, so there is one user store.
"""

from dataclasses import dataclass
from functools import lru_cache

import jwt
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import Settings, get_settings

_bearer = HTTPBearer(auto_error=False)
_ASYMMETRIC_ALGS = ["RS256", "ES256", "EdDSA"]


@dataclass(frozen=True)
class CurrentUser:
    id: str
    email: str | None = None


@lru_cache(maxsize=4)
def _jwks_client(url: str) -> jwt.PyJWKClient:
    # Caches signing keys in-process; refetches on unknown `kid` (key rotation).
    return jwt.PyJWKClient(url, cache_keys=True, lifespan=3600, timeout=5)


def decode_token(token: str, settings: Settings) -> dict:
    options = {"require": ["exp", "sub"]}
    common = {"audience": settings.auth_audience, "options": options, "leeway": 30}
    if settings.auth_issuer:
        common["issuer"] = settings.auth_issuer
    header = jwt.get_unverified_header(token)
    alg = header.get("alg", "")
    if alg == "HS256":
        if not settings.auth_jwt_secret:
            raise jwt.InvalidTokenError("HS256 tokens are not accepted (no shared secret configured)")
        return jwt.decode(token, settings.auth_jwt_secret, algorithms=["HS256"], **common)
    if alg not in _ASYMMETRIC_ALGS or not settings.auth_jwks_url:
        raise jwt.InvalidTokenError(f"Unsupported token algorithm: {alg}")
    key = _jwks_client(settings.auth_jwks_url).get_signing_key_from_jwt(token)
    return jwt.decode(token, key.key, algorithms=[alg], **common)


def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(_bearer),
    settings: Settings = Depends(get_settings),
) -> CurrentUser:
    if settings.auth_mode == "disabled":
        return CurrentUser(id=settings.auth_dev_user_id, email="dev@local")
    if creds is None or creds.scheme.lower() != "bearer":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Missing bearer token",
                            headers={"WWW-Authenticate": "Bearer"})
    try:
        claims = decode_token(creds.credentials, settings)
    except (jwt.PyJWTError, jwt.PyJWKClientError) as exc:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid or expired token",
                            headers={"WWW-Authenticate": "Bearer"}) from exc
    if claims.get("role") == "anon":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Sign-in required")
    return CurrentUser(id=str(claims["sub"]), email=claims.get("email"))
