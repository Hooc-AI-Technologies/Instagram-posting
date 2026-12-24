from cryptography.fernet import Fernet
from app.config import SECRET_KEY_FILE, settings


def _get_fernet() -> Fernet:
    key = settings.APP_ENCRYPTION_KEY.strip()
    if not key:
        if SECRET_KEY_FILE.exists():
            key = SECRET_KEY_FILE.read_text(encoding="utf-8").strip()
        else:
            key = Fernet.generate_key().decode("utf-8")
            SECRET_KEY_FILE.write_text(key, encoding="utf-8")
    return Fernet(key.encode("utf-8"))


def encrypt_text(plain: str) -> str:
    if not plain:
        return ""
    return _get_fernet().encrypt(plain.encode("utf-8")).decode("utf-8")


def decrypt_text(token: str) -> str:
    if not token:
        return ""
    return _get_fernet().decrypt(token.encode("utf-8")).decode("utf-8")
