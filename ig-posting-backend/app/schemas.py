from datetime import datetime
from typing import List, Optional
from pydantic import BaseModel, Field


class GoogleLoginIn(BaseModel):
    id_token: str


class UserCreateIn(BaseModel):
    name: str = ""
    email: str = Field(..., min_length=3, max_length=160)
    role: str = "poster"  # super_admin | admin | poster
    all_projects: bool = True
    assigned_project_ids: List[int] = []


class UserUpdateIn(BaseModel):
    name: Optional[str] = None
    role: Optional[str] = None
    all_projects: Optional[bool] = None
    assigned_project_ids: Optional[List[int]] = None
    is_active: Optional[bool] = None


class UserOut(BaseModel):
    id: int
    name: str
    email: str
    role: str
    all_projects: bool = True
    assigned_project_ids: List[int]
    is_active: bool
    created_at: datetime


class AuthOut(BaseModel):
    access_token: str
    user: UserOut


class NotificationOut(BaseModel):
    id: int
    user_id: int
    project_id: int
    post_id: int
    type: str
    title: str
    message: str
    is_read: bool
    created_at: datetime


class ActivityLogOut(BaseModel):
    id: int
    user_id: int
    user_name: str
    user_email: str
    action: str
    details: str
    project_id: Optional[int] = None
    post_id: Optional[int] = None
    created_at: datetime


class GlobalSettingsIn(BaseModel):
    openai_api_key: Optional[str] = None
    gemini_api_key: Optional[str] = None


class GlobalSettingsOut(BaseModel):
    openai_configured: bool
    gemini_configured: bool
    cron_generator_minutes: int
    cron_publisher_minutes: int


class ProjectCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    client_name: str = ""
    brand_voice: str = ""
    default_hashtags: str = ""


class ProjectUpdate(BaseModel):
    name: Optional[str] = None
    client_name: Optional[str] = None
    brand_voice: Optional[str] = None
    default_hashtags: Optional[str] = None
    brand_what_we_do: Optional[str] = None
    brand_identity: Optional[str] = None
    brand_website: Optional[str] = None
    brand_colors: Optional[str] = None


class IGCredentialsIn(BaseModel):
    ig_username: str = Field(..., min_length=1)
    ig_password: Optional[str] = None
    verification_code: Optional[str] = None
    ig_sessionid: Optional[str] = None
    ig_totp_secret: Optional[str] = None


class ProjectAIKeysIn(BaseModel):
    openai_api_key: Optional[str] = None
    gemini_api_key: Optional[str] = None


class RevealSecretIn(BaseModel):
    id_token: str
    field: str  # openai_api_key | gemini_api_key | ig_password


class RegenerateIn(BaseModel):
    topic_prompt: Optional[str] = None


class ProjectOut(BaseModel):
    id: int
    name: str
    slug: str
    client_name: str
    brand_voice: str
    default_hashtags: str
    brand_what_we_do: str = ""
    brand_identity: str = ""
    brand_website: str = ""
    brand_colors: str = ""
    brand_logo_url: str = ""
    brand_mockup_urls: List[str] = []
    brand_gist: str = ""
    ig_username: str
    ig_has_password: bool
    ig_status: str
    ig_last_error: str
    openai_configured: bool = False
    gemini_configured: bool = False
    created_at: datetime
    pending_count: int = 0
    approved_count: int = 0
    published_count: int = 0
    needs_generation_count: int = 0
    total_ai_calls: int = 0
    total_ai_cost_usd: float = 0.0


class CalendarRowCreate(BaseModel):
    scheduled_at: datetime
    post_type: str = "photo"  # photo | carousel | reel
    topic_prompt: str = ""
    ai_provider: str = "openai"  # openai | gemini
    caption: str = ""
    hashtags: str = ""


class PostApproveIn(BaseModel):
    selected_media: List[str]
    caption: str
    hashtags: str = ""
    scheduled_at: Optional[datetime] = None


class PostRejectIn(BaseModel):
    reason: str = ""


class PostUpdateIn(BaseModel):
    scheduled_at: Optional[datetime] = None
    post_type: Optional[str] = None
    topic_prompt: Optional[str] = None
    ai_provider: Optional[str] = None
    caption: Optional[str] = None
    hashtags: Optional[str] = None


class PostOut(BaseModel):
    id: int
    project_id: int
    scheduled_at: datetime
    post_type: str
    source_mode: str
    topic_prompt: str
    ai_provider: str
    caption: str
    hashtags: str
    generated_options: List[str]
    selected_media: List[str]
    cover_image_path: str
    carousel_slides: int = 1
    status: str
    ig_media_id: str
    ig_permalink: str
    error_message: str
    rejection_reason: str = ""
    ai_api_calls: int = 0
    ai_cost_usd: float = 0.0
    created_by_user_id: Optional[int] = None
    created_by_name: str = ""
    created_at: datetime
    updated_at: datetime


class CronLogOut(BaseModel):
    id: int
    cron_name: str
    project_id: Optional[int]
    post_id: Optional[int]
    status: str
    message: str
    created_at: datetime
