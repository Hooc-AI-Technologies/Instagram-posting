from functools import lru_cache
from typing import Optional
import boto3
from app.config import settings


def s3_enabled() -> bool:
    return bool(
        settings.AWS_ACCESS_KEY_ID
        and settings.AWS_SECRET_ACCESS_KEY
        and settings.S3_BUCKET_NAME
    )


@lru_cache(maxsize=1)
def _s3_client():
    return boto3.client(
        "s3",
        aws_access_key_id=settings.AWS_ACCESS_KEY_ID,
        aws_secret_access_key=settings.AWS_SECRET_ACCESS_KEY,
        region_name=settings.AWS_REGION or "ap-south-1",
    )


def upload_bytes_to_s3(
    data: bytes,
    rel_key: str,
    content_type: str = "image/jpeg",
) -> Optional[str]:
    if not s3_enabled():
        return None
    prefix = (settings.S3_PREFIX or "igposting").strip("/")
    clean_rel = rel_key.lstrip("/")
    key = f"{prefix}/{clean_rel}" if prefix else clean_rel
    _s3_client().put_object(
        Bucket=settings.S3_BUCKET_NAME,
        Key=key,
        Body=data,
        ContentType=content_type,
    )
    region = settings.AWS_REGION or "ap-south-1"
    return f"https://{settings.S3_BUCKET_NAME}.s3.{region}.amazonaws.com/{key}"


def download_s3_url_bytes(url: str) -> Optional[bytes]:
    if not s3_enabled():
        return None
    bucket = settings.S3_BUCKET_NAME
    marker = f"{bucket}.s3."
    if marker not in url:
        return None
    # Extract key after amazonaws.com/
    parts = url.split(".amazonaws.com/", 1)
    if len(parts) != 2:
        return None
    key = parts[1].split("?", 1)[0]
    try:
        resp = _s3_client().get_object(Bucket=bucket, Key=key)
        return resp["Body"].read()
    except Exception:
        return None


def download_s3_rel_bytes(rel_path: str) -> Optional[bytes]:
    if not s3_enabled():
        return None
    prefix = (settings.S3_PREFIX or "igposting").strip("/")
    clean_rel = rel_path.lstrip("/")
    key = f"{prefix}/{clean_rel}" if prefix else clean_rel
    try:
        resp = _s3_client().get_object(Bucket=settings.S3_BUCKET_NAME, Key=key)
        return resp["Body"].read()
    except Exception:
        return None
