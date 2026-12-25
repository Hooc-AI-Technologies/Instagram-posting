from pathlib import Path
from pydantic_settings import BaseSettings

BASE_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = BASE_DIR / "data"
MEDIA_DIR = DATA_DIR / "media"
SESSIONS_DIR = DATA_DIR / "sessions"
SECRET_KEY_FILE = DATA_DIR / ".secret_key"

DATA_DIR.mkdir(parents=True, exist_ok=True)
MEDIA_DIR.mkdir(parents=True, exist_ok=True)
SESSIONS_DIR.mkdir(parents=True, exist_ok=True)


class Settings(BaseSettings):
    APP_ENCRYPTION_KEY: str = ""
    OPENAI_API_KEY: str = ""
    GEMINI_API_KEY: str = ""
    CRON_GENERATOR_MINUTES: int = 5
    CRON_PUBLISHER_MINUTES: int = 1
    CORS_ORIGINS: str = "*"
    MONGODB_URI: str = "mongodb://localhost:27017/ig_posting"
    MONGODB_DB: str = "ig_posting"
    FIREBASE_CREDENTIALS_PATH: str = str(DATA_DIR / "firebase-service-account.json")
    SUPER_ADMIN_EMAIL: str = ""
    AWS_ACCESS_KEY_ID: str = ""
    AWS_SECRET_ACCESS_KEY: str = ""
    AWS_REGION: str = "ap-south-1"
    S3_BUCKET_NAME: str = ""
    S3_PREFIX: str = "igposting"
    FALLBACK_MEDIA_ORIGIN: str = ""

    class Config:
        env_file = str(BASE_DIR / ".env")
        extra = "ignore"


settings = Settings()
