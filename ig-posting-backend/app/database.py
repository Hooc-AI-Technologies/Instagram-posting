from datetime import datetime, timezone
import re
from pymongo import ASCENDING, DESCENDING, MongoClient, ReturnDocument
from pymongo.collection import Collection
from pymongo.database import Database
from app.config import settings

_client = MongoClient(settings.MONGODB_URI, tz_aware=True)
db: Database = _client[settings.MONGODB_DB]


def get_db() -> Database:
    return db


def next_seq(name: str) -> int:
    doc = db.counters.find_one_and_update(
        {"_id": name},
        {"$inc": {"seq": 1}},
        upsert=True,
        return_document=ReturnDocument.AFTER,
    )
    return int(doc["seq"])


def project_collection_name(project: dict) -> str:
    if project.get("collection_name"):
        return project["collection_name"]
    safe = re.sub(r"[^a-z0-9]+", "_", project.get("name", "client").lower()).strip("_") or "client"
    return f"client_{project['id']}_{safe[:32]}"


def get_project_posts_col(project: dict) -> Collection:
    return db[project_collection_name(project)]


def ensure_project_collection(project: dict) -> Collection:
    col_name = project_collection_name(project)
    if col_name not in db.list_collection_names():
        db.create_collection(col_name)
    col = db[col_name]
    col.create_index([("id", ASCENDING)], unique=True)
    col.create_index([("status", ASCENDING), ("scheduled_at", ASCENDING)])
    return col


def find_post_across_projects(post_id: int):
    """Returns (project_doc, posts_collection, post_doc) or (None, None, None)."""
    for proj in db.projects.find():
        col = get_project_posts_col(proj)
        post = col.find_one({"id": post_id})
        if post:
            return proj, col, post
    return None, None, None


def log_activity(
    user: dict,
    action: str,
    details: str,
    project_id: int = None,
    post_id: int = None,
) -> None:
    db.activity_logs.insert_one(
        {
            "id": next_seq("activity_logs"),
            "user_id": user["id"],
            "user_name": user.get("name", ""),
            "user_email": user.get("email", ""),
            "action": action,
            "details": details,
            "project_id": project_id,
            "post_id": post_id,
            "created_at": datetime.now(timezone.utc),
        }
    )


def ensure_indexes() -> None:
    db.users.create_index([("id", ASCENDING)], unique=True)
    db.users.create_index([("email", ASCENDING)], unique=True)
    db.activity_logs.create_index([("user_id", ASCENDING), ("created_at", DESCENDING)])
    db.notifications.create_index([("user_id", ASCENDING), ("created_at", DESCENDING)])
    db.projects.create_index([("id", ASCENDING)], unique=True)
    db.projects.create_index([("slug", ASCENDING)], unique=True)
    db.cron_logs.create_index([("created_at", DESCENDING)])
