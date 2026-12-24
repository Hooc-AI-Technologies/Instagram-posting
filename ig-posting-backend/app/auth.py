import base64
import hashlib
import hmac
import json
import time
from typing import List, Optional

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token
from pymongo.database import Database

from app.config import DATA_DIR, settings
from app.database import get_db

JWT_SECRET_FILE = DATA_DIR / ".jwt_secret"

security = HTTPBearer(auto_error=False)

ROLE_SUPER_ADMIN = "super_admin"
ROLE_ADMIN = "admin"
ROLE_POSTER = "poster"

FIREBASE_PROJECT_ID = "instagram-posting-194c8"
FIREBASE_PROJECT_ID = "instagram-posting-194c8"


def verify_firebase_id_token(token: str) -> dict:
    try:
        decoded = google_id_token.verify_firebase_token(
            token,
            google_requests.Request(),
            audience=FIREBASE_PROJECT_ID,
        )
        return decoded
    except Exception as exc:
        raise HTTPException(status_code=401, detail=f"Invalid Google/Firebase token: {exc}")



def verify_firebase_id_token(token: str) -> dict:
    try:
        decoded = google_id_token.verify_firebase_token(
            token,
            google_requests.Request(),
            audience=FIREBASE_PROJECT_ID,
        )
        return decoded
    except Exception as exc:
        raise HTTPException(status_code=401, detail=f"Invalid Google/Firebase token: {exc}")


def _signing_secret() -> bytes:
    if settings.APP_ENCRYPTION_KEY.strip():
        return settings.APP_ENCRYPTION_KEY.strip().encode("utf-8")
    if JWT_SECRET_FILE.exists():
        return JWT_SECRET_FILE.read_text(encoding="utf-8").strip().encode("utf-8")
    import secrets
    secret = secrets.token_hex(32)
    JWT_SECRET_FILE.write_text(secret, encoding="utf-8")
    return secret.encode("utf-8")


def create_access_token(user_id: int, role: str, ttl_seconds: int = 86400 * 7) -> str:
    payload = {"sub": user_id, "role": role, "exp": int(time.time()) + ttl_seconds}
    raw = base64.urlsafe_b64encode(json.dumps(payload).encode("utf-8")).decode("utf-8")
    sig = hmac.new(_signing_secret(), raw.encode("utf-8"), hashlib.sha256).hexdigest()
    return f"{raw}.{sig}"


def decode_access_token(token: str) -> Optional[dict]:
    try:
        raw, sig = token.split(".", 1)
        expected = hmac.new(_signing_secret(), raw.encode("utf-8"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return None
        payload = json.loads(base64.urlsafe_b64decode(raw.encode("utf-8")).decode("utf-8"))
        if payload.get("exp", 0) < time.time():
            return None
        return payload
    except Exception:
        return None


def get_current_user(
    creds: Optional[HTTPAuthorizationCredentials] = Depends(security),
    db: Database = Depends(get_db),
) -> dict:
    if not creds or not creds.credentials:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    payload = decode_access_token(creds.credentials)
    if not payload:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired token")
    user = db.users.find_one({"id": payload["sub"], "is_active": True})
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="User not found or inactive")
    return user


def require_roles(*allowed_roles: str):
    def _checker(user: dict = Depends(get_current_user)) -> dict:
        if user.get("role") not in allowed_roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Requires role: {', '.join(allowed_roles)}",
            )
        return user

    return _checker


def ensure_project_access(user: dict, project_id: int) -> None:
    if user.get("role") in (ROLE_SUPER_ADMIN, ROLE_ADMIN):
        return
    if user.get("all_projects", True):
        return
    assigned: List[int] = user.get("assigned_project_ids", [])
    if project_id not in assigned:
        raise HTTPException(status_code=403, detail="You are not assigned to this project.")
