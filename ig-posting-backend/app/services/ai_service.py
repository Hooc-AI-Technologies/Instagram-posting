import base64
import json
import re
import uuid
from collections import deque
from io import BytesIO
from pathlib import Path
from typing import List, Optional, Tuple
import httpx
from PIL import Image, ImageOps
from app.config import MEDIA_DIR
from app.services.config_service import get_project_ai_key
from app.services.s3_service import download_s3_url_bytes, upload_bytes_to_s3


def _project_media_dir(project_id: int) -> Path:
    d = MEDIA_DIR / f"project_{project_id}" / "generated"
    d.mkdir(parents=True, exist_ok=True)
    return d


def _save_image_bytes(
    raw_bytes: bytes,
    project_id: int,
    prefix: str,
    strip_corner_watermark: bool = False,
    story_9_16: bool = False,
    logo_bytes: bytes | None = None,
) -> str:
    out_dir = _project_media_dir(project_id)
    filename = f"{prefix}_{uuid.uuid4().hex[:10]}.jpg"
    out_path = out_dir / filename
    img = Image.open(BytesIO(raw_bytes)).convert("RGB")
    if strip_corner_watermark:
        w, h = img.size
        # Crop 6% from bottom and right (preserving aspect ratio) to remove corner watermark
        crop_w = int(w * 0.94)
        crop_h = int(h * 0.94)
        img = img.crop((0, 0, crop_w, crop_h)).resize((w, h), Image.Resampling.LANCZOS)
    if story_9_16:
        # Scale to fit 1080x1920 without cropping left/right sides, padding top/bottom with edge color
        w, h = img.size
        edge_px = img.getpixel((0, 0))
        img = ImageOps.pad(img, (1080, 1920), method=Image.Resampling.LANCZOS, color=edge_px)
    if logo_bytes:
        try:
            logo = Image.open(BytesIO(logo_bytes)).convert("RGBA")
            bbox = logo.getbbox()
            if bbox:
                logo = logo.crop(bbox)
            w, h = img.size
            max_w = int(w * 0.24)
            max_h = int(h * 0.10)
            scale = min(max_w / max(1, logo.width), max_h / max(1, logo.height))
            new_size = (max(1, int(logo.width * scale)), max(1, int(logo.height * scale)))
            logo = logo.resize(new_size, Image.Resampling.LANCZOS)
            canvas = img.convert("RGBA")
            pad = max(24, int(w * 0.032))
            canvas.alpha_composite(logo, dest=(pad, pad))
            img = canvas.convert("RGB")
        except Exception:
            pass
    buf = BytesIO()
    img.save(buf, format="JPEG", quality=92)
    jpeg_bytes = buf.getvalue()
    out_path.write_bytes(jpeg_bytes)
    s3_url = upload_bytes_to_s3(
        jpeg_bytes, f"project_{project_id}/generated/{filename}", "image/jpeg"
    )
    return s3_url or f"/media/project_{project_id}/generated/{filename}"


def remove_logo_background(raw_bytes: bytes, tolerance: int = 38) -> bytes:
    """Remove solid/white outer background from an uploaded logo via edge flood-fill and return transparent PNG bytes."""
    img = Image.open(BytesIO(raw_bytes)).convert("RGBA")
    w, h = img.size
    px = img.load()

    # Check if image already has significant transparency
    alpha_vals = [px[x, y][3] for x in (0, w - 1) for y in (0, h - 1)]
    if all(a < 30 for a in alpha_vals):
        bbox = img.getbbox()
        if bbox:
            img = img.crop(bbox)
        out = BytesIO()
        img.save(out, format="PNG")
        return out.getvalue()

    # Use corner pixel as background reference (if near-white or uniform)
    bg_r, bg_g, bg_b, _ = px[0, 0]

    def _dist(r: int, g: int, b: int) -> float:
        return ((r - bg_r) ** 2 + (g - bg_g) ** 2 + (b - bg_b) ** 2) ** 0.5

    visited = bytearray(w * h)
    q = deque()
    for x in range(w):
        q.append((x, 0))
        q.append((x, h - 1))
    for y in range(1, h - 1):
        q.append((0, y))
        q.append((w - 1, y))

    while q:
        cx, cy = q.popleft()
        idx = cy * w + cx
        if visited[idx]:
            continue
        visited[idx] = 1
        r, g, b, a = px[cx, cy]
        d = _dist(r, g, b)
        if a < 30 or d <= tolerance:
            px[cx, cy] = (r, g, b, 0)
            if cx > 0:
                q.append((cx - 1, cy))
            if cx + 1 < w:
                q.append((cx + 1, cy))
            if cy > 0:
                q.append((cx, cy - 1))
            if cy + 1 < h:
                q.append((cx, cy + 1))
        elif d <= tolerance + 25:
            # Soft anti-aliased edge
            new_a = int(a * ((d - tolerance) / 25.0))
            px[cx, cy] = (r, g, b, max(0, min(255, new_a)))

    bbox = img.getbbox()
    if bbox:
        img = img.crop(bbox)
    out = BytesIO()
    img.save(out, format="PNG")
    return out.getvalue()


def extract_logo_colors(raw_bytes: bytes, max_colors: int = 5) -> str:
    """Extract dominant hex brand colors from an uploaded logo image."""
    try:
        img = Image.open(BytesIO(raw_bytes)).convert("RGBA")
        img.thumbnail((160, 160))
        # Flatten transparent pixels onto white, or filter alpha > 128
        opaque = [
            (r, g, b)
            for (r, g, b, a) in img.getdata()
            if a >= 128
        ]
        if not opaque:
            return ""
        sample = Image.new("RGB", (len(opaque), 1))
        sample.putdata(opaque)
        quant = sample.quantize(colors=12, method=Image.Quantize.MEDIANCUT)
        palette = quant.getpalette() or []
        counts = sorted(quant.getcolors() or [], reverse=True)
        hexes: List[str] = []
        for _, idx in counts:
            r, g, b = palette[idx * 3 : idx * 3 + 3]
            # Skip near-white background noise if we already have or can find richer tones
            if (r > 245 and g > 245 and b > 245):
                continue
            hx = f"#{r:02X}{g:02X}{b:02X}"
            if hx not in hexes:
                hexes.append(hx)
            if len(hexes) >= max_colors:
                break
        return ", ".join(hexes)
    except Exception:
        return ""


def _load_brand_logo_bytes(logo_url: str) -> bytes | None:
    if not logo_url:
        return None
    try:
        if logo_url.startswith("http://") or logo_url.startswith("https://"):
            raw = download_s3_url_bytes(logo_url)
            if raw:
                return raw
            return httpx.get(logo_url, timeout=20.0).content
        rel = logo_url.split("?")[0].lstrip("/")
        if rel.startswith("media/"):
            rel = rel[len("media/"):]
        path = MEDIA_DIR / rel
        if path.exists():
            return path.read_bytes()
    except Exception:
        return None
    return None


def _clean_prompt_text(text: str) -> str:
    cleaned = re.sub(
        r"(?:Top-left\s+(?:flat|small)\s+)?logo\s+mark\s+from\s+image_[a-zA-Z0-9_-]+\.(?:png|jpe?g|webp)\.?",
        "",
        text or "",
        flags=re.IGNORECASE,
    )
    cleaned = re.sub(
        r"\b(?:from\s+)?image_[a-zA-Z0-9_-]+\.(?:png|jpe?g|webp)\b",
        "",
        cleaned,
        flags=re.IGNORECASE,
    )
    return re.sub(r"\s{2,}", " ", cleaned).strip()


def build_brand_gist(
    project: dict,
    what_we_do: str,
    identity: str,
    website: str,
    brand_voice: str,
    brand_colors: str = "",
) -> str:
    """Create a compact, cached 1-2 sentence prompt gist for every AI image/caption call."""
    parts = [
        p.strip()
        for p in [
            what_we_do,
            identity,
            f"Brand colors: {brand_colors}" if brand_colors.strip() else "",
            f"Website: {website}" if website.strip() else "",
            brand_voice,
        ]
        if p and p.strip()
    ]
    if not parts:
        return ""
    raw_info = "\n".join(parts)
    fallback = " | ".join(parts)[:240]

    sys_msg = (
        "Compress the client's brand info into ONE ultra-concise image-prompt context line (max 35 words). "
        "Include core business, visual style/colors, website if given, and what topics/cliches to AVOID. No fluff."
    )
    openai_key = get_project_ai_key(project, "openai")
    if openai_key:
        try:
            from openai import OpenAI

            client = OpenAI(api_key=openai_key)
            resp = client.chat.completions.create(
                model="gpt-4o-mini",
                messages=[
                    {"role": "system", "content": sys_msg},
                    {"role": "user", "content": raw_info},
                ],
                max_tokens=90,
            )
            txt = (resp.choices[0].message.content or "").strip()
            if txt:
                return txt
        except Exception:
            pass

    gemini_key = get_project_ai_key(project, "gemini")
    if gemini_key:
        try:
            from google import genai

            client = genai.Client(api_key=gemini_key)
            resp = client.models.generate_content(
                model="gemini-2.5-flash",
                contents=f"{sys_msg}\n\n{raw_info}",
            )
            txt = (resp.text or "").strip()
            if txt:
                return txt
        except Exception:
            pass

    return fallback


def _estimate_openai_image_cost(model: str, size: str, quality: str = "high") -> float:
    if model == "dall-e-3":
        return 0.08 if "1792" in size else 0.04
    # gpt-image-1 / gpt-image-2 pricing
    is_portrait = "1536" in size or "1792" in size
    if quality == "low":
        return 0.016 if is_portrait else 0.011
    if quality == "medium":
        return 0.063 if is_portrait else 0.042
    return 0.25 if is_portrait else 0.167


def _estimate_openai_text_cost(resp) -> float:
    usage = getattr(resp, "usage", None)
    if not usage:
        return 0.0002
    in_tok = getattr(usage, "prompt_tokens", 0) or 0
    out_tok = getattr(usage, "completion_tokens", 0) or 0
    return round((in_tok * 0.15 + out_tok * 0.60) / 1_000_000, 6)


def generate_caption_and_hashtags(
    project: dict,
    provider: str,
    topic_prompt: str,
    brand_voice: str,
    default_hashtags: str,
    post_type: str,
    usage_out: Optional[dict] = None,
) -> Tuple[str, str]:
    brand_gist = (project.get("brand_gist") or "").strip()
    brand_ctx = f" Brand context: {brand_gist}." if brand_gist else ""
    sys_prompt = (
        f"You are an expert Instagram social media copywriter. Brand voice: {brand_voice}.{brand_ctx} "
        f"Post format: {post_type}. Return ONLY valid JSON with keys 'caption' and 'hashtags'. "
        "Keep caption engaging with a clear hook and CTA. Provide 10-18 relevant hashtags as a single space-separated string."
    )
    user_prompt = f"Topic/Brief: {topic_prompt}\nDefault brand hashtags to include if relevant: {default_hashtags}"

    if provider == "openai":
        api_key = get_project_ai_key(project, "openai")
        if not api_key:
            raise ValueError("OpenAI API key is not configured for this client.")
        from openai import OpenAI

        client = OpenAI(api_key=api_key)
        resp = None
        last_err = None
        for text_model in ["gpt-4o-mini", "gpt-6.3-astra", "gpt-6.2-sol"]:
            try:
                resp = client.chat.completions.create(
                    model=text_model,
                    messages=[
                        {"role": "system", "content": sys_prompt},
                        {"role": "user", "content": user_prompt},
                    ],
                    response_format={"type": "json_object"},
                )
                break
            except Exception as exc:
                last_err = exc
        if resp is None:
            raise last_err
        if usage_out is not None:
            usage_out["calls"] = usage_out.get("calls", 0) + 1
            usage_out["cost_usd"] = round(usage_out.get("cost_usd", 0.0) + _estimate_openai_text_cost(resp), 4)
        data = json.loads(resp.choices[0].message.content or "{}")
        return data.get("caption", ""), data.get("hashtags", default_hashtags)

    api_key = get_project_ai_key(project, "gemini")
    if not api_key:
        raise ValueError("Gemini API key is not configured for this client.")
    from google import genai
    from google.genai import types

    client = genai.Client(api_key=api_key)
    resp = client.models.generate_content(
        model="gemini-2.5-flash",
        contents=f"{sys_prompt}\n\n{user_prompt}",
        config=types.GenerateContentConfig(response_mime_type="application/json"),
    )
    data = json.loads(resp.text or "{}")
    return data.get("caption", ""), data.get("hashtags", default_hashtags)


def _parse_carousel_slides(topic_prompt: str) -> Tuple[int, List[str], bool]:
    """Parses unique slide count (1..N), per-slide descriptions, and whether explicit per-slide markers were found."""
    parts = re.split(r"(?:^|\s)\d+\)\s*", topic_prompt.strip())
    slides = [p.strip(" ,.;:") for p in parts[1:] if p.strip()]
    if len(slides) >= 2:
        return len(slides), slides, True

    # Parse "Slide 1: ... Slides 2-3: ... Slide 4: ..." or "S1: ... S2: ..." and deduplicate repeated Slide N blocks
    slide_matches = list(
        re.finditer(
            r"\b(?:Slides?|S)\s*(\d+)(?:\s*[-–to]+\s*(\d+))?\s*[:\-–—]\s*",
            topic_prompt,
            re.IGNORECASE,
        )
    )
    if slide_matches:
        by_num: dict[int, str] = {}
        for idx, m in enumerate(slide_matches):
            start_n = int(m.group(1))
            end_n = int(m.group(2)) if m.group(2) else start_n
            next_start = slide_matches[idx + 1].start() if idx + 1 < len(slide_matches) else len(topic_prompt)
            raw_desc = topic_prompt[m.end():next_start]
            # Cut off trailing section headers like ". AI PROMPT (" or ". Headline:" or " /"
            raw_desc = re.split(r"\.\s*(?:AI PROMPT|Headline|Layout|Bottom bar)\b", raw_desc, maxsplit=1, flags=re.IGNORECASE)[0]
            desc = raw_desc.strip(" ,.;:/'")
            for n in range(start_n, end_n + 1):
                if n not in by_num and desc:
                    by_num[n] = desc
        if len(by_num) >= 2:
            ordered = [f"Slide {n}: {by_num[n]}" for n in sorted(by_num)]
            return len(ordered), ordered, True

    m = re.search(r"(\d+)\s*slides?", topic_prompt, re.IGNORECASE)
    if m:
        n = max(2, min(10, int(m.group(1))))
        return n, [f"{topic_prompt} — Slide {i + 1} of {n}" for i in range(n)], False
    return 3, [f"{topic_prompt} — Slide {i + 1}" for i in range(3)], False


def extract_carousel_slides(topic_prompt: str) -> Tuple[int, List[str]]:
    """Parses unique slide count (1..N) and per-slide descriptions from prompts."""
    count, slides, _ = _parse_carousel_slides(topic_prompt)
    return count, slides


def _plan_carousel_slides_with_ai(
    project: dict,
    provider: str,
    topic_prompt: str,
    slide_count: int,
    usage_out: Optional[dict] = None,
) -> List[str]:
    """Split an unsegmented carousel brief into distinct, non-overlapping per-slide prompts."""
    sys_msg = (
        f"You are an Instagram carousel creative director. Split the given carousel brief into exactly {slide_count} "
        "distinct, non-overlapping slide image prompts.\n"
        "CRITICAL RULES:\n"
        "1. Each slide MUST contain ONLY ONE focused headline/point/stat and its visual concept.\n"
        "2. NEVER repeat the full brief, all stats, or other slides' bullet points on every slide.\n"
        "3. Slide 1 must be a clean cover/hook slide (main title + hero visual, NO list of stats/points).\n"
        "4. Middle slides must each cover ONE distinct point/stat/feature.\n"
        "5. The final slide must be the closing/CTA slide.\n"
        "6. Return ONLY valid JSON: {\"slides\": [\"Slide 1: ...\", \"Slide 2: ...\", ...]} with exactly "
        f"{slide_count} strings."
    )
    user_msg = f"Carousel brief:\n{topic_prompt}"

    raw_json = ""
    if provider == "openai":
        api_key = get_project_ai_key(project, "openai")
        if api_key:
            try:
                from openai import OpenAI

                client = OpenAI(api_key=api_key)
                resp = client.chat.completions.create(
                    model="gpt-4o-mini",
                    messages=[
                        {"role": "system", "content": sys_msg},
                        {"role": "user", "content": user_msg},
                    ],
                    response_format={"type": "json_object"},
                )
                if usage_out is not None:
                    usage_out["calls"] = usage_out.get("calls", 0) + 1
                    usage_out["cost_usd"] = round(
                        usage_out.get("cost_usd", 0.0) + _estimate_openai_text_cost(resp), 4
                    )
                raw_json = resp.choices[0].message.content or ""
            except Exception:
                raw_json = ""

    if not raw_json:
        gemini_key = get_project_ai_key(project, "gemini")
        if gemini_key:
            try:
                from google import genai
                from google.genai import types

                client = genai.Client(api_key=gemini_key)
                resp = client.models.generate_content(
                    model="gemini-2.5-flash",
                    contents=f"{sys_msg}\n\n{user_msg}",
                    config=types.GenerateContentConfig(response_mime_type="application/json"),
                )
                raw_json = resp.text or ""
            except Exception:
                raw_json = ""

    if raw_json:
        try:
            data = json.loads(raw_json)
            slides = [str(s).strip() for s in (data.get("slides") or []) if str(s).strip()]
            if len(slides) >= 2:
                return slides[:slide_count] if len(slides) >= slide_count else slides
        except Exception:
            pass

    # Deterministic fallback: partition sentences/lines across slides instead of duplicating the entire brief
    chunks = [c.strip() for c in re.split(r"[\n•]+|(?<=[.!?])\s+", topic_prompt) if c.strip()]
    if len(chunks) >= slide_count:
        per = max(1, len(chunks) // slide_count)
        grouped = []
        for i in range(slide_count):
            start = i * per
            end = len(chunks) if i == slide_count - 1 else (i + 1) * per
            grouped.append(f"Slide {i + 1}: " + " ".join(chunks[start:end]))
        return grouped
    return [f"Slide {i + 1} of {slide_count}: {topic_prompt}" for i in range(slide_count)]


def generate_images_for_post(
    project: dict,
    project_id: int,
    post_id: int,
    provider: str,
    topic_prompt: str,
    brand_voice: str,
    post_type: str,
    count: int = 3,
    start_index: int = 0,
    _allow_fallback: bool = True,
    usage_out: Optional[dict] = None,
) -> List[str]:
    aspect = "9:16" if post_type in ("reel", "story") else "1:1"
    brand_gist = (project.get("brand_gist") or "").strip()
    brand_colors = (project.get("brand_colors") or "").strip()
    logo_bytes = _load_brand_logo_bytes(project.get("brand_logo_url", ""))
    clean_topic = _clean_prompt_text(topic_prompt)
    wants_mockup = any(
        kw in clean_topic.lower()
        for kw in ("mockup", "phone", "mobile", "screen", "ui ", "website", "browser", "app")
    )
    mockup_bytes_list = (
        [b for u in (project.get("brand_mockup_urls") or [])[:2] if (b := _load_brand_logo_bytes(u))]
        if wants_mockup
        else []
    )
    gist_parts = []
    if brand_gist:
        gist_parts.append(f"Brand context: {brand_gist}.")
    if brand_colors and "#" not in clean_topic and brand_colors not in brand_gist:
        gist_parts.append(f"Color palette: {brand_colors}.")
    if mockup_bytes_list:
        gist_parts.append(
            "Use the attached real website/app screenshot faithfully inside the phone or web mockup frame — do NOT invent fake unrelated website UI."
        )
    if logo_bytes:
        gist_parts.append(
            "Leave a clean, empty, uncluttered space in the top-left corner (no logo, no icon, no text there) so the exact brand logo can be overlaid cleanly."
        )
    gist_prefix = (" ".join(gist_parts) + " ") if gist_parts else ""
    quality_tail = "Rich editorial social media infographic design, crisp bold sans-serif typography, clean vector UI cards and realistic 3D/editorial illustrations, balanced whitespace, high-contrast readable text, modern Swiss-editorial layout, no distorted SVGs, no gibberish text, no watermarks."

    if post_type == "carousel":
        slide_count, slide_prompts, has_explicit = _parse_carousel_slides(clean_topic)
        if not has_explicit:
            slide_prompts = _plan_carousel_slides_with_ai(
                project, provider, clean_topic, slide_count, usage_out=usage_out
            )
            slide_count = len(slide_prompts)
        layout_match = re.search(r"Layout:\s*(.+)$", clean_topic, re.IGNORECASE)
        style_note = ""
        if layout_match:
            # Strip other Slide N references from the layout note
            layout_txt = re.sub(
                r"\b(?:Slides?|S)\s*\d+(?:\s*[-–to]+\s*\d+)?\s*[:\-–—][^.]*\.?",
                "",
                layout_match.group(1),
                flags=re.IGNORECASE,
            ).strip()
            if layout_txt:
                style_note = f" Visual style: {layout_txt}."
        prompts_to_gen = []
        for i, sp in enumerate(slide_prompts):
            for v in range(count):
                prompts_to_gen.append(
                    f"{gist_prefix}Design ONLY Slide {i + 1} of {slide_count} for an Instagram Carousel (var #{start_index + v + 1}). Focus EXCLUSIVELY on this single slide's content: {sp}. Render ONLY this slide's single headline/point and visual — do NOT cram other slides' content, numbered lists (S1, S2, S3...), or full-post summaries onto this image.{style_note} {quality_tail}"
                )
    elif post_type == "story":
        has_poll = bool(re.search(r"\bPoll\s*:", clean_topic, re.IGNORECASE))
        poll_note = (
            " Leave a clean, uncluttered open area in the lower-middle (around 60%-80% down) for an interactive Instagram Poll sticker — do NOT draw fake poll buttons."
            if has_poll
            else ""
        )
        prompts_to_gen = [
            f"{gist_prefix}Full-bleed vertical 9:16 Instagram Story (var #{start_index + idx + 1}): {clean_topic}. Keep generous 12% safe margins on left and right edges so no text or icons are cut off; no square borders.{poll_note} {quality_tail}"
            for idx in range(count)
        ]
    else:
        prompts_to_gen = [
            f"{gist_prefix}IG {post_type} visual (var #{start_index + idx + 1}): {clean_topic}. {quality_tail}"
            for idx in range(count)
        ]

    saved_urls: List[str] = []

    if provider == "openai":
        try:
            api_key = get_project_ai_key(project, "openai")
            if not api_key:
                raise ValueError("OpenAI API key is not configured for this client.")
            from openai import OpenAI

            client = OpenAI(api_key=api_key)
            size = "1024x1536" if post_type in ("reel", "story") else "1024x1024"

            def _gen_one_openai(idx: int, variant_prompt: str) -> str:
                resp = None
                last_err = None
                for img_model in ["gpt-image-2", "gpt-image-1", "dall-e-3"]:
                    try:
                        target_size = "1024x1792" if (img_model == "dall-e-3" and post_type in ("reel", "story")) else size
                        if mockup_bytes_list and img_model.startswith("gpt-image"):
                            try:
                                mock_file = BytesIO(mockup_bytes_list[0])
                                mock_file.name = "website_mockup.png"
                                resp = client.images.edit(
                                    model=img_model,
                                    image=mock_file,
                                    prompt=variant_prompt,
                                    n=1,
                                    size=target_size,
                                    quality="high",
                                )
                                break
                            except Exception:
                                pass
                        kwargs = {
                            "model": img_model,
                            "prompt": variant_prompt,
                            "n": 1,
                            "size": target_size,
                        }
                        if img_model.startswith("gpt-image"):
                            kwargs["quality"] = "high"
                        resp = client.images.generate(**kwargs)
                        if usage_out is not None:
                            usage_out["calls"] = usage_out.get("calls", 0) + 1
                            usage_out["cost_usd"] = round(
                                usage_out.get("cost_usd", 0.0)
                                + _estimate_openai_image_cost(img_model, target_size, kwargs.get("quality", "high")),
                                4,
                            )
                        break
                    except Exception as exc:
                        last_err = exc
                if resp is None:
                    raise last_err
                item = resp.data[0]
                if getattr(item, "b64_json", None):
                    raw = base64.b64decode(item.b64_json)
                elif getattr(item, "url", None):
                    raw = httpx.get(item.url, timeout=60.0).content
                else:
                    raise RuntimeError("OpenAI returned no image data.")
                return _save_image_bytes(
                    raw,
                    project_id,
                    f"post{post_id}_v{start_index + idx + 1}",
                    story_9_16=(post_type == "story"),
                    logo_bytes=logo_bytes,
                )

            for idx, vp in enumerate(prompts_to_gen):
                saved_urls.append(_gen_one_openai(idx, vp))
            return saved_urls
        except Exception:
            if _allow_fallback and get_project_ai_key(project, "gemini"):
                saved_urls.clear()
                return generate_images_for_post(
                    project=project,
                    project_id=project_id,
                    post_id=post_id,
                    provider="gemini",
                    topic_prompt=topic_prompt,
                    brand_voice=brand_voice,
                    post_type=post_type,
                    count=count,
                    start_index=start_index,
                    _allow_fallback=False,
                )
            raise

    # Gemini (gemini-2.5-flash-image)
    api_key = get_project_ai_key(project, "gemini")
    if not api_key:
        raise ValueError("Gemini API key is not configured for this client.")
    from google import genai
    from google.genai import types

    client = genai.Client(api_key=api_key)
    mockup_pils = [Image.open(BytesIO(b)) for b in mockup_bytes_list]
    try:
        for idx, variant_prompt in enumerate(prompts_to_gen):
            prompt_str = f"{variant_prompt} (aspect ratio {aspect})"
            contents = [*mockup_pils, prompt_str] if mockup_pils else prompt_str
            resp = client.models.generate_content(
                model="gemini-2.5-flash-image",
                contents=contents,
                config=types.GenerateContentConfig(response_modalities=["IMAGE"]),
            )
            raw = next(
                (p.inline_data.data for p in resp.candidates[0].content.parts if getattr(p, "inline_data", None)),
                None,
            )
            if not raw:
                raise RuntimeError("Gemini returned no image data.")
            saved_urls.append(
                _save_image_bytes(
                    raw,
                    project_id,
                    f"post{post_id}_v{start_index + idx + 1}",
                    strip_corner_watermark=True,
                    story_9_16=(post_type == "story"),
                    logo_bytes=logo_bytes,
                )
            )
        return saved_urls
    except Exception:
        if _allow_fallback and get_project_ai_key(project, "openai"):
            saved_urls.clear()
            return generate_images_for_post(
                project=project,
                project_id=project_id,
                post_id=post_id,
                provider="openai",
                topic_prompt=topic_prompt,
                brand_voice=brand_voice,
                post_type=post_type,
                count=count,
                start_index=start_index,
                _allow_fallback=False,
            )
        raise
