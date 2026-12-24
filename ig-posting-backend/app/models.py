from datetime import datetime, timezone
from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import relationship
from app.database import Base


def utcnow():
    return datetime.now(timezone.utc)


class AppConfig(Base):
    __tablename__ = "app_config"

    key = Column(String(100), primary_key=True)
    value_enc = Column(Text, default="")
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)


class Project(Base):
    __tablename__ = "projects"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(120), nullable=False)
    slug = Column(String(140), unique=True, index=True, nullable=False)
    client_name = Column(String(120), default="")
    brand_voice = Column(Text, default="Modern, engaging, authentic brand voice.")
    default_hashtags = Column(Text, default="")
    ig_username = Column(String(120), default="")
    ig_password_enc = Column(Text, default="")
    ig_status = Column(String(40), default="disconnected")  # disconnected | connected | challenge_required | error
    ig_last_error = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    posts = relationship("PostItem", back_populates="project", cascade="all, delete-orphan")


class PostItem(Base):
    __tablename__ = "post_items"

    id = Column(Integer, primary_key=True, index=True)
    project_id = Column(Integer, ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True)
    scheduled_at = Column(DateTime(timezone=True), nullable=False, index=True)
    post_type = Column(String(20), default="photo")  # photo | carousel | reel
    source_mode = Column(String(20), default="ai")  # ai | manual
    topic_prompt = Column(Text, default="")
    ai_provider = Column(String(20), default="gemini")  # gemini | openai
    caption = Column(Text, default="")
    hashtags = Column(Text, default="")
    generated_options_json = Column(Text, default="[]")  # JSON list of relative media URLs (5 copies)
    selected_media_json = Column(Text, default="[]")     # JSON list of chosen/uploaded media URLs
    cover_image_path = Column(String(300), default="")   # Optional cover for reels
    status = Column(String(30), default="NEEDS_GENERATION", index=True)
    # Statuses: NEEDS_GENERATION | PENDING_APPROVAL | APPROVED | REJECTED | PUBLISHING | PUBLISHED | FAILED
    ig_media_id = Column(String(120), default="")
    ig_permalink = Column(String(300), default="")
    error_message = Column(Text, default="")
    created_at = Column(DateTime(timezone=True), default=utcnow)
    updated_at = Column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    project = relationship("Project", back_populates="posts")


class CronLog(Base):
    __tablename__ = "cron_logs"

    id = Column(Integer, primary_key=True, index=True)
    cron_name = Column(String(40), nullable=False, index=True)  # generator | publisher
    project_id = Column(Integer, nullable=True)
    post_id = Column(Integer, nullable=True)
    status = Column(String(30), default="info")  # info | success | error
    message = Column(Text, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utcnow)
