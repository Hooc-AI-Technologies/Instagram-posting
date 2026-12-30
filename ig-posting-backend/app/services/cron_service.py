import random
import threading
from datetime import datetime, timedelta, timezone
from apscheduler.schedulers.background import BackgroundScheduler
from instagrapi.exceptions import ChallengeRequired, TwoFactorRequired
from pymongo.database import Database

from app.config import settings
from app.database import db as mongo_db, get_project_posts_col, next_seq
from app.services.ai_service import generate_caption_and_hashtags, generate_images_for_post
from app.services.ig_service import publish_to_instagram, start_human_ig_session

scheduler = BackgroundScheduler()
_gen_lock = threading.Lock()


def _add_log(db: Database, cron_name: str, status: str, message: str, project_id=None, post_id=None):
    db.cron_logs.insert_one(
        {
            "id": next_seq("cron_logs"),
            "cron_name": cron_name,
            "status": status,
            "message": message,
            "project_id": project_id,
            "post_id": post_id,
            "created_at": datetime.now(timezone.utc),
        }
    )


def run_generation_cron() -> dict:
    """Cron 1: Generates AI image copies (+ caption/hashtags if blank) across every client's collection."""
    if not _gen_lock.acquire(blocking=False):
        return {"processed": 0, "errors": 0, "skipped": "already_running"}
    processed = 0
    errors = 0
    try:
        for project in mongo_db.projects.find():
            col = get_project_posts_col(project)
            items = list(col.find({"status": "NEEDS_GENERATION"}).sort("scheduled_at", 1))
            for item in items:
                claimed = col.find_one_and_update(
                    {"id": item["id"], "status": "NEEDS_GENERATION"},
                    {"$set": {"status": "GENERATING", "updated_at": datetime.now(timezone.utc)}},
                )
                if not claimed:
                    continue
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
                            gen_cap, gen_tags = generate_caption_and_hashtags(
                                project=project,
                                provider=item.get("ai_provider", "gemini"),
                                topic_prompt=item.get("topic_prompt", ""),
                                brand_voice=project.get("brand_voice", ""),
                                default_hashtags=project.get("default_hashtags", ""),
                                post_type=post_type,
                                usage_out=usage_out,
                            )
                            if not caption:
                                caption = gen_cap
                            if not hashtags:
                                hashtags = gen_tags

                    urls = generate_images_for_post(
                        project=project,
                        project_id=project["id"],
                        post_id=item["id"],
                        provider=item.get("ai_provider", "openai"),
                        topic_prompt=item.get("topic_prompt", ""),
                        brand_voice=project.get("brand_voice", ""),
                        post_type=item.get("post_type", "photo"),
                        count=2,
                        usage_out=usage_out,
                    )
                    set_fields = {
                        "caption": caption,
                        "hashtags": hashtags,
                        "generated_options": urls,
                        "status": "PENDING_APPROVAL",
                        "error_message": "",
                        "updated_at": datetime.now(timezone.utc),
                    }
                    if post_type == "carousel":
                        from app.services.ai_service import extract_carousel_slides
                        set_fields["carousel_slides"] = extract_carousel_slides(item.get("topic_prompt", ""))[0]
                    col.update_one(
                        {"id": item["id"]},
                        {
                            "$set": set_fields,
                            "$inc": {
                                "ai_api_calls": usage_out["calls"],
                                "ai_cost_usd": usage_out["cost_usd"],
                            },
                        },
                    )
                    if usage_out["calls"] > 0:
                        mongo_db.projects.update_one(
                            {"id": project["id"]},
                            {
                                "$inc": {
                                    "total_ai_calls": usage_out["calls"],
                                    "total_ai_cost_usd": usage_out["cost_usd"],
                                }
                            },
                        )
                    processed += 1
                    _add_log(
                        mongo_db,
                        "generator",
                        "success",
                        f"Generated {len(urls)} {item.get('ai_provider')} copies for '{project['name']}' (Post #{item['id']}).",
                        project_id=project["id"],
                        post_id=item["id"],
                    )
                except Exception as exc:
                    errors += 1
                    col.update_one(
                        {"id": item["id"]},
                        {
                            "$set": {
                                "status": "NEEDS_GENERATION",
                                "error_message": str(exc),
                                "updated_at": datetime.now(timezone.utc),
                            }
                        },
                    )
                    _add_log(
                        mongo_db,
                        "generator",
                        "error",
                        f"Generation failed for Post #{item['id']}: {exc}",
                        project_id=project["id"],
                        post_id=item["id"],
                    )
    finally:
        _gen_lock.release()
    return {"processed": processed, "errors": errors}


def _publish_one_item(project: dict, col, item: dict) -> bool:
    col.update_one(
        {"id": item["id"]},
        {"$set": {"status": "PUBLISHING", "updated_at": datetime.now(timezone.utc)}},
    )
    try:
        selected_media = item.get("selected_media", [])
        media_id, permalink = publish_to_instagram(
            project_id=project["id"],
            username=project.get("ig_username", ""),
            password_enc=project.get("ig_password_enc", ""),
            post_type=item.get("post_type", "photo"),
            media_urls=selected_media,
            caption=item.get("caption", ""),
            hashtags=item.get("hashtags", ""),
            cover_image_url=item.get("cover_image_path", ""),
            topic_prompt=item.get("topic_prompt", ""),
        )
        col.update_one(
            {"id": item["id"]},
            {
                "$set": {
                    "status": "PUBLISHED",
                    "ig_media_id": media_id,
                    "ig_permalink": permalink,
                    "error_message": "",
                    "updated_at": datetime.now(timezone.utc),
                }
            },
        )
        mongo_db.projects.update_one(
            {"id": project["id"]},
            {"$set": {"ig_status": "connected", "ig_last_error": ""}},
        )
        _add_log(
            mongo_db,
            "publisher",
            "success",
            f"Published {item.get('post_type')} to @{project.get('ig_username')} (Post #{item['id']}).",
            project_id=project["id"],
            post_id=item["id"],
        )
        return True
    except Exception as exc:
        err_msg = str(exc).strip() or f"{type(exc).__name__}: {repr(exc)}"
        col.update_one(
            {"id": item["id"]},
            {
                "$set": {
                    "status": "FAILED",
                    "error_message": err_msg,
                    "updated_at": datetime.now(timezone.utc),
                }
            },
        )
        is_2fa = isinstance(exc, (TwoFactorRequired, ChallengeRequired)) or any(
            kw in err_msg.lower()
            for kw in ("two-factor", "2fa", "challenge", "verification code")
        )
        proj_updates = {"ig_last_error": err_msg}
        if is_2fa:
            proj_updates["ig_status"] = "challenge_required"
        mongo_db.projects.update_one(
            {"id": project["id"]},
            {"$set": proj_updates},
        )
        _add_log(
            mongo_db,
            "publisher",
            "error",
            f"Publish failed for @{project.get('ig_username')} (Post #{item['id']}): {err_msg}",
            project_id=project["id"],
            post_id=item["id"],
        )
        return False


def publish_single_post(project_id: int, post_id: int) -> None:
    project = mongo_db.projects.find_one({"id": project_id})
    if not project:
        return
    col = get_project_posts_col(project)
    item = col.find_one({"id": post_id, "status": "APPROVED"})
    if not item:
        return
    _publish_one_item(project, col, item)


def warmup_ig_session(project_id: int) -> None:
    project = mongo_db.projects.find_one({"id": project_id})
    if not project or project.get("ig_status") == "challenge_required":
        return
    start_human_ig_session(
        project_id=project["id"],
        username=project.get("ig_username", ""),
        password_enc=project.get("ig_password_enc", ""),
        duration_minutes=30,
    )


def schedule_post_publish(project_id: int, post_id: int, scheduled_at: datetime) -> None:
    if scheduled_at.tzinfo is None:
        scheduled_at = scheduled_at.replace(tzinfo=timezone.utc)
    now = datetime.now(timezone.utc)
    if scheduled_at > now + timedelta(minutes=2):
        # Add natural random jitter (+15s to +150s) so posts don't fire on exact :00 ticks
        run_at = scheduled_at + timedelta(seconds=random.randint(15, 150))
    else:
        run_at = scheduled_at if scheduled_at > now else now

    # Start a ~30-min human IG browsing session 10-18 minutes before scheduled publish
    warmup_offset = timedelta(minutes=random.randint(10, 18))
    warmup_at = run_at - warmup_offset
    if warmup_at > now:
        scheduler.add_job(
            warmup_ig_session,
            "date",
            run_date=warmup_at,
            args=[project_id],
            id=f"warmup_{project_id}_{post_id}",
            replace_existing=True,
        )

    scheduler.add_job(
        publish_single_post,
        "date",
        run_date=run_at,
        args=[project_id, post_id],
        id=f"publish_{project_id}_{post_id}",
        replace_existing=True,
    )


def run_publishing_cron() -> dict:
    """Safety-net publisher: publishes any APPROVED posts whose scheduled_at <= now."""
    published = 0
    errors = 0
    now = datetime.now(timezone.utc)
    stale_cutoff = now - timedelta(minutes=4)
    for project in mongo_db.projects.find():
        col = get_project_posts_col(project)
        # Unstick any post left in PUBLISHING > 4 minutes (e.g. interrupted by server restart)
        col.update_many(
            {"status": "PUBLISHING", "updated_at": {"$lt": stale_cutoff}},
            {
                "$set": {
                    "status": "FAILED",
                    "error_message": "Publish timed out or interrupted. Click Retry.",
                    "updated_at": now,
                }
            },
        )
        due_items = list(
            col.find({"status": "APPROVED", "scheduled_at": {"$lte": now}}).sort("scheduled_at", 1)
        )
        for item in due_items:
            if _publish_one_item(project, col, item):
                published += 1
            else:
                errors += 1
    return {"published": published, "errors": errors}


def start_scheduler():
    if not scheduler.running:
        scheduler.add_job(
            run_generation_cron,
            "interval",
            minutes=settings.CRON_GENERATOR_MINUTES,
            id="cron_1_generator",
            replace_existing=True,
        )
        scheduler.add_job(
            run_publishing_cron,
            "interval",
            minutes=settings.CRON_PUBLISHER_MINUTES,
            id="cron_2_publisher",
            replace_existing=True,
        )
        scheduler.start()
        for project in mongo_db.projects.find():
            col = get_project_posts_col(project)
            for item in col.find({"status": "APPROVED"}):
                schedule_post_publish(project["id"], item["id"], item["scheduled_at"])


def stop_scheduler():
    if scheduler.running:
        scheduler.shutdown(wait=False)
