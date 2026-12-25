import re
import uuid
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path
from typing import List, Optional

import pandas as pd
from fastapi import BackgroundTasks, Depends, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
from fastapi.staticfiles import StaticFiles
from pymongo.database import Database

from app.auth import (
    ROLE_ADMIN,
    ROLE_POSTER,
    ROLE_SUPER_ADMIN,
    create_access_token,
    ensure_project_access,
    get_current_user,
    require_roles,
    verify_firebase_id_token,
)
from app.config import MEDIA_DIR, settings
from app.crypto import decrypt_text, encrypt_text
from app.database import (
    ensure_indexes,
    ensure_project_collection,
    find_post_across_projects,
    get_db,
    get_project_posts_col,
    log_activity,
    next_seq,
    project_collection_name,
)
from app.schemas import (
    ActivityLogOut,
    AuthOut,
    CalendarRowCreate,
    CronLogOut,
    GlobalSettingsIn,
    GlobalSettingsOut,
    IGCredentialsIn,
    GoogleLoginIn,
    NotificationOut,
    PostApproveIn,
    RegenerateIn,
    PostOut,
    PostRejectIn,
    PostUpdateIn,
    ProjectAIKeysIn,
    ProjectCreate,
    ProjectOut,
    ProjectUpdate,
    RevealSecretIn,
    UserCreateIn,
    UserOut,
    UserUpdateIn,
)
from app.services.ai_service import (
    build_brand_gist,
    extract_carousel_slides,
    extract_logo_colors,
    generate_caption_and_hashtags,
    generate_images_for_post,
    remove_logo_background,
)
from app.services.s3_service import upload_bytes_to_s3
from app.services.config_service import get_project_ai_key, get_secret_config, set_secret_config
from app.services.cron_service import (
    run_generation_cron,
    run_publishing_cron,
    schedule_post_publish,
    scheduler,
    start_scheduler,
    stop_scheduler,
)
from app.services.ig_service import (
    _resolve_media_path,
    change_ig_profile_photo,
    fetch_ig_profile_and_posts,
    update_ig_profile_info,
    verify_ig_credentials,
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    ensure_indexes()
    start_scheduler()
    yield
    stop_scheduler()


app = FastAPI(title="InstaFlow Multi-Project Auto Poster", lifespan=lifespan)

raw_cors = [o.strip().rstrip("/") for o in settings.CORS_ORIGINS.split(",") if o.strip()]
if not raw_cors or "*" in raw_cors:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[],
        allow_origin_regex=r".*",
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
else:
    for default_origin in (
        "https://marketing.hoocaitechnologies.com",
        "https://igfrontend.hoocaitechnologies.com",
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ):
        if default_origin not in raw_cors:
            raw_cors.append(default_origin)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=raw_cors,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

app.mount("/media", StaticFiles(directory=str(MEDIA_DIR)), name="media")


def _slugify(name: str) -> str:
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "project"
    return f"{base}-{uuid.uuid4().hex[:6]}"


def _to_user_out(u: dict) -> UserOut:
    return UserOut(
        id=u["id"],
        name=u["name"],
        email=u["email"],
        role=u["role"],
        all_projects=u.get("all_projects", True),
        assigned_project_ids=u.get("assigned_project_ids", []),
        is_active=u.get("is_active", True),
        created_at=u["created_at"],
    )


def _to_project_out(db: Database, p: dict) -> ProjectOut:
    col = get_project_posts_col(p)
    statuses = [
        doc.get("status", "")
        for doc in col.find({}, {"status": 1, "_id": 0})
    ]
    return ProjectOut(
        id=p["id"],
        name=p["name"],
        slug=p["slug"],
        client_name=p.get("client_name", ""),
        brand_voice=p.get("brand_voice", ""),
        default_hashtags=p.get("default_hashtags", ""),
        brand_what_we_do=p.get("brand_what_we_do", ""),
        brand_identity=p.get("brand_identity", ""),
        brand_website=p.get("brand_website", ""),
        brand_colors=p.get("brand_colors", ""),
        brand_logo_url=p.get("brand_logo_url", ""),
        brand_mockup_urls=p.get("brand_mockup_urls", []),
        brand_gist=p.get("brand_gist", ""),
        ig_username=p.get("ig_username", ""),
        ig_has_password=bool(p.get("ig_password_enc")),
        ig_status=p.get("ig_status", "disconnected"),
        ig_last_error=p.get("ig_last_error", ""),
        openai_configured=bool(p.get("openai_api_key_enc") or settings.OPENAI_API_KEY),
        gemini_configured=bool(p.get("gemini_api_key_enc") or settings.GEMINI_API_KEY),
        created_at=p["created_at"],
        pending_count=statuses.count("PENDING_APPROVAL"),
        approved_count=statuses.count("APPROVED"),
        published_count=statuses.count("PUBLISHED"),
        needs_generation_count=statuses.count("NEEDS_GENERATION"),
        total_ai_calls=int(p.get("total_ai_calls", 0) or 0),
        total_ai_cost_usd=round(float(p.get("total_ai_cost_usd", 0.0) or 0.0), 4),
    )


def _to_post_out(item: dict) -> PostOut:
    return PostOut(
        id=item["id"],
        project_id=item["project_id"],
        scheduled_at=item["scheduled_at"],
        post_type=item.get("post_type", "photo"),
        source_mode=item.get("source_mode", "ai"),
        topic_prompt=item.get("topic_prompt", ""),
        ai_provider=item.get("ai_provider", "gemini"),
        caption=item.get("caption", ""),
        hashtags=item.get("hashtags", ""),
        generated_options=item.get("generated_options", []),
        selected_media=item.get("selected_media", []),
        cover_image_path=item.get("cover_image_path", ""),
        carousel_slides=item.get("carousel_slides", 3 if item.get("post_type") == "carousel" else 1),
        status=item.get("status", "NEEDS_GENERATION"),
        ig_media_id=item.get("ig_media_id", ""),
        ig_permalink=item.get("ig_permalink", ""),
        error_message=item.get("error_message", ""),
        rejection_reason=item.get("rejection_reason", ""),
        ai_api_calls=int(item.get("ai_api_calls", 0) or 0),
        ai_cost_usd=round(float(item.get("ai_cost_usd", 0.0) or 0.0), 4),
        created_by_user_id=item.get("created_by_user_id"),
        created_by_name=item.get("created_by_name", ""),
        created_at=item["created_at"],
        updated_at=item["updated_at"],
    )


@app.get("/api/health")
def health(db: Database = Depends(get_db)):
    db.command("ping")
    return {"status": "ok", "database": settings.MONGODB_DB}


# --- Auth & RBAC Users ---

@app.get("/api/auth/bootstrap-status")
def auth_bootstrap_status(db: Database = Depends(get_db)):
    has_super_admin = db.users.count_documents({"role": ROLE_SUPER_ADMIN, "is_active": True}) > 0
    return {"has_super_admin": has_super_admin}


@app.post("/api/auth/google", response_model=AuthOut)
def google_login(payload: GoogleLoginIn, db: Database = Depends(get_db)):
    decoded = verify_firebase_id_token(payload.id_token)
    email = (decoded.get("email") or "").strip().lower()
    if not email:
        raise HTTPException(status_code=400, detail="Google account did not provide an email.")
    display_name = (decoded.get("name") or email.split("@")[0]).strip()

    user = db.users.find_one({"email": email})
    has_super_admin = db.users.count_documents({"role": ROLE_SUPER_ADMIN, "is_active": True}) > 0
    env_super = settings.SUPER_ADMIN_EMAIL.strip().lower()

    if not user:
        if not has_super_admin or (env_super and email == env_super):
            user = {
                "id": next_seq("users"),
                "name": display_name,
                "email": email,
                "role": ROLE_SUPER_ADMIN,
                "assigned_project_ids": [],
                "is_active": True,
                "created_by_user_id": None,
                "created_at": datetime.now(timezone.utc),
            }
            db.users.insert_one(user)
        else:
            raise HTTPException(
                status_code=403,
                detail=f"Access denied for {email}. Ask a Super Admin to add your email & role.",
            )
    elif not user.get("is_active", True):
        raise HTTPException(status_code=403, detail="Your account has been disabled.")
    elif not user.get("name"):
        db.users.update_one({"id": user["id"]}, {"$set": {"name": display_name}})
        user["name"] = display_name

    token = create_access_token(user["id"], user["role"])
    return AuthOut(access_token=token, user=_to_user_out(user))


@app.get("/api/auth/me", response_model=UserOut)
def me(user: dict = Depends(get_current_user)):
    return _to_user_out(user)


@app.get("/api/users", response_model=List[UserOut])
def list_users(
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    query = {}
    if user["role"] == ROLE_ADMIN:
        query = {"role": ROLE_POSTER}
    docs = list(db.users.find(query).sort("created_at", -1))
    return [_to_user_out(d) for d in docs]


@app.post("/api/users", response_model=UserOut)
def create_user(
    payload: UserCreateIn,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    target_role = payload.role.strip().lower()
    if target_role not in {ROLE_SUPER_ADMIN, ROLE_ADMIN, ROLE_POSTER}:
        raise HTTPException(status_code=400, detail="Invalid role.")
    if user["role"] == ROLE_ADMIN and target_role != ROLE_POSTER:
        raise HTTPException(status_code=403, detail="Admins can only create Posters.")

    email = payload.email.strip().lower()
    if db.users.find_one({"email": email}):
        raise HTTPException(status_code=400, detail="A user with this email already exists.")

    doc = {
        "id": next_seq("users"),
        "name": payload.name.strip() or email.split("@")[0],
        "email": email,
        "role": target_role,
        "all_projects": payload.all_projects,
        "assigned_project_ids": payload.assigned_project_ids,
        "is_active": True,
        "created_by_user_id": user["id"],
        "created_at": datetime.now(timezone.utc),
    }
    db.users.insert_one(doc)
    log_activity(user, "CREATE_USER", f"Added {target_role} ({email})")
    return _to_user_out(doc)


@app.patch("/api/users/{user_id}", response_model=UserOut)
def update_user(
    user_id: int,
    payload: UserUpdateIn,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    target = db.users.find_one({"id": user_id})
    if not target:
        raise HTTPException(status_code=404, detail="User not found.")
    if user["role"] == ROLE_ADMIN and target["role"] != ROLE_POSTER:
        raise HTTPException(status_code=403, detail="Admins can only manage Content Creators.")

    updates = {}
    if payload.name is not None:
        updates["name"] = payload.name.strip()
    if payload.role is not None:
        new_role = payload.role.strip().lower()
        if new_role not in {ROLE_SUPER_ADMIN, ROLE_ADMIN, ROLE_POSTER}:
            raise HTTPException(status_code=400, detail="Invalid role.")
        if user["role"] == ROLE_ADMIN and new_role != ROLE_POSTER:
            raise HTTPException(status_code=403, detail="Admins cannot promote users above Content Creator.")
        updates["role"] = new_role
    if payload.all_projects is not None:
        updates["all_projects"] = payload.all_projects
    if payload.assigned_project_ids is not None:
        updates["assigned_project_ids"] = payload.assigned_project_ids
    if payload.is_active is not None:
        updates["is_active"] = payload.is_active

    if updates:
        db.users.update_one({"id": user_id}, {"$set": updates})
    return _to_user_out(db.users.find_one({"id": user_id}))


@app.delete("/api/users/{user_id}")
def delete_user(
    user_id: int,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    if user_id == user["id"]:
        raise HTTPException(status_code=400, detail="You cannot delete your own account.")
    target = db.users.find_one({"id": user_id})
    if not target:
        raise HTTPException(status_code=404, detail="User not found.")
    if user["role"] == ROLE_ADMIN and target["role"] != ROLE_POSTER:
        raise HTTPException(status_code=403, detail="Admins can only remove Posters.")
    db.users.delete_one({"id": user_id})
    log_activity(user, "DELETE_USER", f"Removed {target['role']} ({target['email']})")
    return {"deleted": True}


@app.get("/api/users/{user_id}/activity", response_model=List[ActivityLogOut])
def get_user_activity(
    user_id: int,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    docs = list(db.activity_logs.find({"user_id": user_id}).sort("created_at", -1).limit(100))
    return [
        ActivityLogOut(
            id=d["id"],
            user_id=d["user_id"],
            user_name=d.get("user_name", ""),
            user_email=d.get("user_email", ""),
            action=d["action"],
            details=d["details"],
            project_id=d.get("project_id"),
            post_id=d.get("post_id"),
            created_at=d["created_at"],
        )
        for d in docs
    ]


@app.get("/api/audit-logs", response_model=List[ActivityLogOut])
def get_all_audit_logs(
    action: Optional[str] = None,
    project_id: Optional[int] = None,
    limit: int = 150,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    query = {}
    if action:
        query["action"] = action
    if project_id is not None:
        query["project_id"] = project_id
    docs = list(db.activity_logs.find(query).sort("created_at", -1).limit(limit))
    return [
        ActivityLogOut(
            id=d["id"],
            user_id=d["user_id"],
            user_name=d.get("user_name", ""),
            user_email=d.get("user_email", ""),
            action=d["action"],
            details=d["details"],
            project_id=d.get("project_id"),
            post_id=d.get("post_id"),
            created_at=d["created_at"],
        )
        for d in docs
    ]


@app.get("/api/audit-logs", response_model=List[ActivityLogOut])
def get_all_audit_logs(
    action: Optional[str] = None,
    project_id: Optional[int] = None,
    limit: int = 150,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    query = {}
    if action:
        query["action"] = action
    if project_id is not None:
        query["project_id"] = project_id
    docs = list(db.activity_logs.find(query).sort("created_at", -1).limit(limit))
    return [
        ActivityLogOut(
            id=d["id"],
            user_id=d["user_id"],
            user_name=d.get("user_name", ""),
            user_email=d.get("user_email", ""),
            action=d["action"],
            details=d["details"],
            project_id=d.get("project_id"),
            post_id=d.get("post_id"),
            created_at=d["created_at"],
        )
        for d in docs
    ]


# --- Notifications (Rejection alerts for Posters) ---

@app.get("/api/notifications", response_model=List[NotificationOut])
def list_notifications(
    user: dict = Depends(get_current_user), db: Database = Depends(get_db)
):
    docs = list(db.notifications.find({"user_id": user["id"]}).sort("created_at", -1).limit(30))
    return [
        NotificationOut(
            id=d["id"],
            user_id=d["user_id"],
            project_id=d["project_id"],
            post_id=d["post_id"],
            type=d.get("type", "rejected"),
            title=d["title"],
            message=d["message"],
            is_read=d.get("is_read", False),
            created_at=d["created_at"],
        )
        for d in docs
    ]


@app.post("/api/notifications/read-all")
def mark_all_notifications_read(
    user: dict = Depends(get_current_user), db: Database = Depends(get_db)
):
    db.notifications.update_many({"user_id": user["id"]}, {"$set": {"is_read": True}})
    return {"ok": True}


# --- Global Settings (Super Admin only for edits) ---

@app.get("/api/settings", response_model=GlobalSettingsOut)
def get_settings(
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    return GlobalSettingsOut(
        openai_configured=bool(get_secret_config(db, "openai_api_key")),
        gemini_configured=bool(get_secret_config(db, "gemini_api_key")),
        cron_generator_minutes=settings.CRON_GENERATOR_MINUTES,
        cron_publisher_minutes=settings.CRON_PUBLISHER_MINUTES,
    )


@app.put("/api/settings", response_model=GlobalSettingsOut)
def update_settings(
    payload: GlobalSettingsIn,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN)),
    db: Database = Depends(get_db),
):
    if payload.openai_api_key is not None:
        set_secret_config(db, "openai_api_key", payload.openai_api_key)
    if payload.gemini_api_key is not None:
        set_secret_config(db, "gemini_api_key", payload.gemini_api_key)
    return get_settings(user=user, db=db)


# --- Projects (Firebase-style multi-client workspaces) ---

@app.get("/api/projects", response_model=List[ProjectOut])
def list_projects(user: dict = Depends(get_current_user), db: Database = Depends(get_db)):
    query = {}
    if user["role"] == ROLE_POSTER and not user.get("all_projects", True):
        query = {"id": {"$in": user.get("assigned_project_ids", [])}}
    projects = list(db.projects.find(query).sort("created_at", -1))
    return [_to_project_out(db, p) for p in projects]


@app.post("/api/projects", response_model=ProjectOut)
def create_project(
    payload: ProjectCreate,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    now = datetime.now(timezone.utc)
    pid = next_seq("projects")
    doc = {
        "id": pid,
        "name": payload.name.strip(),
        "slug": _slugify(payload.name),
        "client_name": payload.client_name.strip(),
        "brand_voice": payload.brand_voice.strip(),
        "default_hashtags": payload.default_hashtags.strip(),
        "ig_username": "",
        "ig_password_enc": "",
        "ig_status": "disconnected",
        "ig_last_error": "",
        "created_at": now,
        "updated_at": now,
    }
    doc["collection_name"] = project_collection_name(doc)
    db.projects.insert_one(doc)
    ensure_project_collection(doc)
    log_activity(user, "CREATE_PROJECT", f"Created client project '{doc['name']}'", project_id=doc["id"])
    return _to_project_out(db, doc)


@app.patch("/api/projects/{project_id}", response_model=ProjectOut)
def update_project(
    project_id: int,
    payload: ProjectUpdate,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    updates = {"updated_at": datetime.now(timezone.utc)}
    if payload.name is not None:
        updates["name"] = payload.name.strip()
    if payload.client_name is not None:
        updates["client_name"] = payload.client_name.strip()
    if payload.brand_voice is not None:
        updates["brand_voice"] = payload.brand_voice.strip()
    if payload.default_hashtags is not None:
        updates["default_hashtags"] = payload.default_hashtags.strip()
    if payload.brand_what_we_do is not None:
        updates["brand_what_we_do"] = payload.brand_what_we_do.strip()
    if payload.brand_identity is not None:
        updates["brand_identity"] = payload.brand_identity.strip()
    if payload.brand_website is not None:
        updates["brand_website"] = payload.brand_website.strip()
    if payload.brand_colors is not None:
        updates["brand_colors"] = payload.brand_colors.strip()

    if any(
        k is not None
        for k in (
            payload.brand_what_we_do,
            payload.brand_identity,
            payload.brand_website,
            payload.brand_voice,
            payload.brand_colors,
        )
    ):
        updates["brand_gist"] = build_brand_gist(
            p,
            updates.get("brand_what_we_do", p.get("brand_what_we_do", "")),
            updates.get("brand_identity", p.get("brand_identity", "")),
            updates.get("brand_website", p.get("brand_website", "")),
            updates.get("brand_voice", p.get("brand_voice", "")),
            updates.get("brand_colors", p.get("brand_colors", "")),
        )

    db.projects.update_one({"id": project_id}, {"$set": updates})
    log_activity(user, "UPDATE_BRAND", f"Updated brand identity & cached gist for project #{project_id}", project_id=project_id)
    return _to_project_out(db, db.projects.find_one({"id": project_id}))


@app.post("/api/projects/{project_id}/brand/logo", response_model=ProjectOut)
async def upload_brand_logo(
    project_id: int,
    file: UploadFile = File(...),
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Empty logo file")

    try:
        raw = remove_logo_background(raw)
    except Exception:
        pass

    fname = f"brand_logo_{uuid.uuid4().hex[:8]}.png"
    brand_dir = MEDIA_DIR / f"project_{project_id}" / "brand"
    brand_dir.mkdir(parents=True, exist_ok=True)
    (brand_dir / fname).write_bytes(raw)

    s3_url = upload_bytes_to_s3(
        raw, f"project_{project_id}/brand/{fname}", "image/png"
    )
    logo_url = s3_url or f"/media/project_{project_id}/brand/{fname}"
    extracted_colors = extract_logo_colors(raw)
    final_colors = extracted_colors or p.get("brand_colors", "")
    gist = build_brand_gist(
        p,
        p.get("brand_what_we_do", ""),
        p.get("brand_identity", ""),
        p.get("brand_website", ""),
        p.get("brand_voice", ""),
        final_colors,
    )
    db.projects.update_one(
        {"id": project_id},
        {
            "$set": {
                "brand_logo_url": logo_url,
                "brand_colors": final_colors,
                "brand_gist": gist,
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )
    log_activity(user, "UPLOAD_BRAND_LOGO", f"Uploaded brand logo & extracted palette ({final_colors}) for project #{project_id}", project_id=project_id)
    return _to_project_out(db, db.projects.find_one({"id": project_id}))


@app.post("/api/projects/{project_id}/brand/mockups", response_model=ProjectOut)
async def upload_brand_mockups(
    project_id: int,
    files: List[UploadFile] = File(...),
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    brand_dir = MEDIA_DIR / f"project_{project_id}" / "brand"
    brand_dir.mkdir(parents=True, exist_ok=True)
    existing = list(p.get("brand_mockup_urls", []))
    for f in files:
        raw = await f.read()
        if not raw:
            continue
        ext = Path(f.filename or "mockup.png").suffix or ".png"
        fname = f"mockup_{uuid.uuid4().hex[:8]}{ext}"
        (brand_dir / fname).write_bytes(raw)
        s3_url = upload_bytes_to_s3(
            raw, f"project_{project_id}/brand/{fname}", f.content_type or "image/png"
        )
        existing.append(s3_url or f"/media/project_{project_id}/brand/{fname}")
    db.projects.update_one(
        {"id": project_id},
        {"$set": {"brand_mockup_urls": existing, "updated_at": datetime.now(timezone.utc)}},
    )
    log_activity(user, "UPLOAD_BRAND_MOCKUPS", f"Uploaded {len(files)} website mockup screenshot(s) for project #{project_id}", project_id=project_id)
    return _to_project_out(db, db.projects.find_one({"id": project_id}))


@app.delete("/api/projects/{project_id}/brand/mockups", response_model=ProjectOut)
def clear_brand_mockups(
    project_id: int,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    if not db.projects.find_one({"id": project_id}):
        raise HTTPException(status_code=404, detail="Project not found")
    db.projects.update_one(
        {"id": project_id},
        {"$set": {"brand_mockup_urls": [], "updated_at": datetime.now(timezone.utc)}},
    )
    return _to_project_out(db, db.projects.find_one({"id": project_id}))


@app.post("/api/projects/{project_id}/reveal-secret")
def reveal_project_secret(
    project_id: int,
    payload: RevealSecretIn,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    decoded = verify_firebase_id_token(payload.id_token)
    email = (decoded.get("email") or "").strip().lower()
    if email != user.get("email", "").lower():
        raise HTTPException(status_code=403, detail="Google account does not match your signed-in session.")
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")

    if payload.field == "ig_password":
        val = decrypt_text(p.get("ig_password_enc", "")) if p.get("ig_password_enc") else ""
    elif payload.field == "openai_api_key":
        val = get_project_ai_key(p, "openai")
    elif payload.field == "gemini_api_key":
        val = get_project_ai_key(p, "gemini")
    else:
        raise HTTPException(status_code=400, detail="Invalid secret field.")

    log_activity(user, "REVEAL_SECRET", f"Viewed {payload.field} for project #{project_id}", project_id=project_id)
    return {"value": val}


@app.post("/api/projects/{project_id}/generation/pause")
def pause_project_generation(
    project_id: int,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col = get_project_posts_col(p)
    res = col.update_many(
        {"status": "NEEDS_GENERATION"},
        {"$set": {"status": "PAUSED", "updated_at": datetime.now(timezone.utc)}},
    )
    return {"paused": res.modified_count}


@app.post("/api/projects/{project_id}/generation/resume")
def resume_project_generation(
    project_id: int,
    background_tasks: BackgroundTasks,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col = get_project_posts_col(p)
    res = col.update_many(
        {"status": "PAUSED"},
        {"$set": {"status": "NEEDS_GENERATION", "error_message": "", "updated_at": datetime.now(timezone.utc)}},
    )
    if res.modified_count > 0:
        background_tasks.add_task(run_generation_cron)
    return {"resumed": res.modified_count}


@app.post("/api/projects/{project_id}/generation/clear")
def clear_project_generation(
    project_id: int,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col = get_project_posts_col(p)
    res = col.delete_many({"status": {"$in": ["NEEDS_GENERATION", "PAUSED"]}})
    return {"deleted": res.deleted_count}


@app.post("/api/projects/{project_id}/rejected/clear")
def clear_rejected_posts(
    project_id: int,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col = get_project_posts_col(p)
    res = col.delete_many({"status": "REJECTED"})
    log_activity(user, "CLEAR_REJECTED", f"Cleared {res.deleted_count} rejected posts", project_id=project_id)
    return {"deleted": res.deleted_count}


@app.post("/api/posts/{post_id}/pause", response_model=PostOut)
def pause_single_post(
    post_id: int, user: dict = Depends(get_current_user), db: Database = Depends(get_db)
):
    _, col, item = find_post_across_projects(post_id)
    if not item:
        raise HTTPException(status_code=404, detail="Post not found")
    ensure_project_access(user, item["project_id"])
    col.update_one({"id": post_id}, {"$set": {"status": "PAUSED", "updated_at": datetime.now(timezone.utc)}})
    return _to_post_out(col.find_one({"id": post_id}))


@app.post("/api/posts/{post_id}/resume", response_model=PostOut)
def resume_single_post(
    post_id: int,
    background_tasks: BackgroundTasks,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    _, col, item = find_post_across_projects(post_id)
    if not item:
        raise HTTPException(status_code=404, detail="Post not found")
    ensure_project_access(user, item["project_id"])
    col.update_one(
        {"id": post_id},
        {"$set": {"status": "NEEDS_GENERATION", "error_message": "", "updated_at": datetime.now(timezone.utc)}},
    )
    background_tasks.add_task(run_generation_cron)
    return _to_post_out(col.find_one({"id": post_id}))


@app.put("/api/projects/{project_id}/ai-keys", response_model=ProjectOut)
def save_project_ai_keys(
    project_id: int,
    payload: ProjectAIKeysIn,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    if not db.projects.find_one({"id": project_id}):
        raise HTTPException(status_code=404, detail="Project not found")
    updates = {"updated_at": datetime.now(timezone.utc)}
    if payload.openai_api_key is not None:
        updates["openai_api_key_enc"] = (
            encrypt_text(payload.openai_api_key.strip())
            if payload.openai_api_key.strip()
            else ""
        )
    if payload.gemini_api_key is not None:
        updates["gemini_api_key_enc"] = (
            encrypt_text(payload.gemini_api_key.strip())
            if payload.gemini_api_key.strip()
            else ""
        )
    db.projects.update_one({"id": project_id}, {"$set": updates})
    log_activity(user, "SAVE_AI_KEYS", f"Updated AI API keys for project #{project_id}", project_id=project_id)
    return _to_project_out(db, db.projects.find_one({"id": project_id}))


@app.post("/api/projects/{project_id}/reveal-secret")
def reveal_project_secret(
    project_id: int,
    payload: RevealSecretIn,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    decoded = verify_firebase_id_token(payload.id_token)
    email = (decoded.get("email") or "").strip().lower()
    if email != user.get("email", "").lower():
        raise HTTPException(status_code=403, detail="Google account does not match your signed-in session.")
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")

    if payload.field == "ig_password":
        val = decrypt_text(p.get("ig_password_enc", "")) if p.get("ig_password_enc") else ""
    elif payload.field == "openai_api_key":
        val = get_project_ai_key(p, "openai")
    elif payload.field == "gemini_api_key":
        val = get_project_ai_key(p, "gemini")
    else:
        raise HTTPException(status_code=400, detail="Invalid secret field.")

    log_activity(user, "REVEAL_SECRET", f"Viewed {payload.field} for project #{project_id}", project_id=project_id)
    return {"value": val}


@app.post("/api/projects/{project_id}/generation/pause")
def pause_project_generation(
    project_id: int,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col = get_project_posts_col(p)
    res = col.update_many(
        {"status": "NEEDS_GENERATION"},
        {"$set": {"status": "PAUSED", "updated_at": datetime.now(timezone.utc)}},
    )
    return {"paused": res.modified_count}


@app.post("/api/projects/{project_id}/generation/resume")
def resume_project_generation(
    project_id: int,
    background_tasks: BackgroundTasks,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col = get_project_posts_col(p)
    res = col.update_many(
        {"status": "PAUSED"},
        {"$set": {"status": "NEEDS_GENERATION", "error_message": "", "updated_at": datetime.now(timezone.utc)}},
    )
    if res.modified_count > 0:
        background_tasks.add_task(run_generation_cron)
    return {"resumed": res.modified_count}


@app.post("/api/projects/{project_id}/generation/clear")
def clear_project_generation(
    project_id: int,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col = get_project_posts_col(p)
    res = col.delete_many({"status": {"$in": ["NEEDS_GENERATION", "PAUSED"]}})
    return {"deleted": res.deleted_count}


@app.post("/api/projects/{project_id}/rejected/clear")
def clear_rejected_posts(
    project_id: int,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col = get_project_posts_col(p)
    res = col.delete_many({"status": "REJECTED"})
    log_activity(user, "CLEAR_REJECTED", f"Cleared {res.deleted_count} rejected posts", project_id=project_id)
    return {"deleted": res.deleted_count}


@app.post("/api/posts/{post_id}/pause", response_model=PostOut)
def pause_single_post(
    post_id: int, user: dict = Depends(get_current_user), db: Database = Depends(get_db)
):
    _, col, item = find_post_across_projects(post_id)
    if not item:
        raise HTTPException(status_code=404, detail="Post not found")
    ensure_project_access(user, item["project_id"])
    col.update_one({"id": post_id}, {"$set": {"status": "PAUSED", "updated_at": datetime.now(timezone.utc)}})
    return _to_post_out(col.find_one({"id": post_id}))


@app.post("/api/posts/{post_id}/resume", response_model=PostOut)
def resume_single_post(
    post_id: int,
    background_tasks: BackgroundTasks,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    _, col, item = find_post_across_projects(post_id)
    if not item:
        raise HTTPException(status_code=404, detail="Post not found")
    ensure_project_access(user, item["project_id"])
    col.update_one(
        {"id": post_id},
        {"$set": {"status": "NEEDS_GENERATION", "error_message": "", "updated_at": datetime.now(timezone.utc)}},
    )
    background_tasks.add_task(run_generation_cron)
    return _to_post_out(col.find_one({"id": post_id}))


@app.delete("/api/projects/{project_id}")
def delete_project(
    project_id: int,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN)),
    db: Database = Depends(get_db),
):
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col_name = project_collection_name(p)
    db.projects.delete_one({"id": project_id})
    db.drop_collection(col_name)
    return {"deleted": True}


@app.get("/api/projects/{project_id}/export")
def export_client_data(
    project_id: int,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id}, {"_id": 0, "ig_password_enc": 0})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col = get_project_posts_col(p)
    posts = list(col.find({}, {"_id": 0}).sort("scheduled_at", 1))
    logs = list(db.cron_logs.find({"project_id": project_id}, {"_id": 0}).sort("created_at", -1))
    import json
    payload = json.dumps(
        {"project": p, "collection_name": project_collection_name(p), "posts": posts, "cron_logs": logs},
        default=str,
        indent=2,
    )
    fname = f"{project_collection_name(p)}_export.json"
    return PlainTextResponse(
        content=payload,
        media_type="application/json",
        headers={"Content-Disposition": f"attachment; filename={fname}"},
    )


@app.post("/api/projects/{project_id}/ig-credentials", response_model=ProjectOut)
def save_and_verify_ig_credentials(
    project_id: int,
    payload: IGCredentialsIn,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")

    ig_username = payload.ig_username.strip()
    if payload.ig_password and payload.ig_password.strip():
        ig_password_enc = encrypt_text(payload.ig_password)
    else:
        ig_password_enc = p.get("ig_password_enc", "")
        if not ig_password_enc and not (payload.ig_sessionid and payload.ig_sessionid.strip()):
            raise HTTPException(status_code=400, detail="Instagram password or sessionid is required.")

    if payload.ig_totp_secret and payload.ig_totp_secret.strip():
        ig_totp_secret_enc = encrypt_text(payload.ig_totp_secret.strip())
    else:
        ig_totp_secret_enc = p.get("ig_totp_secret_enc", "")

    # Always persist credentials in MongoDB first before attempting IG verification
    db.projects.update_one(
        {"id": project_id},
        {
            "$set": {
                "ig_username": ig_username,
                "ig_password_enc": ig_password_enc,
                "ig_totp_secret_enc": ig_totp_secret_enc,
                "ig_status": "verifying",
                "ig_last_error": "",
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )

    status, err = verify_ig_credentials(
        project_id=project_id,
        username=ig_username,
        password_enc=ig_password_enc,
        verification_code=payload.verification_code,
        sessionid=payload.ig_sessionid,
        totp_secret_enc=ig_totp_secret_enc,
    )
    db.projects.update_one(
        {"id": project_id},
        {
            "$set": {
                "ig_username": ig_username,
                "ig_password_enc": ig_password_enc,
                "ig_status": status,
                "ig_last_error": err,
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )
    return _to_project_out(db, db.projects.find_one({"id": project_id}))


@app.get("/api/projects/{project_id}/ig-profile")
def get_ig_profile(
    project_id: int,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    if not p.get("ig_username") or not p.get("ig_password_enc"):
        raise HTTPException(status_code=400, detail="Instagram account is not connected yet.")
    try:
        return fetch_ig_profile_and_posts(project_id, p["ig_username"], p["ig_password_enc"])
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.patch("/api/projects/{project_id}/ig-profile")
def edit_ig_profile(
    project_id: int,
    payload: dict,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    try:
        res = update_ig_profile_info(
            project_id,
            p["ig_username"],
            p["ig_password_enc"],
            full_name=str(payload.get("full_name", "")),
            biography=str(payload.get("biography", "")),
            external_url=str(payload.get("external_url", "")),
        )
        log_activity(user, "EDIT_IG_PROFILE", f"Updated IG bio/profile for @{p['ig_username']}", project_id=project_id)
        return res
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/projects/{project_id}/ig-profile/photo")
async def upload_ig_profile_photo(
    project_id: int,
    file: UploadFile = File(...),
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    tmp_dir = MEDIA_DIR / f"project_{project_id}" / "profile"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    dest = tmp_dir / f"avatar_{uuid.uuid4().hex[:8]}.jpg"
    dest.write_bytes(await file.read())
    try:
        pic_url = change_ig_profile_photo(project_id, p["ig_username"], p["ig_password_enc"], dest)
        log_activity(user, "EDIT_IG_AVATAR", f"Updated IG profile photo for @{p['ig_username']}", project_id=project_id)
        return {"profile_pic_url": pic_url}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))


def _notify_reviewers(db: Database, creator_user: dict, project: dict, title: str, message: str, post_id: int = 0):
    target_ids = set()
    if creator_user.get("created_by_user_id"):
        target_ids.add(creator_user["created_by_user_id"])
    for sa in db.users.find({"role": ROLE_SUPER_ADMIN, "is_active": True}, {"id": 1}):
        target_ids.add(sa["id"])
    for uid in target_ids:
        db.notifications.insert_one(
            {
                "id": next_seq("notifications"),
                "user_id": uid,
                "project_id": project["id"],
                "post_id": post_id,
                "type": "profile_change_request",
                "title": title,
                "message": message,
                "is_read": False,
                "created_at": datetime.now(timezone.utc),
            }
        )


@app.get("/api/projects/{project_id}/ig-profile/requests")
def list_ig_profile_requests(
    project_id: int,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    docs = list(
        db.profile_change_requests.find({"project_id": project_id}, {"_id": 0})
        .sort("created_at", -1)
        .limit(20)
    )
    return docs


@app.post("/api/projects/{project_id}/ig-profile/requests")
def create_ig_profile_request(
    project_id: int,
    payload: dict,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")

    doc = {
        "id": next_seq("profile_change_requests"),
        "project_id": project_id,
        "requested_by_user_id": user["id"],
        "requested_by_name": user["name"],
        "full_name": str(payload.get("full_name", "")),
        "biography": str(payload.get("biography", "")),
        "external_url": str(payload.get("external_url", "")),
        "photo_url": "",
        "status": "PENDING_APPROVAL",
        "rejection_reason": "",
        "created_at": datetime.now(timezone.utc),
    }
    db.profile_change_requests.insert_one(doc)
    _notify_reviewers(
        db,
        user,
        p,
        f"IG Profile Change Request for {p['name']}",
        f"{user['name']} requested a bio/profile update for @{p.get('ig_username', '')}.",
    )
    log_activity(user, "REQUEST_IG_PROFILE", f"Requested IG profile update for @{p.get('ig_username', '')}", project_id=project_id)
    doc.pop("_id", None)
    return doc


@app.post("/api/projects/{project_id}/ig-profile/photo-request")
async def create_ig_profile_photo_request(
    project_id: int,
    file: UploadFile = File(...),
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    tmp_dir = MEDIA_DIR / f"project_{project_id}" / "profile"
    tmp_dir.mkdir(parents=True, exist_ok=True)
    fname = f"req_avatar_{uuid.uuid4().hex[:8]}.jpg"
    raw = await file.read()
    (tmp_dir / fname).write_bytes(raw)
    s3_url = upload_bytes_to_s3(raw, f"project_{project_id}/profile/{fname}", file.content_type or "image/jpeg")
    photo_url = s3_url or f"/media/project_{project_id}/profile/{fname}"

    doc = {
        "id": next_seq("profile_change_requests"),
        "project_id": project_id,
        "requested_by_user_id": user["id"],
        "requested_by_name": user["name"],
        "full_name": "",
        "biography": "",
        "external_url": "",
        "photo_url": photo_url,
        "status": "PENDING_APPROVAL",
        "rejection_reason": "",
        "created_at": datetime.now(timezone.utc),
    }
    db.profile_change_requests.insert_one(doc)
    _notify_reviewers(
        db,
        user,
        p,
        f"IG Profile Photo Request for {p['name']}",
        f"{user['name']} requested a new profile photo for @{p.get('ig_username', '')}.",
    )
    log_activity(user, "REQUEST_IG_AVATAR", f"Requested IG profile photo change for @{p.get('ig_username', '')}", project_id=project_id)
    doc.pop("_id", None)
    return doc


@app.post("/api/ig-profile-requests/{req_id}/approve")
def approve_ig_profile_request(
    req_id: int,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    req_doc = db.profile_change_requests.find_one({"id": req_id})
    if not req_doc:
        raise HTTPException(status_code=404, detail="Request not found")
    p = db.projects.find_one({"id": req_doc["project_id"]})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")

    try:
        if req_doc.get("photo_url"):
            change_ig_profile_photo(p["id"], p["ig_username"], p["ig_password_enc"], _resolve_media_path(req_doc["photo_url"]))
        else:
            update_ig_profile_info(
                p["id"],
                p["ig_username"],
                p["ig_password_enc"],
                full_name=req_doc.get("full_name", ""),
                biography=req_doc.get("biography", ""),
                external_url=req_doc.get("external_url", ""),
            )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc))

    db.profile_change_requests.update_one(
        {"id": req_id},
        {"$set": {"status": "APPROVED", "approved_by": user["name"], "updated_at": datetime.now(timezone.utc)}},
    )
    log_activity(user, "APPROVE_IG_PROFILE", f"Approved IG profile change #{req_id} for @{p['ig_username']}", project_id=p["id"])
    return {"approved": True}


@app.post("/api/ig-profile-requests/{req_id}/reject")
def reject_ig_profile_request(
    req_id: int,
    payload: Optional[PostRejectIn] = None,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    req_doc = db.profile_change_requests.find_one({"id": req_id})
    if not req_doc:
        raise HTTPException(status_code=404, detail="Request not found")
    reason = (payload.reason if payload else "").strip() or "Profile change rejected by reviewer."
    db.profile_change_requests.update_one(
        {"id": req_id},
        {"$set": {"status": "REJECTED", "rejection_reason": reason, "updated_at": datetime.now(timezone.utc)}},
    )
    db.notifications.insert_one(
        {
            "id": next_seq("notifications"),
            "user_id": req_doc["requested_by_user_id"],
            "project_id": req_doc["project_id"],
            "post_id": 0,
            "type": "rejected",
            "title": "IG Profile Change Rejected",
            "message": f"Rejected by {user['name']}: {reason}",
            "is_read": False,
            "created_at": datetime.now(timezone.utc),
        }
    )
    return {"rejected": True}


@app.get("/api/projects/{project_id}/brand/requests")
def list_brand_requests(
    project_id: int,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    return list(
        db.brand_change_requests.find({"project_id": project_id}, {"_id": 0})
        .sort("created_at", -1)
        .limit(20)
    )


@app.post("/api/projects/{project_id}/brand/requests")
def create_brand_request(
    project_id: int,
    payload: ProjectUpdate,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")

    doc = {
        "id": next_seq("brand_change_requests"),
        "project_id": project_id,
        "requested_by_user_id": user["id"],
        "requested_by_name": user["name"],
        "brand_what_we_do": (payload.brand_what_we_do or "").strip(),
        "brand_identity": (payload.brand_identity or "").strip(),
        "brand_website": (payload.brand_website or "").strip(),
        "brand_voice": (payload.brand_voice or "").strip(),
        "default_hashtags": (payload.default_hashtags or "").strip(),
        "status": "PENDING_APPROVAL",
        "rejection_reason": "",
        "created_at": datetime.now(timezone.utc),
    }
    db.brand_change_requests.insert_one(doc)
    _notify_reviewers(
        db,
        user,
        p,
        f"Brand Identity Request for {p['name']}",
        f"{user['name']} submitted a Brand Identity update for {p['name']}.",
    )
    log_activity(user, "REQUEST_BRAND_PROFILE", f"Requested brand identity update for {p['name']}", project_id=project_id)
    doc.pop("_id", None)
    return doc


@app.post("/api/brand-requests/{req_id}/approve")
def approve_brand_request(
    req_id: int,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    req_doc = db.brand_change_requests.find_one({"id": req_id})
    if not req_doc:
        raise HTTPException(status_code=404, detail="Request not found")
    p = db.projects.find_one({"id": req_doc["project_id"]})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")

    what_we_do = req_doc.get("brand_what_we_do", "")
    identity = req_doc.get("brand_identity", "")
    website = req_doc.get("brand_website", "")
    voice = req_doc.get("brand_voice", "")
    hashtags = req_doc.get("default_hashtags", "")
    gist = build_brand_gist(p, what_we_do, identity, website, voice)

    db.projects.update_one(
        {"id": p["id"]},
        {
            "$set": {
                "brand_what_we_do": what_we_do,
                "brand_identity": identity,
                "brand_website": website,
                "brand_voice": voice,
                "default_hashtags": hashtags,
                "brand_gist": gist,
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )
    db.brand_change_requests.update_one(
        {"id": req_id},
        {"$set": {"status": "APPROVED", "approved_by": user["name"], "updated_at": datetime.now(timezone.utc)}},
    )
    log_activity(user, "APPROVE_BRAND_PROFILE", f"Approved brand identity #{req_id} for {p['name']}", project_id=p["id"])
    return {"approved": True, "brand_gist": gist}


@app.post("/api/brand-requests/{req_id}/reject")
def reject_brand_request(
    req_id: int,
    payload: Optional[PostRejectIn] = None,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    req_doc = db.brand_change_requests.find_one({"id": req_id})
    if not req_doc:
        raise HTTPException(status_code=404, detail="Request not found")
    reason = (payload.reason if payload else "").strip() or "Brand identity change rejected by reviewer."
    db.brand_change_requests.update_one(
        {"id": req_id},
        {"$set": {"status": "REJECTED", "rejection_reason": reason, "updated_at": datetime.now(timezone.utc)}},
    )
    db.notifications.insert_one(
        {
            "id": next_seq("notifications"),
            "user_id": req_doc["requested_by_user_id"],
            "project_id": req_doc["project_id"],
            "post_id": 0,
            "type": "rejected",
            "title": "Brand Identity Change Rejected",
            "message": f"Rejected by {user['name']}: {reason}",
            "is_read": False,
            "created_at": datetime.now(timezone.utc),
        }
    )
    log_activity(user, "REJECT_BRAND_PROFILE", f"Rejected brand identity #{req_id}: {reason}", project_id=req_doc["project_id"])
    return {"rejected": True}


@app.put("/api/projects/{project_id}/ai-keys", response_model=ProjectOut)
def save_project_ai_keys(
    project_id: int,
    payload: ProjectAIKeysIn,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    if not db.projects.find_one({"id": project_id}):
        raise HTTPException(status_code=404, detail="Project not found")
    updates = {"updated_at": datetime.now(timezone.utc)}
    if payload.openai_api_key is not None:
        updates["openai_api_key_enc"] = (
            encrypt_text(payload.openai_api_key.strip())
            if payload.openai_api_key.strip()
            else ""
        )
    if payload.gemini_api_key is not None:
        updates["gemini_api_key_enc"] = (
            encrypt_text(payload.gemini_api_key.strip())
            if payload.gemini_api_key.strip()
            else ""
        )
    db.projects.update_one({"id": project_id}, {"$set": updates})
    log_activity(user, "SAVE_AI_KEYS", f"Updated AI API keys for project #{project_id}", project_id=project_id)
    return _to_project_out(db, db.projects.find_one({"id": project_id}))


@app.post("/api/projects/{project_id}/reveal-secret")
def reveal_project_secret(
    project_id: int,
    payload: RevealSecretIn,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    decoded = verify_firebase_id_token(payload.id_token)
    email = (decoded.get("email") or "").strip().lower()
    if email != user.get("email", "").lower():
        raise HTTPException(status_code=403, detail="Google account does not match your signed-in session.")
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")

    if payload.field == "ig_password":
        val = decrypt_text(p.get("ig_password_enc", "")) if p.get("ig_password_enc") else ""
    elif payload.field == "openai_api_key":
        val = get_project_ai_key(p, "openai")
    elif payload.field == "gemini_api_key":
        val = get_project_ai_key(p, "gemini")
    else:
        raise HTTPException(status_code=400, detail="Invalid secret field.")

    log_activity(user, "REVEAL_SECRET", f"Viewed {payload.field} for project #{project_id}", project_id=project_id)
    return {"value": val}


@app.post("/api/projects/{project_id}/generation/pause")
def pause_project_generation(
    project_id: int,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col = get_project_posts_col(p)
    res = col.update_many(
        {"status": "NEEDS_GENERATION"},
        {"$set": {"status": "PAUSED", "updated_at": datetime.now(timezone.utc)}},
    )
    return {"paused": res.modified_count}


@app.post("/api/projects/{project_id}/generation/resume")
def resume_project_generation(
    project_id: int,
    background_tasks: BackgroundTasks,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col = get_project_posts_col(p)
    res = col.update_many(
        {"status": "PAUSED"},
        {"$set": {"status": "NEEDS_GENERATION", "error_message": "", "updated_at": datetime.now(timezone.utc)}},
    )
    if res.modified_count > 0:
        background_tasks.add_task(run_generation_cron)
    return {"resumed": res.modified_count}


@app.post("/api/projects/{project_id}/generation/clear")
def clear_project_generation(
    project_id: int,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col = get_project_posts_col(p)
    res = col.delete_many({"status": {"$in": ["NEEDS_GENERATION", "PAUSED"]}})
    return {"deleted": res.deleted_count}


@app.post("/api/projects/{project_id}/rejected/clear")
def clear_rejected_posts(
    project_id: int,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col = get_project_posts_col(p)
    res = col.delete_many({"status": "REJECTED"})
    log_activity(user, "CLEAR_REJECTED", f"Cleared {res.deleted_count} rejected posts", project_id=project_id)
    return {"deleted": res.deleted_count}


@app.post("/api/posts/{post_id}/pause", response_model=PostOut)
def pause_single_post(
    post_id: int, user: dict = Depends(get_current_user), db: Database = Depends(get_db)
):
    _, col, item = find_post_across_projects(post_id)
    if not item:
        raise HTTPException(status_code=404, detail="Post not found")
    ensure_project_access(user, item["project_id"])
    col.update_one({"id": post_id}, {"$set": {"status": "PAUSED", "updated_at": datetime.now(timezone.utc)}})
    return _to_post_out(col.find_one({"id": post_id}))


@app.post("/api/posts/{post_id}/resume", response_model=PostOut)
def resume_single_post(
    post_id: int,
    background_tasks: BackgroundTasks,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    _, col, item = find_post_across_projects(post_id)
    if not item:
        raise HTTPException(status_code=404, detail="Post not found")
    ensure_project_access(user, item["project_id"])
    col.update_one(
        {"id": post_id},
        {"$set": {"status": "NEEDS_GENERATION", "error_message": "", "updated_at": datetime.now(timezone.utc)}},
    )
    background_tasks.add_task(run_generation_cron)
    return _to_post_out(col.find_one({"id": post_id}))


# --- Content Calendar & Posts ---

@app.get("/api/calendar/template")
def download_calendar_template():
    csv_content = (
        "Date,Day,Posting Time (IST),Content Type,ID / Post #,Phase / Pillar,Format,Headline / Hook (On-Image Text),Visual Layout & Colors,AI Visual Prompt & Concept (Copy-Paste),Caption (Copy-Paste),Hashtags,Story Sticker / Highlight Action,Status\n"
        "2026-12-26,Saturday,09:00 AM IST,Feed Post,Post 01,Phase 1: Brand Launch,Single Graphic (1080x1350),\"KNOW WHO TO CALL FIRST.\",\"Deep Navy (#0F172A) canvas with Crimson tag and crisp white headline.\",\"Flat front-facing 4:5 Instagram Single Graphic (1080x1350) on deep navy (#0F172A) with crisp white headline 'KNOW WHO TO CALL FIRST.' and clean footer.\",\"Keep verified emergency contacts ready before you need them.\",\"#TopThreeInCity #EmergencyReadiness #VerifiedServices\",\"Share to Story with Poll Sticker\",\"Scheduled\"\n"
        "2026-12-26,Saturday,11:30 AM IST,Daily Story,Story 01,Daily Engagement,Static Story (1080x1920),\"Why We Built Top Three in City\",\"Deep Navy (#0F172A) & Off-White (#F8FAFC) editorial 9:16 template.\",\"Vertical 9:16 Instagram Story graphic on deep navy (#0F172A) and off-white (#F8FAFC) grid. Bold headline: 'Why We Built Top Three in City'.\",\"\",\"\",\"Poll Sticker: Have you bookmarked our directory?\",\"Scheduled\"\n"
        "2026-12-26,Saturday,02:00 PM IST,Feed Post,Post 02,Phase 2: Walkthrough,Carousel (3 Slides),\"Slide 1: 3 Steps to Book Smarter | Slide 2: Pick City | Slide 3: Call Top 3\",\"Off-White (#F8FAFC) editorial infographic with Teal (#0D9488) badges.\",\"Slide 1: Bold title '3 Steps to Book Smarter'. Slide 2: Select your city in seconds. Slide 3: Call the verified Top 3 directly.\",\"No clutter, no login walls—just the Top 3 verified providers in your city.\",\"#HowItWorks #TopThreeInCity #LocalDirectory\",\"Share Slide 1 to Story\",\"Scheduled\"\n"
    )
    return PlainTextResponse(
        content=csv_content,
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=content_calendar_template.csv"},
    )


@app.get("/api/projects/{project_id}/posts", response_model=List[PostOut])
def list_project_posts(
    project_id: int,
    status: Optional[str] = None,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col = get_project_posts_col(p)
    query = {}
    if status:
        query["status"] = status
    items = list(col.find(query).sort("scheduled_at", 1))
    return [_to_post_out(i) for i in items]


@app.post("/api/projects/{project_id}/calendar/row", response_model=PostOut)
def add_calendar_row(
    project_id: int,
    payload: CalendarRowCreate,
    background_tasks: BackgroundTasks,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col = ensure_project_collection(p)
    sched = payload.scheduled_at
    if sched.tzinfo is None:
        sched = sched.replace(tzinfo=timezone.utc)
    now = datetime.now(timezone.utc)
    doc = {
        "id": next_seq("post_items"),
        "project_id": project_id,
        "scheduled_at": sched,
        "post_type": payload.post_type.lower(),
        "source_mode": "ai",
        "topic_prompt": payload.topic_prompt.strip(),
        "ai_provider": payload.ai_provider.lower(),
        "caption": payload.caption.strip(),
        "hashtags": payload.hashtags.strip(),
        "generated_options": [],
        "selected_media": [],
        "cover_image_path": "",
        "carousel_slides": extract_carousel_slides(payload.topic_prompt)[0] if payload.post_type.lower() == "carousel" else 1,
        "status": "NEEDS_GENERATION",
        "ig_media_id": "",
        "ig_permalink": "",
        "error_message": "",
        "rejection_reason": "",
        "created_by_user_id": user["id"],
        "created_by_name": user["name"],
        "created_at": now,
        "updated_at": now,
    }
    col.insert_one(doc)
    background_tasks.add_task(run_generation_cron)
    log_activity(user, "ADD_CALENDAR_ROW", f"Added calendar row #{doc['id']} ({doc['post_type']})", project_id=project_id, post_id=doc["id"])
    return _to_post_out(doc)


@app.post("/api/projects/{project_id}/calendar/import", response_model=List[PostOut])
async def import_calendar_sheet(
    project_id: int,
    background_tasks: BackgroundTasks,
    file: UploadFile = File(...),
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col = ensure_project_collection(p)

    raw = await file.read()
    filename = (file.filename or "").lower()
    try:
        if filename.endswith(".xlsx") or filename.endswith(".xls"):
            df_raw = pd.read_excel(BytesIO(raw), header=None)
        else:
            df_raw = pd.read_csv(BytesIO(raw), header=None)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not parse sheet: {exc}")

    # Auto-detect the real header row (handles title/banner rows above the table)
    header_idx = 0
    header_keywords = {"scheduled_at", "date", "post_date", "scheduled_date", "topic_prompt", "topic", "prompt", "caption", "post_type", "type", "format"}
    for i in range(min(6, len(df_raw))):
        vals = {str(v).strip().lower().replace(" ", "_") for v in df_raw.iloc[i].tolist()}
        if vals & header_keywords:
            header_idx = i
            break

    df = df_raw.iloc[header_idx + 1 :].copy()
    df.columns = [str(c).strip().lower().replace(" ", "_") for c in df_raw.iloc[header_idx].tolist()]
    df = df.fillna("")

    def _pick(row, exact_keys, contains_keys=(), default=""):
        for k in exact_keys:
            if k in row and str(row[k]).strip():
                return str(row[k]).strip()
        for col_name in row.index:
            col_l = str(col_name).lower()
            if any(sub in col_l for sub in contains_keys) and str(row[col_name]).strip():
                return str(row[col_name]).strip()
        return default

    default_provider = "openai" if (p.get("openai_api_key_enc") or settings.OPENAI_API_KEY) else "gemini"

    created: List[dict] = []
    now = datetime.now(timezone.utc)
    for _, row in df.iterrows():
        raw_dt = _pick(row, ["scheduled_at", "datetime", "date_time", "schedule", "publish_at"])
        if not raw_dt:
            d_part = _pick(row, ["date", "post_date", "scheduled_date"], ("date",))
            t_part = _pick(row, ["time", "post_time", "scheduled_time"], ("time",), "12:00")
            if d_part:
                raw_dt = f"{d_part} {t_part}"
        if not raw_dt:
            continue
        try:
            clean_dt = re.sub(r"\([^)]*\)", "", raw_dt).strip()
            clean_dt = re.sub(r"\bist\b", "", clean_dt, flags=re.IGNORECASE).strip()
            sched = pd.to_datetime(clean_dt).to_pydatetime()
            if sched.tzinfo is None:
                has_ist = any("ist" in str(c).lower() for c in df.columns)
                local_tz = timezone(timedelta(hours=5, minutes=30)) if has_ist else datetime.now().astimezone().tzinfo
                sched = sched.replace(tzinfo=local_tz).astimezone(timezone.utc)
            else:
                sched = sched.astimezone(timezone.utc)
        except Exception:
            continue

        raw_type = _pick(row, ["post_type", "type", "format", "ig_format", "post_format", "content_type", "media_type"], ("format", "type"), "photo").lower()
        if "carousel" in raw_type:
            post_type = "carousel"
        elif "story" in raw_type or "stories" in raw_type:
            post_type = "story"
        elif "reel" in raw_type or "video" in raw_type:
            post_type = "reel"
        else:
            post_type = "photo"

        raw_prov = _pick(row, ["ai_provider", "provider", "ai", "model"], ("provider",), default_provider).lower()
        ai_provider = "openai" if "openai" in raw_prov or "gpt" in raw_prov or "dall" in raw_prov else "gemini"

        topic = _pick(row, ["topic_prompt", "prompt", "visual_prompt", "topic", "brief", "idea", "content", "description", "title"], ("prompt", "visual", "slide", "topic", "idea", "brief"))
        raw_caption = _pick(row, ["caption", "post_caption", "copy", "text"], ("caption",))
        raw_hashtags = _pick(row, ["hashtags", "tags", "hash_tags"], ("hashtag",))
        caption = "" if post_type == "story" else raw_caption
        hashtags = "" if post_type == "story" else raw_hashtags

        doc = {
            "id": next_seq("post_items"),
            "project_id": project_id,
            "scheduled_at": sched,
            "post_type": post_type,
            "source_mode": "ai",
            "topic_prompt": topic or raw_caption or "Social media post",
            "ai_provider": ai_provider,
            "caption": caption,
            "hashtags": hashtags,
            "generated_options": [],
            "selected_media": [],
            "cover_image_path": "",
            "carousel_slides": extract_carousel_slides(topic or caption)[0] if post_type == "carousel" else 1,
            "status": "NEEDS_GENERATION",
            "ig_media_id": "",
            "ig_permalink": "",
            "error_message": "",
            "rejection_reason": "",
            "created_by_user_id": user["id"],
            "created_by_name": user["name"],
            "created_at": now,
            "updated_at": now,
        }
        created.append(doc)

    if not created:
        cols_found = ", ".join(str(c) for c in df.columns if str(c) != "nan")
        raise HTTPException(
            status_code=400,
            detail=f"No valid scheduled rows found. Detected columns: [{cols_found}]. Include a Date/scheduled_at column.",
        )

    if created:
        col.insert_many(created)
        background_tasks.add_task(run_generation_cron)
        log_activity(user, "IMPORT_CALENDAR", f"Imported {len(created)} posts from '{file.filename}'", project_id=project_id)
    return [_to_post_out(i) for i in created]


@app.post("/api/projects/{project_id}/posts/manual", response_model=PostOut)
async def upload_manual_post(
    project_id: int,
    scheduled_at: str = Form(...),
    post_type: str = Form("photo"),
    caption: str = Form(""),
    hashtags: str = Form(""),
    files: List[UploadFile] = File(...),
    cover_image: Optional[UploadFile] = File(None),
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    ensure_project_access(user, project_id)
    p = db.projects.find_one({"id": project_id})
    if not p:
        raise HTTPException(status_code=404, detail="Project not found")
    col = ensure_project_collection(p)

    try:
        sched = datetime.fromisoformat(scheduled_at.replace("Z", "+00:00"))
        if sched.tzinfo is None:
            sched = sched.replace(tzinfo=timezone.utc)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid scheduled_at datetime format.")

    upload_dir = MEDIA_DIR / f"project_{project_id}" / "manual"
    upload_dir.mkdir(parents=True, exist_ok=True)

    saved_urls: List[str] = []
    for f in files:
        ext = Path(f.filename or "file.jpg").suffix or ".jpg"
        fname = f"{uuid.uuid4().hex[:12]}{ext}"
        raw = await f.read()
        (upload_dir / fname).write_bytes(raw)
        s3_url = upload_bytes_to_s3(raw, f"project_{project_id}/manual/{fname}", f.content_type or "application/octet-stream")
        saved_urls.append(s3_url or f"/media/project_{project_id}/manual/{fname}")

    cover_url = ""
    if cover_image is not None:
        ext = Path(cover_image.filename or "cover.jpg").suffix or ".jpg"
        cname = f"cover_{uuid.uuid4().hex[:10]}{ext}"
        craw = await cover_image.read()
        (upload_dir / cname).write_bytes(craw)
        s3_cover = upload_bytes_to_s3(craw, f"project_{project_id}/manual/{cname}", cover_image.content_type or "image/jpeg")
        cover_url = s3_cover or f"/media/project_{project_id}/manual/{cname}"

    now = datetime.now(timezone.utc)
    doc = {
        "id": next_seq("post_items"),
        "project_id": project_id,
        "scheduled_at": sched,
        "post_type": post_type.lower(),
        "source_mode": "manual",
        "topic_prompt": "Manual Upload",
        "ai_provider": "gemini",
        "caption": caption.strip(),
        "hashtags": hashtags.strip(),
        "generated_options": saved_urls,
        "selected_media": saved_urls,
        "cover_image_path": cover_url,
        "status": "PENDING_APPROVAL",
        "ig_media_id": "",
        "ig_permalink": "",
        "error_message": "",
        "rejection_reason": "",
        "created_by_user_id": user["id"],
        "created_by_name": user["name"],
        "created_at": now,
        "updated_at": now,
    }
    col.insert_one(doc)
    log_activity(user, "MANUAL_UPLOAD", f"Uploaded manual {doc['post_type']} #{doc['id']}", project_id=project_id, post_id=doc["id"])
    return _to_post_out(doc)


@app.post("/api/posts/{post_id}/generate-now", response_model=PostOut)
def generate_now_for_post(
    post_id: int, user: dict = Depends(get_current_user), db: Database = Depends(get_db)
):
    project, col, item = find_post_across_projects(post_id)
    if not item:
        raise HTTPException(status_code=404, detail="Post not found")
    ensure_project_access(user, item["project_id"])

    try:
        usage_out = {"calls": 0, "cost_usd": 0.0}
        post_type = item.get("post_type", "photo")
        if post_type == "story":
            caption = ""
            hashtags = ""
        else:
            caption = (item.get("caption") or "").strip()
            hashtags = (item.get("hashtags") or "").strip()
            if not caption or not hashtags:
                cap, tags = generate_caption_and_hashtags(
                    project=project,
                    provider=item.get("ai_provider", "gemini"),
                    topic_prompt=item.get("topic_prompt", ""),
                    brand_voice=project.get("brand_voice", ""),
                    default_hashtags=project.get("default_hashtags", ""),
                    post_type=post_type,
                    usage_out=usage_out,
                )
                if not caption:
                    caption = cap
                if not hashtags:
                    hashtags = tags

        urls = generate_images_for_post(
            project=project,
            project_id=project["id"],
            post_id=item["id"],
            provider=item.get("ai_provider", "openai"),
            topic_prompt=item.get("topic_prompt", ""),
            brand_voice=project.get("brand_voice", ""),
            post_type=post_type,
            count=2,
            usage_out=usage_out,
        )
        col.update_one(
            {"id": post_id},
            {
                "$set": {
                    "caption": caption,
                    "hashtags": hashtags,
                    "generated_options": urls,
                    "status": "PENDING_APPROVAL",
                    "error_message": "",
                    "rejection_reason": "",
                    "updated_at": datetime.now(timezone.utc),
                },
                "$inc": {
                    "ai_api_calls": usage_out["calls"],
                    "ai_cost_usd": usage_out["cost_usd"],
                },
            },
        )
        if usage_out["calls"] > 0:
            db.projects.update_one(
                {"id": project["id"]},
                {
                    "$inc": {
                        "total_ai_calls": usage_out["calls"],
                        "total_ai_cost_usd": usage_out["cost_usd"],
                    }
                },
            )
        return _to_post_out(col.find_one({"id": post_id}))
    except Exception as exc:
        col.update_one(
            {"id": post_id},
            {"$set": {"error_message": str(exc), "updated_at": datetime.now(timezone.utc)}},
        )
        raise HTTPException(status_code=400, detail=str(exc))


@app.post("/api/posts/{post_id}/generate-more", response_model=PostOut)
def generate_more_for_post(
    post_id: int, user: dict = Depends(get_current_user), db: Database = Depends(get_db)
):
    project, col, item = find_post_across_projects(post_id)
    if not item:
        raise HTTPException(status_code=404, detail="Post not found")
    ensure_project_access(user, item["project_id"])
    existing = item.get("generated_options", [])
    usage_out = {"calls": 0, "cost_usd": 0.0}

    if item.get("post_type") == "carousel":
        slide_count = max(1, item.get("carousel_slides", 3))
        per_slide = len(existing) // slide_count
        if per_slide >= 4:
            raise HTTPException(status_code=400, detail="Generation limit (4) reached. Select an existing option or upload manually.")
        new_urls = generate_images_for_post(
            project=project,
            project_id=project["id"],
            post_id=item["id"],
            provider=item.get("ai_provider", "openai"),
            topic_prompt=item.get("topic_prompt", ""),
            brand_voice=project.get("brand_voice", ""),
            post_type="carousel",
            count=1,
            start_index=per_slide,
            usage_out=usage_out,
        )
        # Merge into per-slide groups: [S1_old + S1_new, S2_old + S2_new, ...]
        merged: List[str] = []
        for s in range(slide_count):
            merged.extend(existing[s * per_slide : (s + 1) * per_slide])
            merged.extend(new_urls[s : s + 1])
        updated_options = merged
    else:
        if len(existing) >= 4:
            raise HTTPException(status_code=400, detail="Generation limit (4) reached. Select an existing option or upload manually.")
        new_urls = generate_images_for_post(
            project=project,
            project_id=project["id"],
            post_id=item["id"],
            provider=item.get("ai_provider", "openai"),
            topic_prompt=item.get("topic_prompt", ""),
            brand_voice=project.get("brand_voice", ""),
            post_type=item.get("post_type", "photo"),
            count=1,
            start_index=len(existing),
            usage_out=usage_out,
        )
        updated_options = existing + new_urls

    col.update_one(
        {"id": post_id},
        {
            "$set": {
                "generated_options": updated_options,
                "status": "PENDING_APPROVAL",
                "updated_at": datetime.now(timezone.utc),
            },
            "$inc": {
                "ai_api_calls": usage_out["calls"],
                "ai_cost_usd": usage_out["cost_usd"],
            },
        },
    )
    if usage_out["calls"] > 0:
        db.projects.update_one(
            {"id": project["id"]},
            {
                "$inc": {
                    "total_ai_calls": usage_out["calls"],
                    "total_ai_cost_usd": usage_out["cost_usd"],
                }
            },
        )
    return _to_post_out(col.find_one({"id": post_id}))


@app.post("/api/posts/{post_id}/upload-media", response_model=PostOut)
async def upload_media_for_existing_post(
    post_id: int,
    files: List[UploadFile] = File(...),
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    _, col, item = find_post_across_projects(post_id)
    if not item:
        raise HTTPException(status_code=404, detail="Post not found")
    ensure_project_access(user, item["project_id"])
    project_id = item["project_id"]
    upload_dir = MEDIA_DIR / f"project_{project_id}" / "manual"
    upload_dir.mkdir(parents=True, exist_ok=True)
    saved_urls: List[str] = []
    for f in files:
        ext = Path(f.filename or "file.jpg").suffix or ".jpg"
        fname = f"{uuid.uuid4().hex[:12]}{ext}"
        raw = await f.read()
        (upload_dir / fname).write_bytes(raw)
        s3_url = upload_bytes_to_s3(raw, f"project_{project_id}/manual/{fname}", f.content_type or "application/octet-stream")
        saved_urls.append(s3_url or f"/media/project_{project_id}/manual/{fname}")
    existing = item.get("generated_options", [])
    col.update_one(
        {"id": post_id},
        {
            "$set": {
                "generated_options": existing + saved_urls,
                "selected_media": saved_urls if item.get("post_type") == "carousel" else [saved_urls[0]],
                "status": "PENDING_APPROVAL",
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )
    return _to_post_out(col.find_one({"id": post_id}))


@app.post("/api/posts/{post_id}/approve", response_model=PostOut)
def approve_post(
    post_id: int,
    payload: PostApproveIn,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    _, col, item = find_post_across_projects(post_id)
    if not item:
        raise HTTPException(status_code=404, detail="Post not found")
    if not payload.selected_media:
        raise HTTPException(status_code=400, detail="Select at least one image or video to approve.")

    is_story = item.get("post_type") == "story"
    updates = {
        "selected_media": payload.selected_media,
        "caption": "" if is_story else payload.caption.strip(),
        "hashtags": "" if is_story else payload.hashtags.strip(),
        "status": "APPROVED",
        "error_message": "",
        "rejection_reason": "",
        "updated_at": datetime.now(timezone.utc),
    }
    if payload.scheduled_at is not None:
        sched = payload.scheduled_at
        if sched.tzinfo is None:
            sched = sched.replace(tzinfo=timezone.utc)
        updates["scheduled_at"] = sched

    col.update_one({"id": post_id}, {"$set": updates})
    updated = col.find_one({"id": post_id})
    schedule_post_publish(updated["project_id"], post_id, updated["scheduled_at"])
    log_activity(
        user,
        "APPROVE_POST",
        f"Approved {updated.get('post_type', 'post')} #{post_id} for scheduled publishing",
        project_id=updated["project_id"],
        post_id=post_id,
    )
    return _to_post_out(updated)


@app.post("/api/posts/{post_id}/reject", response_model=PostOut)
def reject_post(
    post_id: int,
    payload: Optional[PostRejectIn] = None,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    project, col, item = find_post_across_projects(post_id)
    if not item:
        raise HTTPException(status_code=404, detail="Post not found")

    reason = (payload.reason if payload else "").strip() or "Rejected by reviewer. Please revise and resubmit."
    col.update_one(
        {"id": post_id},
        {
            "$set": {
                "status": "REJECTED",
                "rejection_reason": reason,
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )

    creator_id = item.get("created_by_user_id")
    if creator_id:
        proj_name = project["name"] if project else f"Project #{item['project_id']}"
        db.notifications.insert_one(
            {
                "id": next_seq("notifications"),
                "user_id": creator_id,
                "project_id": item["project_id"],
                "post_id": post_id,
                "type": "rejected",
                "title": f"Post #{post_id} rejected in {proj_name}",
                "message": f"Rejected by {user['name']}: {reason}",
                "is_read": False,
                "created_at": datetime.now(timezone.utc),
            }
        )

    log_activity(
        user,
        "REJECT_POST",
        f"Rejected {item.get('post_type', 'post')} #{post_id}: {reason}",
        project_id=item["project_id"],
        post_id=post_id,
    )
    return _to_post_out(col.find_one({"id": post_id}))


@app.post("/api/posts/{post_id}/resubmit", response_model=PostOut)
def resubmit_rejected_post(
    post_id: int,
    payload: PostUpdateIn,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    _, col, item = find_post_across_projects(post_id)
    if not item:
        raise HTTPException(status_code=404, detail="Post not found")
    ensure_project_access(user, item["project_id"])
    updates = {
        "status": "PENDING_APPROVAL" if item.get("generated_options") else "NEEDS_GENERATION",
        "rejection_reason": "",
        "updated_at": datetime.now(timezone.utc),
    }
    if payload.caption is not None:
        updates["caption"] = payload.caption.strip()
    if payload.hashtags is not None:
        updates["hashtags"] = payload.hashtags.strip()
    if payload.topic_prompt is not None:
        updates["topic_prompt"] = payload.topic_prompt.strip()
    col.update_one({"id": post_id}, {"$set": updates})
    updated = col.find_one({"id": post_id})
    schedule_post_publish(updated["project_id"], post_id, updated["scheduled_at"])
    log_activity(
        user,
        "APPROVE_POST",
        f"Approved {updated.get('post_type', 'post')} #{post_id} for scheduled publishing",
        project_id=updated["project_id"],
        post_id=post_id,
    )
    return _to_post_out(updated)


@app.post("/api/posts/{post_id}/regenerate", response_model=PostOut)
def mark_for_regenerate(
    post_id: int,
    payload: Optional[RegenerateIn] = None,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    _, col, item = find_post_across_projects(post_id)
    if not item:
        raise HTTPException(status_code=404, detail="Post not found")
    ensure_project_access(user, item["project_id"])
    existing = item.get("generated_options", [])
    per_slide = (
        len(existing) // max(1, item.get("carousel_slides", 3))
        if item.get("post_type") == "carousel"
        else len(existing)
    )
    if per_slide >= 4:
        raise HTTPException(
            status_code=400,
            detail="Generation limit (4) reached. Select from existing copies or upload manually.",
        )
    updates = {
        "status": "NEEDS_GENERATION",
        "generated_options": [],
        "selected_media": [],
        "rejection_reason": "",
        "updated_at": datetime.now(timezone.utc),
    }
    if payload and payload.topic_prompt and payload.topic_prompt.strip():
        new_prompt = payload.topic_prompt.strip()
        updates["topic_prompt"] = new_prompt
        if item.get("post_type") == "carousel":
            updates["carousel_slides"] = extract_carousel_slides(new_prompt)[0]
    col.update_one({"id": post_id}, {"$set": updates})
    log_activity(
        user,
        "REGENERATE_POST",
        f"Regenerated {item.get('post_type', 'post')} #{post_id}",
        project_id=item["project_id"],
        post_id=post_id,
    )
    return _to_post_out(col.find_one({"id": post_id}))


@app.post("/api/posts/{post_id}/retry", response_model=PostOut)
def retry_failed_post(
    post_id: int,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    _, col, item = find_post_across_projects(post_id)
    if not item:
        raise HTTPException(status_code=404, detail="Post not found")
    col.update_one(
        {"id": post_id},
        {
            "$set": {
                "status": "APPROVED",
                "error_message": "",
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )
    updated = col.find_one({"id": post_id})
    schedule_post_publish(updated["project_id"], post_id, updated["scheduled_at"])
    return _to_post_out(updated)


@app.patch("/api/posts/{post_id}", response_model=PostOut)
def update_post(
    post_id: int,
    payload: PostUpdateIn,
    user: dict = Depends(get_current_user),
    db: Database = Depends(get_db),
):
    _, col, item = find_post_across_projects(post_id)
    if not item:
        raise HTTPException(status_code=404, detail="Post not found")
    ensure_project_access(user, item["project_id"])
    updates = {"updated_at": datetime.now(timezone.utc)}
    if payload.scheduled_at is not None:
        sched = payload.scheduled_at
        if sched.tzinfo is None:
            sched = sched.replace(tzinfo=timezone.utc)
        updates["scheduled_at"] = sched
    if payload.post_type is not None:
        updates["post_type"] = payload.post_type.lower()
    if payload.topic_prompt is not None:
        updates["topic_prompt"] = payload.topic_prompt.strip()
    if payload.ai_provider is not None:
        updates["ai_provider"] = payload.ai_provider.lower()
    if payload.caption is not None:
        updates["caption"] = payload.caption.strip()
    if payload.hashtags is not None:
        updates["hashtags"] = payload.hashtags.strip()
    col.update_one({"id": post_id}, {"$set": updates})
    updated = col.find_one({"id": post_id})
    schedule_post_publish(updated["project_id"], post_id, updated["scheduled_at"])
    log_activity(
        user,
        "APPROVE_POST",
        f"Approved {updated.get('post_type', 'post')} #{post_id} for scheduled publishing",
        project_id=updated["project_id"],
        post_id=post_id,
    )
    return _to_post_out(updated)


@app.delete("/api/posts/{post_id}")
def delete_post(
    post_id: int,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    _, col, item = find_post_across_projects(post_id)
    if not item:
        raise HTTPException(status_code=404, detail="Post not found")
    col.delete_one({"id": post_id})
    return {"deleted": True}


# --- Dual Cron Controls & Logs ---

@app.get("/api/crons/status")
def cron_status(user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN))):
    jobs = []
    for job in scheduler.get_jobs():
        jobs.append(
            {
                "id": job.id,
                "next_run_time": job.next_run_time.isoformat() if job.next_run_time else None,
            }
        )
    return {"running": scheduler.running, "jobs": jobs}


@app.post("/api/crons/run-generator")
def trigger_generator_cron(user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN))):
    return run_generation_cron()


@app.post("/api/crons/run-publisher")
def trigger_publisher_cron(user: dict = Depends(require_roles(ROLE_SUPER_ADMIN))):
    return run_publishing_cron()


@app.get("/api/crons/logs", response_model=List[CronLogOut])
def get_cron_logs(
    project_id: Optional[int] = None,
    cron_name: Optional[str] = None,
    limit: int = 50,
    user: dict = Depends(require_roles(ROLE_SUPER_ADMIN, ROLE_ADMIN)),
    db: Database = Depends(get_db),
):
    query = {}
    if project_id is not None:
        query["project_id"] = project_id
    if cron_name:
        query["cron_name"] = cron_name
    docs = list(db.cron_logs.find(query).sort("created_at", -1).limit(limit))
    return [
        CronLogOut(
            id=d["id"],
            cron_name=d["cron_name"],
            project_id=d.get("project_id"),
            post_id=d.get("post_id"),
            status=d.get("status", "info"),
            message=d["message"],
            created_at=d["created_at"],
        )
        for d in docs
    ]
