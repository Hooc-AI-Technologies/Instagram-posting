import base64
import json
import re
import uuid
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from typing import List, Tuple
import httpx
from PIL import Image, ImageOps
from app.config import MEDIA_DIR
from app.services.config_service import get_project_ai_key
from app.services.s3_service import upload_bytes_to_s3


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
        img = ImageOps.fit(img, (1080, 1920), method=Image.Resampling.LANCZOS)
    buf = BytesIO()
    img.save(buf, format="JPEG", quality=92)
    jpeg_bytes = buf.getvalue()
    out_path.write_bytes(jpeg_bytes)
    s3_url = upload_bytes_to_s3(
        jpeg_bytes, f"project_{project_id}/generated/{filename}", "image/jpeg"
    )
    return s3_url or f"/media/project_{project_id}/generated/{filename}"


def build_brand_gist(
    project: dict,
    what_we_do: str,
    identity: str,
    website: str,
    brand_voice: str,
) -> str:
    """Create a compact, cached 1-2 sentence prompt gist for every AI image/caption call."""
    parts = [p.strip() for p in [what_we_do, identity, f"Website: {website}" if website.strip() else "", brand_voice] if p and p.strip()]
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


def generate_caption_and_hashtags(
    project: dict,
    provider: str,
    topic_prompt: str,
    brand_voice: str,
    default_hashtags: str,
    post_type: str,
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


def extract_carousel_slides(topic_prompt: str) -> Tuple[int, List[str]]:
    """Parses slide count and per-slide descriptions from prompts like '3 slides: 1) ...' or 'Slide 1: ... Slides 2-3: ... Slide 4: ...'."""
    parts = re.split(r"(?:^|\s)\d+\)\s*", topic_prompt.strip())
    slides = [p.strip(" ,.;:") for p in parts[1:] if p.strip()]
    if slides:
        return len(slides), slides

    # Parse "Slide 1: ... Slides 2-3: ... Slide 4: ..."
    slide_matches = list(re.finditer(r"Slides?\s+(\d+)(?:\s*[-–to]+\s*(\d+))?\s*:\s*", topic_prompt, re.IGNORECASE))
    if slide_matches:
        expanded: List[str] = []
        for idx, m in enumerate(slide_matches):
            start_n = int(m.group(1))
            end_n = int(m.group(2)) if m.group(2) else start_n
            next_start = slide_matches[idx + 1].start() if idx + 1 < len(slide_matches) else len(topic_prompt)
            desc = topic_prompt[m.end():next_start].strip(" ,.;:")
            for n in range(start_n, end_n + 1):
                expanded.append(f"Slide {n}: {desc}")
        if expanded:
            return len(expanded), expanded

    m = re.search(r"(\d+)\s*slides?", topic_prompt, re.IGNORECASE)
    if m:
        n = max(2, min(10, int(m.group(1))))
        return n, [f"{topic_prompt} — Slide {i + 1} of {n}" for i in range(n)]
    return 3, [f"{topic_prompt} — Slide {i + 1}" for i in range(3)]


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
) -> List[str]:
    aspect = "9:16" if post_type in ("reel", "story") else "1:1"
    brand_gist = (project.get("brand_gist") or "").strip()
    gist_prefix = f"Brand context: {brand_gist}. " if brand_gist else ""
    if post_type == "carousel":
        slide_count, slide_prompts = extract_carousel_slides(topic_prompt)
        prompts_to_gen = []
        for i, sp in enumerate(slide_prompts):
            for v in range(count):
                prompts_to_gen.append(
                    f"{gist_prefix}IG carousel slide {i + 1}/{slide_count} (var #{start_index + v + 1}): {sp}. Clean, no watermarks."
                )
    elif post_type == "story":
        prompts_to_gen = [
            f"{gist_prefix}Full-bleed vertical 9:16 Instagram Story (var #{start_index + idx + 1}): {topic_prompt}. Edge-to-edge 9:16 portrait layout, no square borders, no watermarks."
            for idx in range(count)
        ]
    else:
        prompts_to_gen = [
            f"{gist_prefix}IG {post_type} visual (var #{start_index + idx + 1}): {topic_prompt}. Clean, no watermarks."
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
                        kwargs = {
                            "model": img_model,
                            "prompt": variant_prompt,
                            "n": 1,
                            "size": "1024x1792" if (img_model == "dall-e-3" and post_type in ("reel", "story")) else size,
                        }
                        if img_model.startswith("gpt-image"):
                            kwargs["quality"] = "high"
                        resp = client.images.generate(**kwargs)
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
                    raw, project_id, f"post{post_id}_v{start_index + idx + 1}", story_9_16=(post_type == "story")
                )

            with ThreadPoolExecutor(max_workers=min(len(prompts_to_gen), 9)) as pool:
                futures = [pool.submit(_gen_one_openai, idx, vp) for idx, vp in enumerate(prompts_to_gen)]
                saved_urls = [f.result() for f in futures]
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
    try:
        for idx, variant_prompt in enumerate(prompts_to_gen):
            resp = client.models.generate_content(
                model="gemini-2.5-flash-image",
                contents=f"{variant_prompt} (aspect ratio {aspect})",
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
