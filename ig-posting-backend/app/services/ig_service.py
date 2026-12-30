import base64
import hashlib
import hmac
import random
import re
import struct
import threading
import time
from pathlib import Path
from typing import List, Optional, Tuple
import httpx
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont, ImageOps
from instagrapi import Client
from instagrapi.exceptions import ChallengeRequired, ClientNeedsUpgradeError, TwoFactorRequired
from instagrapi.types import StoryLink, StoryMedia, StoryPoll
from app.config import MEDIA_DIR, SESSIONS_DIR, settings
from app.crypto import decrypt_text, encrypt_text
from app.database import db as mongo_db
from app.services.s3_service import download_s3_rel_bytes, download_s3_url_bytes


def _session_file(project_id: int) -> Path:
    return SESSIONS_DIR / f"project_{project_id}_session.json"


def _resolve_media_path(media_url: str) -> Path:
    if media_url.startswith("http://") or media_url.startswith("https://"):
        cache_dir = MEDIA_DIR / "s3_cache"
        cache_dir.mkdir(parents=True, exist_ok=True)
        fname = media_url.split("?")[0].rstrip("/").split("/")[-1] or "media.jpg"
        cache_path = cache_dir / fname
        if not cache_path.exists():
            raw = download_s3_url_bytes(media_url)
            if raw is None:
                raw = httpx.get(media_url, timeout=60.0).content
            cache_path.write_bytes(raw)
        return cache_path

    # media_url looks like /media/project_1/generated/abc.jpg
    rel = media_url.lstrip("/")
    if rel.startswith("media/"):
        rel = rel[len("media/"):]
    path = MEDIA_DIR / rel
    if not path.exists():
        # Fallback: try S3 (<prefix>/<rel>) or configured FALLBACK_MEDIA_ORIGIN
        path.parent.mkdir(parents=True, exist_ok=True)
        raw = download_s3_rel_bytes(rel)
        if raw is None and settings.FALLBACK_MEDIA_ORIGIN:
            origin = settings.FALLBACK_MEDIA_ORIGIN.rstrip("/")
            try:
                r = httpx.get(f"{origin}/media/{rel}", timeout=30.0)
                if r.status_code == 200 and r.content:
                    raw = r.content
            except Exception:
                raw = None
        if raw:
            path.write_bytes(raw)
        else:
            raise FileNotFoundError(f"Media file not found: {path}")
    return path


def _no_stdin_challenge_handler(username, choice):
    raise ChallengeRequired(
        f"Instagram sent a 6-digit verification code to your {choice}. Enter it in the 2FA/Code field and re-verify."
    )


_MODERN_APP_VERSION = "449.0.0.52.84"
_MODERN_VERSION_CODE = "1079242191"
_MODERN_BLOKS_ID = "799db3e387d7a21a19c72918b8698b6cd28a1516ade363792c100ed45a0f9f0b"
_MODERN_DEVICE = {
    "android_version": 34,
    "android_release": "14",
    "dpi": "480dpi",
    "resolution": "1344x2992",
    "manufacturer": "Google/google",
    "device": "husky",
    "model": "Pixel 8 Pro",
    "cpu": "husky",
    "app_version": _MODERN_APP_VERSION,
    "version_code": _MODERN_VERSION_CODE,
    "bloks_versioning_id": _MODERN_BLOKS_ID,
}


def _new_client() -> Client:
    cl = Client()
    cl.delay_range = [1, 3]
    cl.challenge_code_handler = _no_stdin_challenge_handler
    cl.password_encrypt = lambda pw: f"#PWD_INSTAGRAM:0:{int(time.time())}:{pw}"
    cl.set_device(_MODERN_DEVICE)
    cl.set_user_agent(
        f"Instagram {_MODERN_APP_VERSION} Android (34/14; 480dpi; 1344x2992; Google/google; Pixel 8 Pro; husky; husky; en_US; {_MODERN_VERSION_CODE})"
    )
    return cl


def _upgrade_loaded_device(cl: Client) -> None:
    ds = getattr(cl, "device_settings", None) or {}
    ver = str(ds.get("app_version", "0"))
    try:
        major = int(ver.split(".")[0])
    except Exception:
        major = 0
    if major < 400:
        merged = {**ds, **_MODERN_DEVICE}
        cl.set_device(merged)
        cl.set_user_agent(
            f"Instagram {_MODERN_APP_VERSION} Android (34/14; 480dpi; 1344x2992; Google/google; Pixel 8 Pro; husky; husky; en_US; {_MODERN_VERSION_CODE})"
        )


def _save_session(cl: Client, project_id: int, sess_path: Path) -> None:
    cl.dump_settings(sess_path)
    try:
        enc = encrypt_text(sess_path.read_text(encoding="utf-8"))
        mongo_db.projects.update_one(
            {"id": project_id},
            {"$set": {"ig_session_enc": enc}},
        )
    except Exception:
        pass


def _web_login_sessionid(username: str, password: str) -> Optional[str]:
    """Fallback web login to obtain a fresh sessionid when mobile login hits ClientNeedsUpgradeError."""
    try:
        with httpx.Client(
            headers={
                "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
                "X-IG-App-ID": "936619743392459",
                "Referer": "https://www.instagram.com/accounts/login/",
            },
            follow_redirects=True,
            timeout=20.0,
        ) as s:
            s.get("https://www.instagram.com/accounts/login/")
            csrf = s.cookies.get("csrftoken", "")
            r = s.post(
                "https://www.instagram.com/api/v1/web/accounts/login/ajax/",
                headers={"X-CSRFToken": csrf, "X-Requested-With": "XMLHttpRequest"},
                data={
                    "username": username,
                    "enc_password": f"#PWD_INSTAGRAM_BROWSER:0:{int(time.time())}:{password}",
                    "queryParams": "{}",
                    "optIntoOneTap": "false",
                },
            )
            sid = s.cookies.get("sessionid")
            if r.status_code == 200 and sid:
                return sid
    except Exception:
        pass
    return None


def _generate_totp(secret: str) -> str:
    """Compute a 6-digit RFC 6238 TOTP code from a Base32 2FA secret key."""
    clean = "".join(secret.strip().split()).upper()
    pad = (-len(clean)) % 8
    key = base64.b32decode(clean + ("=" * pad), casefold=True)
    counter = int(time.time() // 30)
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    offset = digest[-1] & 0x0F
    code = (struct.unpack(">I", digest[offset : offset + 4])[0] & 0x7FFFFFFF) % 1_000_000
    return f"{code:06d}"


def get_authenticated_client(
    project_id: int,
    username: str,
    password_enc: str,
    verification_code: Optional[str] = None,
    sessionid: Optional[str] = None,
    totp_secret_enc: Optional[str] = None,
) -> Client:
    if not username:
        raise ValueError("Instagram username is required.")
    cl = _new_client()

    sess_path = _session_file(project_id)
    if sessionid and sessionid.strip():
        cl.login_by_sessionid(sessionid.strip())
        _save_session(cl, project_id, sess_path)
        return cl

    if not password_enc:
        raise ValueError("Instagram password is required.")
    password = decrypt_text(password_enc)

    proj = mongo_db.projects.find_one({"id": project_id}, {"ig_session_enc": 1, "ig_totp_secret_enc": 1})
    if not sess_path.exists() and proj and proj.get("ig_session_enc"):
        try:
            sess_path.write_text(decrypt_text(proj["ig_session_enc"]), encoding="utf-8")
        except Exception:
            pass

    effective_code = verification_code.strip() if verification_code and verification_code.strip() else None
    if not effective_code:
        enc_totp = totp_secret_enc or (proj.get("ig_totp_secret_enc") if proj else "")
        if enc_totp:
            try:
                effective_code = _generate_totp(decrypt_text(enc_totp))
            except Exception:
                pass

    if sess_path.exists() and not effective_code:
        try:
            cl.load_settings(sess_path)
            _upgrade_loaded_device(cl)
            cl.login(username, password)
            cl.get_timeline_feed()
            _save_session(cl, project_id, sess_path)
            return cl
        except Exception:
            # Fall back to fresh login if cached session expired
            cl = _new_client()

    if effective_code:
        cl.login(username, password, verification_code=effective_code)
    else:
        try:
            cl.login(username, password)
        except ClientNeedsUpgradeError:
            sid = _web_login_sessionid(username, password)
            if sid:
                cl.login_by_sessionid(sid)
            else:
                raise ChallengeRequired(
                    "Instagram blocked automated login (upgrade/checkpoint). Approve the login in your Instagram app or paste a browser sessionid cookie once."
                )

    _save_session(cl, project_id, sess_path)
    return cl


def verify_ig_credentials(
    project_id: int,
    username: str,
    password_enc: str,
    verification_code: Optional[str] = None,
    sessionid: Optional[str] = None,
    totp_secret_enc: Optional[str] = None,
) -> Tuple[str, str]:
    if "@" in username:
        return "error", "Use your Instagram handle/username (without @ or email), not an email address."
    try:
        get_authenticated_client(
            project_id,
            username,
            password_enc,
            verification_code,
            sessionid=sessionid,
            totp_secret_enc=totp_secret_enc,
        )
        return "connected", ""
    except TwoFactorRequired:
        return "challenge_required", "2FA verification code required."
    except ChallengeRequired:
        return "challenge_required", "Instagram security challenge required. Check your email/app and retry."
    except Exception as exc:
        return "error", str(exc)


def _build_share_story_image(image_path: Path, username: str) -> Path:
    """Render a native-looking 1080x1920 (9:16) 'Share Post to Story' card with blurred ambient background."""
    src = Image.open(image_path).convert("RGB")
    bg = ImageOps.fit(src, (1080, 1920), method=Image.Resampling.LANCZOS)
    bg = bg.filter(ImageFilter.GaussianBlur(radius=45))
    bg = ImageEnhance.Brightness(bg).enhance(0.55)

    card_w = 880
    scale = card_w / max(1, src.width)
    img_h = min(1320, int(src.height * scale))
    fg = src.resize((card_w, img_h), Image.Resampling.LANCZOS)

    header_h = 64
    card_h = header_h + img_h
    card = Image.new("RGBA", (card_w, card_h), (255, 255, 255, 255))
    draw = ImageDraw.Draw(card)
    try:
        font = ImageFont.truetype("arial.ttf", 28)
    except Exception:
        font = ImageFont.load_default()
    draw.text((28, 18), f"@{username}", fill=(15, 23, 42, 255), font=font)
    card.paste(fg, (0, header_h))

    # Rounded mask
    mask = Image.new("L", (card_w, card_h), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, card_w, card_h], radius=28, fill=255)

    canvas = bg.convert("RGBA")
    x = (1080 - card_w) // 2
    y = (1920 - card_h) // 2
    canvas.paste(card, (x, y), mask)

    out_dir = MEDIA_DIR / "s3_cache"
    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / f"story_share_{image_path.stem}.jpg"
    canvas.convert("RGB").save(out_path, format="JPEG", quality=92)
    return out_path


def _extract_story_stickers(topic_prompt: str) -> Tuple[List[StoryPoll], List[StoryLink]]:
    """Parse optional Poll: and Link: directives from a story's topic_prompt."""
    polls: List[StoryPoll] = []
    links: List[StoryLink] = []
    text = (topic_prompt or "").strip()
    if not text:
        return polls, links

    # Match Poll: Question | Option A | Option B  OR  Poll: Question [Opt1 / Opt2]  OR  Poll: Question (Opt1 vs Opt2)
    poll_m = re.search(
        r"\bPoll\s*:\s*(.+?)(?=(?:\s+(?:Link|URL|Swipe\s*Up|Layout|AI\s*PROMPT)\s*:|\n|$))",
        text,
        re.IGNORECASE,
    )
    if poll_m:
        raw_poll = poll_m.group(1).strip().strip('"').strip("'")
        question = raw_poll
        opts: List[str] = []

        # Try | separator: Question | Opt1 | Opt2
        if "|" in raw_poll:
            parts = [p.strip() for p in raw_poll.split("|") if p.strip()]
            if len(parts) >= 3:
                question, opts = parts[0], parts[1:3]
            elif len(parts) == 2:
                question = parts[0]
                opts = [o.strip() for o in re.split(r"\s*/\s*|\s+vs\.?\s+", parts[1], flags=re.IGNORECASE) if o.strip()][:2]
        else:
            # Try [Opt1 / Opt2] or (Opt1 vs Opt2) or - Opt1 / Opt2
            bracket_m = re.search(r"[\[\(]([^\]\)]+)[\]\)]\s*$", raw_poll)
            if bracket_m:
                question = raw_poll[: bracket_m.start()].strip(" -–—:")
                opts = [o.strip() for o in re.split(r"\s*/\s*|\s+vs\.?\s+", bracket_m.group(1), flags=re.IGNORECASE) if o.strip()][:2]
            else:
                dash_m = re.search(r"^(.*?\?)\s*[-–—]?\s*(.+)$", raw_poll)
                if dash_m and ("/" in dash_m.group(2) or " vs " in dash_m.group(2).lower()):
                    question = dash_m.group(1).strip()
                    opts = [o.strip() for o in re.split(r"\s*/\s*|\s+vs\.?\s+", dash_m.group(2), flags=re.IGNORECASE) if o.strip()][:2]

        clean_opts = []
        for o in opts:
            cleaned = re.sub(r"^(?:Option\s*[AB12]|[AB12])\s*[:\.\)]\s*", "", o, flags=re.IGNORECASE).strip()
            if cleaned:
                clean_opts.append(cleaned[:24])
        if len(clean_opts) < 2:
            clean_opts = ["Yes", "No"]

        polls.append(
            StoryPoll(
                x=0.5,
                y=0.68,
                width=0.72,
                height=0.22,
                question=question[:80] or "Quick Poll",
                options=clean_opts[:2],
            )
        )

    link_m = re.search(r"\b(?:Link|URL|Swipe\s*Up)\s*:\s*(https?://[^\s,;]+)", text, re.IGNORECASE)
    if link_m:
        links.append(
            StoryLink(
                webUri=link_m.group(1).strip(),
                x=0.5,
                y=0.84,
                width=0.50,
                height=0.14,
            )
        )
    return polls, links


_active_human_sessions: dict[int, bool] = {}
_human_session_lock = threading.Lock()


def _run_random_ig_browse_action(cl: Client) -> None:
    """Execute one safe, read-only Instagram browse action."""
    actions = [
        lambda: cl.get_timeline_feed(),
        lambda: cl.get_reels_tray_feed(),
        lambda: cl.news_inbox_v1(),
        lambda: cl.direct_threads(amount=3),
        lambda: cl.user_info(cl.user_id),
        lambda: cl.user_medias_v1(cl.user_id, amount=4),
    ]
    act = random.choice(actions)
    try:
        act()
    except Exception:
        pass


def start_human_ig_session(
    project_id: int,
    username: str,
    password_enc: str,
    duration_minutes: int = 30,
) -> None:
    """Start a background ~30-minute human-like browsing session for a project if not already active."""
    with _human_session_lock:
        if _active_human_sessions.get(project_id):
            return
        _active_human_sessions[project_id] = True

    def _worker():
        try:
            cl = get_authenticated_client(project_id, username, password_enc)
            end_at = time.time() + max(5, duration_minutes) * 60
            while time.time() < end_at:
                _run_random_ig_browse_action(cl)
                # Sleep 45s - 135s between scroll/tap bursts like a real user
                remaining = end_at - time.time()
                if remaining <= 0:
                    break
                time.sleep(min(remaining, random.uniform(45.0, 135.0)))
        except Exception:
            pass
        finally:
            with _human_session_lock:
                _active_human_sessions.pop(project_id, None)

    t = threading.Thread(target=_worker, daemon=True, name=f"ig-human-{project_id}")
    t.start()


def _simulate_typing_delay(text: str) -> None:
    """Pause proportionally to caption/hashtag length to mimic human typing & editing time."""
    if not text or not text.strip():
        time.sleep(random.uniform(3.0, 7.0))
        return
    # ~45-70ms per char, clamped between 6s and 28s so it never trips stale publish timeouts
    est = len(text) * random.uniform(0.045, 0.07)
    time.sleep(max(6.0, min(28.0, est)))


def _simulate_human_activity(cl: Client) -> None:
    """Perform randomized, safe read-only Instagram actions with natural pauses right before posting."""
    time.sleep(random.uniform(3.0, 7.0))
    for _ in range(random.randint(4, 6)):
        _run_random_ig_browse_action(cl)
        time.sleep(random.uniform(2.5, 5.5))
    time.sleep(random.uniform(3.0, 6.0))


def publish_to_instagram(
    project_id: int,
    username: str,
    password_enc: str,
    post_type: str,
    media_urls: List[str],
    caption: str,
    hashtags: str,
    cover_image_url: str = "",
    topic_prompt: str = "",
) -> Tuple[str, str]:
    if not media_urls:
        raise ValueError("No media files selected for publishing.")

    cl = get_authenticated_client(project_id, username, password_enc)
    _simulate_human_activity(cl)
    full_caption = f"{caption.strip()}\n\n{hashtags.strip()}".strip()
    _simulate_typing_delay(full_caption)
    local_paths = [_resolve_media_path(u) for u in media_urls]

    if post_type == "photo":
        media = cl.photo_upload(local_paths[0], full_caption)
    elif post_type == "carousel":
        if len(local_paths) < 2:
            media = cl.photo_upload(local_paths[0], full_caption)
        else:
            media = cl.album_upload(local_paths, full_caption)
    elif post_type == "reel":
        thumb = _resolve_media_path(cover_image_url) if cover_image_url else None
        media = cl.clip_upload(local_paths[0], full_caption, thumbnail=thumb)
    elif post_type == "story":
        p = local_paths[0]
        polls, links = _extract_story_stickers(topic_prompt)
        if p.suffix.lower() in {".mp4", ".mov", ".webm"}:
            media = cl.video_upload_to_story(p, polls=polls, links=links)
        else:
            media = cl.photo_upload_to_story(p, polls=polls, links=links)
    else:
        raise ValueError(f"Unsupported post_type: {post_type}")

    media_id = str(getattr(media, "pk", "") or getattr(media, "id", ""))
    code = getattr(media, "code", "")
    permalink = f"https://www.instagram.com/p/{code}/" if code else ""

    # Auto-share every feed post (photo / carousel / reel) to Stories as a native-style 9:16 card
    if post_type in {"photo", "carousel", "reel"}:
        time.sleep(random.uniform(10.0, 28.0))
        first_path = local_paths[0]
        is_video = first_path.suffix.lower() in {".mp4", ".mov", ".webm"}
        try:
            if is_video:
                cl.video_upload_to_story(first_path, medias=[StoryMedia(media_pk=int(media.pk), user_id=int(cl.user_id))])
            else:
                story_card = _build_share_story_image(first_path, username)
                cl.photo_upload_to_story(
                    story_card,
                    medias=[StoryMedia(media_pk=int(media.pk), user_id=int(cl.user_id))],
                )
        except Exception:
            try:
                if is_video:
                    cl.video_upload_to_story(first_path)
                else:
                    story_card = _build_share_story_image(first_path, username)
                    cl.photo_upload_to_story(story_card)
            except Exception:
                pass

    # Continue browsing naturally in background after posting (~15-20 min tail of the 30-min session)
    start_human_ig_session(project_id, username, password_enc, duration_minutes=random.randint(15, 22))
    return media_id, permalink


def fetch_ig_profile_and_posts(
    project_id: int, username: str, password_enc: str, amount: int = 18
) -> dict:
    cl = get_authenticated_client(project_id, username, password_enc)
    acc = cl.account_info()
    uinfo = cl.user_info(cl.user_id)
    medias = cl.user_medias(cl.user_id, amount=amount)

    posts = []
    for m in medias:
        thumb = ""
        if getattr(m, "thumbnail_url", None):
            thumb = str(m.thumbnail_url)
        elif getattr(m, "resources", None):
            thumb = str(getattr(m.resources[0], "thumbnail_url", "") or "")
        code = getattr(m, "code", "")
        posts.append(
            {
                "id": str(getattr(m, "pk", "") or getattr(m, "id", "")),
                "code": code,
                "permalink": f"https://www.instagram.com/p/{code}/" if code else "",
                "thumbnail_url": thumb,
                "caption_text": getattr(m, "caption_text", "") or "",
                "like_count": getattr(m, "like_count", 0) or 0,
                "comment_count": getattr(m, "comment_count", 0) or 0,
                "media_type": getattr(m, "media_type", 1),
                "taken_at": m.taken_at.isoformat() if getattr(m, "taken_at", None) else "",
            }
        )

    raw_pic_url = str(
        getattr(uinfo, "profile_pic_url_hd", "")
        or getattr(uinfo, "profile_pic_url", "")
        or getattr(acc, "profile_pic_url", "")
        or ""
    )
    local_pic_url = raw_pic_url
    if raw_pic_url:
        try:
            prof_dir = MEDIA_DIR / f"project_{project_id}" / "profile"
            prof_dir.mkdir(parents=True, exist_ok=True)
            resp = httpx.get(raw_pic_url, timeout=15.0, follow_redirects=True)
            if resp.status_code == 200 and resp.content:
                (prof_dir / "avatar_live.jpg").write_bytes(resp.content)
                local_pic_url = f"/media/project_{project_id}/profile/avatar_live.jpg?v={int(time.time())}"
        except Exception:
            pass

    return {
        "username": getattr(uinfo, "username", username),
        "full_name": getattr(acc, "full_name", "") or getattr(uinfo, "full_name", "") or "",
        "biography": getattr(acc, "biography", "") or getattr(uinfo, "biography", "") or "",
        "external_url": str(getattr(acc, "external_url", "") or getattr(uinfo, "external_url", "") or ""),
        "profile_pic_url": local_pic_url,
        "follower_count": getattr(uinfo, "follower_count", 0) or 0,
        "following_count": getattr(uinfo, "following_count", 0) or 0,
        "media_count": getattr(uinfo, "media_count", 0) or 0,
        "is_private": bool(getattr(uinfo, "is_private", False)),
        "posts": posts,
    }


def update_ig_profile_info(
    project_id: int,
    username: str,
    password_enc: str,
    full_name: str,
    biography: str,
    external_url: str,
) -> dict:
    cl = get_authenticated_client(project_id, username, password_enc)
    cl.account_edit(
        full_name=full_name,
        biography=biography,
        external_url=external_url,
    )
    return fetch_ig_profile_and_posts(project_id, username, password_enc, amount=12)


def change_ig_profile_photo(
    project_id: int, username: str, password_enc: str, local_photo_path: Path
) -> str:
    cl = get_authenticated_client(project_id, username, password_enc)
    u = cl.account_change_picture(local_photo_path)
    return str(getattr(u, "profile_pic_url", "") or "")
