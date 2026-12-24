from datetime import datetime, timezone
from pymongo.database import Database
from app.config import settings
from app.crypto import decrypt_text, encrypt_text


def get_secret_config(db: Database, key: str) -> str:
    row = db.app_config.find_one({"_id": key})
    if row and row.get("value_enc"):
        try:
            return decrypt_text(row["value_enc"])
        except Exception:
            return ""
    if key == "openai_api_key":
        return settings.OPENAI_API_KEY
    if key == "gemini_api_key":
        return settings.GEMINI_API_KEY
    return ""


def set_secret_config(db: Database, key: str, value: str) -> None:
    enc = encrypt_text(value.strip()) if value.strip() else ""
    db.app_config.update_one(
        {"_id": key},
        {"$set": {"value_enc": enc, "updated_at": datetime.now(timezone.utc)}},
        upsert=True,
    )


def get_project_ai_key(project: dict, provider: str) -> str:
    field = "openai_api_key_enc" if provider == "openai" else "gemini_api_key_enc"
    enc = project.get(field, "")
    if enc:
        try:
            val = decrypt_text(enc)
            if val:
                return val
        except Exception:
            pass
    return settings.OPENAI_API_KEY if provider == "openai" else settings.GEMINI_API_KEY
