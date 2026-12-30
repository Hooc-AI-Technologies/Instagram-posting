import React, { useEffect, useState } from "react";
import {
  CheckSquare,
  Calendar,
  Upload,
  History,
  KeyRound,
  Key,
  Check,
  X,
  RefreshCw,
  Download,
  FileSpreadsheet,
  Instagram,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  ExternalLink,
  RotateCcw,
  Pencil,
  Eye,
  EyeOff,
  Pause,
  Play,
  Square,
  Maximize2,
  Building2,
} from "lucide-react";
import { api, apiUrl, mediaUrl } from "../api";
import { signInWithGooglePopup } from "../firebase";
import { useToast } from "./ToastContext";

function IgAvatar({ src, name, sizeClass = "w-8 h-8 text-xs" }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  if (src && !failed) {
    return (
      <img
        src={mediaUrl(src)}
        alt={name || "IG"}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${sizeClass} rounded-full object-cover border border-slate-200 shrink-0`}
      />
    );
  }
  return (
    <div
      className={`${sizeClass} rounded-full bg-gradient-to-tr from-amber-500 to-rose-500 text-white flex items-center justify-center font-bold shrink-0`}
    >
      {(name || "A")[0]?.toUpperCase()}
    </div>
  );
}

function ApprovalCard({ post, project, igProfilePic, canApprove, onAction }) {
  const { toast } = useToast();
  const options = post.generated_options || [];
  const slideCount = post.carousel_slides || 3;
  const isGroupedCarousel =
    post.post_type === "carousel" &&
    post.source_mode === "ai" &&
    options.length >= slideCount * 2;
  const perSlideOptions = isGroupedCarousel ? Math.floor(options.length / slideCount) : options.length;
  const genLimitReached = post.source_mode === "ai" && perSlideOptions >= 4;

  const [selected, setSelected] = useState(() => {
    if (post.selected_media?.length) return post.selected_media;
    if (isGroupedCarousel) {
      return Array.from({ length: slideCount }, (_, sIdx) => options[sIdx * perSlideOptions]).filter(Boolean);
    }
    if (post.post_type === "carousel") return options.slice(0, slideCount);
    return options.length ? [options[0]] : [];
  });

  function selectSlideOption(slideIdx, url) {
    setSelected((prev) => {
      const next = [...prev];
      while (next.length < slideCount) next.push(options[next.length * perSlideOptions] || "");
      next[slideIdx] = url;
      return next.filter(Boolean);
    });
  }
  const toLocalInput = (iso) => {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };

  const [caption, setCaption] = useState(post.caption || "");
  const [hashtags, setHashtags] = useState(post.hashtags || "");
  const [scheduledLocal, setScheduledLocal] = useState(() => toLocalInput(post.scheduled_at));
  const [showRescheduleModal, setShowRescheduleModal] = useState(false);
  const [rescheduleInput, setRescheduleInput] = useState("");
  const [rejectReason, setRejectReason] = useState("");
  const [showRejectBox, setShowRejectBox] = useState(false);
  const [showRegenBox, setShowRegenBox] = useState(false);
  const [editedPrompt, setEditedPrompt] = useState(post.topic_prompt || "");
  const [busy, setBusy] = useState(false);
  const [previewItem, setPreviewItem] = useState(null);
  const isStory = post.post_type === "story";

  useEffect(() => {
    setScheduledLocal(toLocalInput(post.scheduled_at));
  }, [post.scheduled_at]);

  function toggleMedia(url) {
    if (post.post_type === "carousel") {
      setSelected((prev) =>
        prev.includes(url) ? prev.filter((u) => u !== url) : [...prev, url]
      );
    } else {
      setSelected([url]);
    }
  }

  const isPastDate =
    !scheduledLocal || Number.isNaN(new Date(scheduledLocal).getTime()) || new Date(scheduledLocal).getTime() <= Date.now();

  async function submitApprove(scheduledIso) {
    setBusy(true);
    try {
      await api.approvePost(post.id, {
        selected_media: selected,
        caption: isStory ? "" : caption,
        hashtags: isStory ? "" : hashtags,
        scheduled_at: scheduledIso,
      });
      toast.success(`Post #${post.id} approved and scheduled.`);
      await onAction();
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove() {
    if (selected.length === 0) return toast.error("Select at least one image or video first.");
    const parsed = scheduledLocal ? new Date(scheduledLocal) : null;
    if (!parsed || Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
      // Suggest 15 minutes from now as a sensible default
      setRescheduleInput(toLocalInput(new Date(Date.now() + 15 * 60000).toISOString()));
      setShowRescheduleModal(true);
      return;
    }
    await submitApprove(parsed.toISOString());
  }

  async function handleGenerateMore() {
    setBusy(true);
    try {
      await api.generateMore(post.id);
      await onAction();
    } finally {
      setBusy(false);
    }
  }

  async function handleManualReplace(e) {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setBusy(true);
    try {
      await api.uploadPostMedia(post.id, files);
      await onAction();
    } finally {
      setBusy(false);
      e.target.value = "";
    }
  }

  async function handleRegenerate() {
    setBusy(true);
    try {
      await api.regeneratePost(post.id, editedPrompt);
      setShowRegenBox(false);
      await onAction();
    } finally {
      setBusy(false);
    }
  }

  async function handleReject() {
    setBusy(true);
    try {
      await api.rejectPost(post.id, rejectReason);
      setShowRejectBox(false);
      await onAction();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="flex items-center gap-2">
          <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold uppercase bg-indigo-50 text-indigo-700 border border-indigo-200">
            {post.post_type}
          </span>
          <span className="px-2 py-0.5 rounded-full text-[11px] bg-slate-100 text-slate-600">
            {post.source_mode === "ai" ? `AI (${post.ai_provider})` : "Manual Upload"}
          </span>
          {canApprove ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-slate-500">Scheduled:</span>
              <input
                type="datetime-local"
                value={scheduledLocal}
                onChange={(e) => setScheduledLocal(e.target.value)}
                disabled={busy}
                className={`px-2 py-1 rounded-lg border text-xs bg-slate-50 focus:bg-white focus:outline-none ${
                  isPastDate
                    ? "border-amber-300 text-amber-800 focus:border-amber-500"
                    : "border-slate-200 text-slate-700 focus:border-indigo-500"
                }`}
              />
              {isPastDate && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                  Past date
                </span>
              )}
            </div>
          ) : (
            <span className="text-xs text-slate-500">
              Scheduled: {new Date(post.scheduled_at).toLocaleString()}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {canApprove && (post.ai_api_calls > 0 || post.ai_cost_usd > 0) && (
            <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
              {post.ai_api_calls} API calls • ~${(post.ai_cost_usd || 0).toFixed(2)}
            </span>
          )}
          <span className="text-xs text-slate-400">
            Post #{post.id} {post.created_by_name ? `• by ${post.created_by_name}` : ""}
          </span>
        </div>
      </div>

      {post.topic_prompt && (
        <div className="text-xs text-slate-600 bg-slate-50 px-3 py-2 rounded-xl border border-slate-200">
          <span className="font-semibold text-slate-800">Prompt / Brief:</span> {post.topic_prompt}
        </div>
      )}

      <div>
        <div className="text-xs font-medium text-slate-700 mb-2">
          {isGroupedCarousel
            ? `Pick 1 option per slide (${slideCount} slides × ${perSlideOptions} options):`
            : post.post_type === "carousel"
              ? `Select ${slideCount} slides for Carousel (${selected.length}/${slideCount} selected):`
              : `Select 1 winning copy to approve (${options.length} generated):`}
        </div>
        {isGroupedCarousel ? (
          <div className="space-y-4">
            {Array.from({ length: slideCount }, (_, sIdx) => {
              const group = options.slice(sIdx * perSlideOptions, (sIdx + 1) * perSlideOptions);
              return (
                <div key={sIdx} className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2">
                  <div className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                    Slide {sIdx + 1}
                  </div>
                  <div className={`grid gap-3 ${perSlideOptions > 3 ? "grid-cols-2 sm:grid-cols-5" : "grid-cols-3"}`}>
                    {group.map((url, optIdx) => {
                      const isSelected = selected[sIdx] === url;
                      return (
                        <div
                          key={url}
                          onClick={() => selectSlideOption(sIdx, url)}
                          className={`relative cursor-pointer rounded-xl overflow-hidden border-2 transition aspect-square bg-slate-100 ${isSelected
                              ? "border-emerald-500 ring-2 ring-emerald-500/25"
                              : "border-slate-200 hover:border-slate-400"
                            }`}
                        >
                          <img src={mediaUrl(url)} alt={`Slide ${sIdx + 1} #${optIdx + 1}`} className="w-full h-full object-cover" />
                          <div className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-slate-900/75 text-[10px] font-semibold text-white">
                            #{optIdx + 1}
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPreviewItem({ url, label: `Slide ${sIdx + 1} • Option #${optIdx + 1}` });
                            }}
                            title="Open full size"
                            className="absolute bottom-1.5 right-1.5 p-1.5 rounded-lg bg-slate-900/75 hover:bg-slate-900 text-white shadow transition"
                          >
                            <Maximize2 className="w-3.5 h-3.5" />
                          </button>
                          {isSelected && (
                            <div className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-emerald-500 flex items-center justify-center text-white shadow">
                              <Check className="w-3.5 h-3.5" />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {options.map((url, idx) => {
              const isSelected = selected.includes(url);
              const isVideo = url.endsWith(".mp4") || url.endsWith(".mov") || url.endsWith(".webm");
              return (
                <div
                  key={url}
                  onClick={() => toggleMedia(url)}
                  className={`relative cursor-pointer rounded-xl overflow-hidden border-2 transition ${isStory ? "aspect-[9/16]" : "aspect-square"
                    } bg-slate-100 ${isSelected
                      ? "border-emerald-500 ring-2 ring-emerald-500/25"
                      : "border-slate-200 hover:border-slate-400"
                    }`}
                >
                  {isVideo ? (
                    <video src={mediaUrl(url)} className="w-full h-full object-cover" controls />
                  ) : (
                    <img
                      src={mediaUrl(url)}
                      alt={`Option ${idx + 1}`}
                      className={`w-full h-full ${isStory ? "object-contain bg-slate-950" : "object-cover"}`}
                    />
                  )}
                  <div className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-slate-900/75 text-[10px] font-semibold text-white">
                    #{idx + 1}
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPreviewItem({ url, label: `Option #${idx + 1}` });
                    }}
                    title="Open full size"
                    className="absolute bottom-1.5 right-1.5 p-1.5 rounded-lg bg-slate-900/75 hover:bg-slate-900 text-white shadow transition"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                  {isSelected && (
                    <div className="absolute top-1.5 right-1.5 w-5 h-5 rounded-full bg-emerald-500 flex items-center justify-center text-white shadow">
                      <Check className="w-3.5 h-3.5" />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {!isStory && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Caption ({caption.length}/2200)
              </label>
              <textarea
                rows={4}
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Hashtags</label>
              <textarea
                rows={2}
                value={hashtags}
                onChange={(e) => setHashtags(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-indigo-700 focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex flex-col justify-between">
            <div className="flex items-center gap-2 pb-2 border-b border-slate-200">
              <IgAvatar src={igProfilePic} name={project.ig_username || project.name} sizeClass="w-6 h-6 text-[10px]" />
              <span className="text-xs font-semibold text-slate-900">
                @{project.ig_username || "client_account"}
              </span>
            </div>
            <div className="py-2 text-xs text-slate-700 whitespace-pre-wrap line-clamp-5">
              <span className="font-semibold text-slate-900 mr-1.5">
                {project.ig_username || "client_account"}
              </span>
              {caption || <span className="text-slate-400 italic">No caption yet...</span>}
              {hashtags && <div className="text-indigo-600 mt-1">{hashtags}</div>}
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-100">
        <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700">
          <Upload className="w-3.5 h-3.5" /> Upload Manual
          <input
            type="file"
            multiple={post.post_type === "carousel"}
            accept={post.post_type === "reel" ? "video/*" : "image/*,video/*"}
            onChange={handleManualReplace}
            className="hidden"
          />
        </label>
        {post.source_mode === "ai" && !genLimitReached && (
          <button
            onClick={handleGenerateMore}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-xs font-medium text-indigo-700 border border-indigo-200 disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5" />{" "}
            {isGroupedCarousel ? "Generate 1 More / Slide" : "Generate 1 More"}
          </button>
        )}
        {post.source_mode === "ai" && !genLimitReached && (
          <button
            onClick={() => {
              setEditedPrompt(post.topic_prompt || "");
              setShowRegenBox((v) => !v);
            }}
            disabled={busy}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700 disabled:opacity-50"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Regenerate
          </button>
        )}
        {genLimitReached && (
          <span className="px-3 py-1.5 rounded-xl bg-slate-100 text-slate-500 text-[11px] font-medium">
            Limit reached (4/4) — pick above or Upload Manual
          </span>
        )}
        {canApprove ? (
          <>
            <button
              onClick={() => setShowRejectBox((v) => !v)}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-xs font-medium text-rose-700 border border-rose-200 disabled:opacity-50"
            >
              <X className="w-3.5 h-3.5" /> Reject
            </button>
            <button
              onClick={handleApprove}
              disabled={busy}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white shadow-sm disabled:opacity-50"
            >
              <Check className="w-4 h-4" /> Approve for Auto-Post
            </button>
          </>
        ) : (
          <span className="px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 text-xs font-medium">
            Waiting for Admin Approval
          </span>
        )}
      </div>

      {showRegenBox && (
        <div className="p-3 rounded-xl bg-indigo-50/70 border border-indigo-200 space-y-2">
          <div className="text-xs font-semibold text-indigo-900">Edit Prompt &amp; Regenerate</div>
          <textarea
            rows={3}
            value={editedPrompt}
            onChange={(e) => setEditedPrompt(e.target.value)}
            placeholder="Update visual prompt / brief before regenerating..."
            className="w-full px-3 py-2 rounded-lg bg-white border border-indigo-200 text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowRegenBox(false)}
              className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleRegenerate}
              disabled={busy || !editedPrompt.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white disabled:opacity-50"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Regenerate with Prompt
            </button>
          </div>
        </div>
      )}

      {showRejectBox && canApprove && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex flex-col sm:flex-row gap-2">
          <input
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Reason for rejection (sent to Content Creator)..."
            className="flex-1 px-3 py-2 rounded-lg bg-white border border-rose-200 text-xs text-slate-900"
          />
          <button
            onClick={handleReject}
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white"
          >
            Confirm Reject
          </button>
        </div>
      )}

      {showRescheduleModal && canApprove && (
        <div
          onClick={() => !busy && setShowRescheduleModal(false)}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-md w-full bg-white rounded-2xl shadow-2xl border border-slate-200 p-5 space-y-4"
          >
            <div className="flex items-start gap-3">
              <div className="p-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">Scheduled Time is in the Past</h3>
                <p className="text-xs text-slate-600 mt-1">
                  Post #{post.id} was scheduled for{" "}
                  <span className="font-medium text-slate-800">
                    {scheduledLocal ? new Date(scheduledLocal).toLocaleString() : new Date(post.scheduled_at).toLocaleString()}
                  </span>
                  , which has already passed. Choose when to publish it:
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-medium text-slate-700">New Publish Date &amp; Time</label>
              <input
                type="datetime-local"
                min={toLocalInput(new Date().toISOString())}
                value={rescheduleInput}
                onChange={(e) => setRescheduleInput(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:bg-white focus:outline-none focus:border-indigo-500"
              />
              <div className="flex flex-wrap gap-1.5 pt-1">
                {[
                  { label: "In 5 mins", addMs: 5 * 60000 },
                  { label: "In 1 hour", addMs: 60 * 60000 },
                  { label: "Tomorrow", addMs: 24 * 60 * 60000 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setRescheduleInput(toLocalInput(new Date(Date.now() + preset.addMs).toISOString()))}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-medium text-slate-700"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowRescheduleModal(false)}
                className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  const dt = rescheduleInput ? new Date(rescheduleInput) : null;
                  if (!dt || Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now()) {
                    toast.error("Please select a future date and time.");
                    return;
                  }
                  setScheduledLocal(rescheduleInput);
                  setShowRescheduleModal(false);
                  await submitApprove(dt.toISOString());
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white shadow-sm disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" /> Approve &amp; Schedule
              </button>
            </div>
          </div>
        </div>
      )}

      {previewItem && (
        <div
          onClick={() => setPreviewItem(null)}
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-3xl w-full bg-white rounded-2xl overflow-hidden shadow-2xl border border-slate-200"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
              <span className="text-xs font-semibold text-slate-800">
                Post #{post.id} • {previewItem.label}
              </span>
              <button
                type="button"
                onClick={() => setPreviewItem(null)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="bg-slate-950 flex items-center justify-center max-h-[80vh]">
              {previewItem.url.endsWith(".mp4") ||
                previewItem.url.endsWith(".mov") ||
                previewItem.url.endsWith(".webm") ? (
                <video src={mediaUrl(previewItem.url)} className="max-h-[80vh] w-auto" controls autoPlay />
              ) : (
                <img
                  src={mediaUrl(previewItem.url)}
                  alt={previewItem.label}
                  className="max-h-[80vh] w-auto object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function ProjectWorkspace({ project, currentUser, onRefreshProjects }) {
  const { toast, confirmDialog } = useToast();
  const canApprove = currentUser?.role === "super_admin" || currentUser?.role === "admin";
  const [tab, setTab] = useState("approval");
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [showSampleModal, setShowSampleModal] = useState(false);

  const [calDate, setCalDate] = useState("");
  const [calType, setCalType] = useState("photo");
  const [calProvider, setCalProvider] = useState("openai");
  const [calPrompt, setCalPrompt] = useState("");
  const [calCaption, setCalCaption] = useState("");
  const [calHashtags, setCalHashtags] = useState("");

  const [manDate, setManDate] = useState("");
  const [manType, setManType] = useState("photo");
  const [manCaption, setManCaption] = useState("");
  const [manHashtags, setManHashtags] = useState("");
  const [manFiles, setManFiles] = useState([]);
  const [manCover, setManCover] = useState(null);
  const [selectedHistoryPost, setSelectedHistoryPost] = useState(null);
  const [previewSlide, setPreviewSlide] = useState(0);
  const [editingHistory, setEditingHistory] = useState(false);
  const [editHistCaption, setEditHistCaption] = useState("");
  const [editHistHashtags, setEditHistHashtags] = useState("");
  const [editHistDate, setEditHistDate] = useState("");

  const [igProfile, setIgProfile] = useState(null);
  const [profileRequests, setProfileRequests] = useState([]);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [profFullName, setProfFullName] = useState("");
  const [profBio, setProfBio] = useState("");
  const [profUrl, setProfUrl] = useState("");
  const [savingProfile, setSavingProfile] = useState(false);

  const [igUser, setIgUser] = useState(project.ig_username || "");
  const [igPass, setIgPass] = useState("");
  const [ig2fa, setIg2fa] = useState("");
  const [quick2fa, setQuick2fa] = useState("");
  const [verifying2fa, setVerifying2fa] = useState(false);
  const [igTotpSecret, setIgTotpSecret] = useState("");
  const [igSessionId, setIgSessionId] = useState("");
  const cleanVoice = (v) => (v === "Modern, engaging, authentic brand voice." ? "" : v || "");
  const [brandVoice, setBrandVoice] = useState(() => cleanVoice(project.brand_voice));
  const [defaultHashtags, setDefaultHashtags] = useState(project.default_hashtags || "");
  const [brandWhatWeDo, setBrandWhatWeDo] = useState(project.brand_what_we_do || "");
  const [brandIdentity, setBrandIdentity] = useState(project.brand_identity || "");
  const [brandWebsite, setBrandWebsite] = useState(project.brand_website || "");
  const [brandColors, setBrandColors] = useState(project.brand_colors || "");
  const [uploadingLogo, setUploadingLogo] = useState(false);
  const [uploadingMockups, setUploadingMockups] = useState(false);
  const [savingBrand, setSavingBrand] = useState(false);
  const [brandRequests, setBrandRequests] = useState([]);
  const [geminiKey, setGeminiKey] = useState("");
  const [openaiKey, setOpenaiKey] = useState("");
  const [revealed, setRevealed] = useState({}); // { gemini_api_key: string, openai_api_key: string, ig_password: string }

  async function loadPosts() {
    setLoading(true);
    try {
      const [list, bReqs, pReqs] = await Promise.all([
        api.listPosts(project.id),
        api.listBrandRequests(project.id).catch(() => []),
        api.listIgProfileRequests(project.id).catch(() => []),
      ]);
      setPosts(list);
      setBrandRequests(bReqs);
      setProfileRequests(pReqs);
      if (project.ig_status === "connected" && !igProfile) {
        api.getIgProfile(project.id).then((prof) => {
          setIgProfile(prof);
          setProfFullName(prof.profile?.full_name || "");
          setProfBio(prof.profile?.biography || "");
          setProfUrl(prof.profile?.external_url || "");
        }).catch(() => { });
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setIgUser(project.ig_username || "");
    setIgPass("");
    setIg2fa("");
    setBrandVoice(cleanVoice(project.brand_voice));
    setDefaultHashtags(project.default_hashtags || "");
    setBrandWhatWeDo(project.brand_what_we_do || "");
    setBrandIdentity(project.brand_identity || "");
    setBrandWebsite(project.brand_website || "");
    setBrandColors(project.brand_colors || "");
    setGeminiKey("");
    setOpenaiKey("");
    setRevealed({});
    setSelectedHistoryPost(null);
    setEditingHistory(false);
    setIgProfile(null);
    loadPosts();
  }, [project.id]);

  async function refreshAll() {
    await Promise.all([loadPosts(), onRefreshProjects()]);
  }

  async function handleAddCalendarRow(e) {
    e.preventDefault();
    setError("");
    setNotice("");
    try {
      await api.addCalendarRow(project.id, {
        scheduled_at: new Date(calDate).toISOString(),
        post_type: calType,
        topic_prompt: calPrompt,
        ai_provider: calProvider,
        caption: calCaption,
        hashtags: calHashtags,
      });
      setCalPrompt("");
      setCalCaption("");
      setCalHashtags("");
      setNotice("Calendar entry added.");
      await refreshAll();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleSheetImport(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError("");
    setNotice("");
    try {
      const res = await api.importCalendarSheet(project.id, file);
      setNotice(`Imported ${res.length} calendar rows from "${file.name}".`);
      await refreshAll();
    } catch (err) {
      setError(err.message);
    } finally {
      e.target.value = "";
    }
  }

  async function handleGenerateOne(postId) {
    setError("");
    setNotice("Generating 5 AI copies...");
    try {
      await api.generateNow(postId);
      setNotice("Generated 5 AI copies! Moved to Approval Queue.");
      await refreshAll();
    } catch (err) {
      setNotice("");
      setError(err.message);
    }
  }

  async function handleManualUpload(e) {
    e.preventDefault();
    if (!manFiles.length) return setError("Please select media file(s).");
    setError("");
    setNotice("");
    const fd = new FormData();
    fd.append("scheduled_at", new Date(manDate).toISOString());
    fd.append("post_type", manType);
    fd.append("caption", manCaption);
    fd.append("hashtags", manHashtags);
    for (const f of manFiles) fd.append("files", f);
    if (manCover) fd.append("cover_image", manCover);

    try {
      await api.uploadManualPost(project.id, fd);
      setManCaption("");
      setManHashtags("");
      setManFiles([]);
      setManCover(null);
      setNotice("Manual post uploaded to Approval Queue.");
      await refreshAll();
      setTab("approval");
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleSaveIg(e) {
    e.preventDefault();
    setError("");
    setNotice("");
    try {
      const updated = await api.saveIgCredentials(project.id, {
        ig_username: igUser,
        ig_password: igPass || null,
        verification_code: ig2fa || null,
        ig_totp_secret: igTotpSecret.trim() || null,
        ig_sessionid: igSessionId.trim() || null,
      });
      setIgPass("");
      setIg2fa("");
      setIgTotpSecret("");
      setIgSessionId("");
      if (updated.ig_status === "connected") {
        setNotice(`Connected to @${updated.ig_username} and saved session!`);
      } else {
        setError(updated.ig_last_error || `Status: ${updated.ig_status}`);
      }
      await onRefreshProjects();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleUploadBrandLogo(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingLogo(true);
    setError("");
    try {
      const updated = await api.uploadBrandLogo(project.id, file);
      setBrandColors(updated.brand_colors || "");
      toast.success("Brand logo uploaded & visual colors extracted.");
      await refreshAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploadingLogo(false);
      e.target.value = "";
    }
  }

  async function handleUploadBrandMockups(e) {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setUploadingMockups(true);
    setError("");
    try {
      await api.uploadBrandMockups(project.id, files);
      toast.success(`Uploaded ${files.length} website screenshot(s) for mockups.`);
      await refreshAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setUploadingMockups(false);
      e.target.value = "";
    }
  }

  async function handleSaveBrand(e) {
    e.preventDefault();
    setSavingBrand(true);
    try {
      const payload = {
        brand_voice: brandVoice,
        default_hashtags: defaultHashtags,
        brand_what_we_do: brandWhatWeDo,
        brand_identity: brandIdentity,
        brand_website: brandWebsite,
        brand_colors: brandColors,
      };
      if (canApprove) {
        await api.updateProject(project.id, payload);
        toast.success("Brand identity saved & prompt gist cached.");
      } else {
        await api.requestBrandChange(project.id, payload);
        toast.success("Brand identity change sent to Admin for approval.");
      }
      await refreshAll();
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingBrand(false);
    }
  }

  async function handleToggleReveal(field) {
    if (revealed[field]) {
      setRevealed((prev) => {
        const copy = { ...prev };
        delete copy[field];
        return copy;
      });
      return;
    }
    setError("");
    try {
      const idToken = await signInWithGooglePopup();
      const res = await api.revealSecret(project.id, idToken, field);
      setRevealed((prev) => ({ ...prev, [field]: res.value || "" }));
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleSaveAiKeys(e) {
    e.preventDefault();
    setError("");
    setNotice("");
    const body = {};
    if (geminiKey.trim()) body.gemini_api_key = geminiKey.trim();
    if (openaiKey.trim()) body.openai_api_key = openaiKey.trim();
    await api.saveProjectAiKeys(project.id, body);
    setGeminiKey("");
    setOpenaiKey("");
    setRevealed((prev) => ({ ...prev, gemini_api_key: undefined, openai_api_key: undefined }));
    setNotice(`Encrypted AI API keys saved for ${project.name}.`);
    await onRefreshProjects();
  }

  const pendingPosts = posts.filter((p) => p.status === "PENDING_APPROVAL");
  const calendarPosts = posts.filter((p) => p.status === "NEEDS_GENERATION" || p.status === "GENERATING" || p.status === "PAUSED");
  const activeGenCount = posts.filter((p) => p.status === "NEEDS_GENERATION" || p.status === "GENERATING").length;
  const pausedCount = posts.filter((p) => p.status === "PAUSED").length;

  useEffect(() => {
    if (activeGenCount === 0) return;
    const timer = setInterval(() => {
      loadPosts();
      onRefreshProjects();
    }, 5000);
    return () => clearInterval(timer);
  }, [activeGenCount, project.id]);
  const rejectedPosts = posts.filter((p) => p.status === "REJECTED");
  const scheduledCount = posts.filter((p) => p.status === "APPROVED" || p.status === "PUBLISHING").length;
  const historyPosts = posts.filter((p) =>
    ["APPROVED", "PUBLISHING", "PUBLISHED", "FAILED", "REJECTED"].includes(p.status)
  );

  async function loadIgProfile() {
    setLoadingProfile(true);
    setError("");
    try {
      const [data, reqs] = await Promise.all([
        api.getIgProfile(project.id),
        api.listIgProfileRequests(project.id),
      ]);
      setIgProfile(data);
      setProfileRequests(reqs);
      setProfFullName(data.full_name || "");
      setProfBio(data.biography || "");
      setProfUrl(data.external_url || "");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoadingProfile(false);
    }
  }

  useEffect(() => {
    setNotice("");
    setError("");
    if (tab === "profile" && !igProfile && !loadingProfile) {
      loadIgProfile();
    }
  }, [tab, project.id]);

  useEffect(() => {
    if (!notice && !error) return;
    const t = setTimeout(() => {
      setNotice("");
      setError("");
    }, 6000);
    return () => clearTimeout(t);
  }, [notice, error]);

  const hasUnapprovedProfile = profileRequests.some((r) => r.status === "PENDING_APPROVAL");
  const hasUnapprovedBrand = brandRequests.some((r) => r.status === "PENDING_APPROVAL");

  const navItems = [
    { id: "approval", label: "Approval Queue", icon: CheckSquare, count: pendingPosts.length, hasAlert: pendingPosts.length > 0 },
    { id: "calendar", label: "Content Calendar", icon: Calendar, count: calendarPosts.length },
    { id: "manual", label: "Manual Upload", icon: Upload },
    { id: "history", label: "Scheduled & Logs", icon: History, count: scheduledCount },
    { id: "profile", label: "IG Profile", icon: Instagram, hasAlert: hasUnapprovedProfile },
    { id: "brand", label: "Brand Identity", icon: Building2, hasAlert: hasUnapprovedBrand },
    ...(canApprove ? [{ id: "credentials", label: "IG & AI Keys", icon: KeyRound }] : []),
  ];

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 flex flex-col md:flex-row gap-6">
      <aside className="w-full md:w-64 shrink-0 space-y-4">
        <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-sm">
          <div className="text-sm font-bold text-slate-900 truncate">{project.name}</div>
          <div className="text-xs text-slate-500 truncate mt-0.5">
            {project.ig_username ? `@${project.ig_username}` : "No IG linked"}
          </div>
          <div className="mt-3 flex items-center justify-between gap-2">
            {project.ig_status === "connected" ? (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700">
                <CheckCircle2 className="w-3.5 h-3.5" /> Connected
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-600">
                <AlertTriangle className="w-3.5 h-3.5" /> {project.ig_status}
              </span>
            )}
            <button
              onClick={() => api.exportProjectData(project.id, `${project.slug}_data.json`)}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[10px] font-medium text-slate-700"
              title="Download this client's MongoDB data"
            >
              <Download className="w-3 h-3" /> Export Data
            </button>
          </div>
          {canApprove && (
            <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-center justify-between text-[11px]">
              <span className="text-slate-500">AI Usage</span>
              <span className="font-semibold text-slate-800">
                {project.total_ai_calls || 0} calls • ~${(project.total_ai_cost_usd || 0).toFixed(2)}
              </span>
            </div>
          )}
        </div>

        <nav className="space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-semibold transition ${active
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "text-slate-600 hover:bg-white hover:text-slate-900 border border-transparent hover:border-slate-200"
                  }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                  {item.hasAlert && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${active ? "bg-rose-300" : "bg-rose-500"
                        }`}
                      title="Pending approval"
                    />
                  )}
                </span>
                {typeof item.count === "number" && (
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${active ? "bg-white/20 text-white" : "bg-slate-200 text-slate-700"
                      }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </aside>

      <div className="flex-1 min-w-0 space-y-5">
        {canApprove && project.ig_status === "challenge_required" && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!quick2fa.trim()) return;
              setVerifying2fa(true);
              setError("");
              try {
                const updated = await api.saveIgCredentials(project.id, {
                  ig_username: project.ig_username,
                  verification_code: quick2fa.trim(),
                });
                setQuick2fa("");
                if (updated.ig_status === "connected") {
                  toast.success(`Connected to @${updated.ig_username} and saved session!`);
                } else {
                  setError(updated.ig_last_error || `Status: ${updated.ig_status}`);
                }
                await refreshAll();
              } catch (err) {
                setError(err.message);
              } finally {
                setVerifying2fa(false);
              }
            }}
            className="rounded-2xl border border-amber-300 bg-amber-50 p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="space-y-0.5 min-w-0">
              <div className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                2FA / Authenticator Code Required for @{project.ig_username}
              </div>
              <p className="text-[11px] text-amber-800">
                {project.ig_last_error || "Enter the 6-digit code from your Authenticator app or email/SMS to connect."}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                value={quick2fa}
                onChange={(e) => setQuick2fa(e.target.value)}
                placeholder="6-digit code"
                maxLength={8}
                className="w-32 px-3 py-2 rounded-xl bg-white border border-amber-300 text-xs font-mono text-slate-900 focus:outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                disabled={verifying2fa || !quick2fa.trim()}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white disabled:opacity-50"
              >
                {verifying2fa ? "Verifying..." : "Verify & Connect"}
              </button>
            </div>
          </form>
        )}

        {notice && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs flex items-center justify-between">
            <span>{notice}</span>
            <button onClick={() => setNotice("")}><X className="w-3.5 h-3.5" /></button>
          </div>
        )}
        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center justify-between">
            <span>{error}</span>
            <button onClick={() => setError("")}><X className="w-3.5 h-3.5" /></button>
          </div>
        )}

        {tab === "approval" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900">Approval Queue</h2>
              <button
                onClick={refreshAll}
                className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-900 font-medium"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
              </button>
            </div>
            {pendingPosts.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
                No posts waiting for approval. Add rows in <b>Content Calendar</b> or upload in <b>Manual Upload</b>.
              </div>
            ) : (
              pendingPosts.map((post) => (
                <ApprovalCard
                  key={post.id}
                  post={post}
                  project={project}
                  igProfilePic={igProfile?.profile?.profile_pic_url || ""}
                  canApprove={canApprove}
                  onAction={refreshAll}
                />
              ))
            )}

            {rejectedPosts.length > 0 && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-rose-700 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" />
                    Rejected Posts ({rejectedPosts.length}) — Action Required
                  </div>
                    { canApprove && (
                      <button
                        onClick={async () => {
                          const ok = await confirmDialog({
                            title: "Clear Rejected Posts",
                            message: "Are you sure you want to permanently remove all rejected posts?",
                            confirmText: "Clear All",
                            danger: true,
                          });
                          if (!ok) return;
                          await api.clearRejected(project.id);
                          toast.success("All rejected posts cleared.");
                          await refreshAll();
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold"
                      >
                        <Trash2 className="w-3 h-3" /> Clear All
                      </button>
                    )}
                </div>
                {rejectedPosts.map((rp) => (
                  <div key={rp.id} className="p-3 rounded-xl bg-white border border-rose-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-semibold text-slate-900">Post #{rp.id} ({rp.post_type})</span>
                      <p className="text-rose-600 mt-0.5">{rp.rejection_reason || "Rejected by Admin"}</p>
                    </div>
                    <button
                      onClick={async () => {
                        await api.resubmitPost(rp.id, {});
                        await refreshAll();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
                    >
                      Resubmit for Approval
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "calendar" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <FileSpreadsheet className="w-5 h-5 text-emerald-600" />
                  Content Calendar Sheet (CSV / XLSX)
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowSampleModal(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700"
                >
                  <Eye className="w-3.5 h-3.5" /> View Sample Format
                </button>
                <a
                  href={apiUrl("/calendar/template")}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700"
                >
                  <Download className="w-3.5 h-3.5" /> Sample CSV
                </a>
                <label className="cursor-pointer inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white">
                  <Upload className="w-3.5 h-3.5" /> Import Sheet
                  <input type="file" accept=".csv,.xlsx,.xls" onChange={handleSheetImport} className="hidden" />
                </label>
              </div>
            </div>

            <form
              onSubmit={handleAddCalendarRow}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
            >
              <h3 className="text-sm font-semibold text-slate-900">Add Calendar Entry Manually</h3>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Scheduled Date & Time *</label>
                  <input
                    type="datetime-local"
                    required
                    value={calDate}
                    onChange={(e) => setCalDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Post Type</label>
                  <select
                    value={calType}
                    onChange={(e) => setCalType(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
                  >
                    <option value="photo">Single Photo</option>
                    <option value="carousel">Carousel</option>
                    <option value="reel">Reel</option>
                    <option value="story">Story (9:16)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">AI Provider (5 Copies)</label>
                  <select
                    value={calProvider}
                    onChange={(e) => setCalProvider(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
                  >
                    <option value="gemini">Google Gemini (Imagen 3)</option>
                    <option value="openai">OpenAI (GPT Image)</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">Visual Prompt / Topic *</label>
                <input
                  required
                  value={calPrompt}
                  onChange={(e) => setCalPrompt(e.target.value)}
                  placeholder="Describe the image/visual to generate 5 variations for..."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
                />
              </div>
              {calType !== "story" && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    value={calCaption}
                    onChange={(e) => setCalCaption(e.target.value)}
                    placeholder="Caption (optional — leave blank for AI)"
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
                  />
                  <input
                    value={calHashtags}
                    onChange={(e) => setCalHashtags(e.target.value)}
                    placeholder="Hashtags (optional — leave blank for AI)"
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
                  />
                </div>
              )}
              <div className="flex justify-end">
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                >
                  Add to Calendar
                </button>
              </div>
            </form>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  {activeGenCount > 0 && (
                    <RefreshCw className="w-4 h-4 text-indigo-600 animate-spin" />
                  )}
                  Generating Queue ({calendarPosts.length})
                </h3>
                {calendarPosts.length > 0 && (
                  <div className="flex items-center gap-2">
                    {activeGenCount > 0 && (
                      <button
                        onClick={async () => {
                          await api.pauseGeneration(project.id);
                          await refreshAll();
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 text-xs font-medium"
                      >
                        <Pause className="w-3.5 h-3.5" /> Pause All
                      </button>
                    )}
                    {pausedCount > 0 && (
                      <button
                        onClick={async () => {
                          await api.resumeGeneration(project.id);
                          await refreshAll();
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-medium"
                      >
                        <Play className="w-3.5 h-3.5" /> Resume All
                      </button>
                    )}
                    {canApprove && (
                      <button
                        onClick={async () => {
                          const ok = await confirmDialog({
                            title: "Stop & Clear Queue",
                            message: "Stop generation and remove all queued items from the calendar?",
                            confirmText: "Stop & Clear",
                            danger: true,
                          });
                          if (!ok) return;
                          await api.clearGeneration(project.id);
                          toast.success("Generation queue cleared.");
                          await refreshAll();
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-medium"
                      >
                        <Square className="w-3.5 h-3.5" /> Stop &amp; Clear
                      </button>
                    )}
                  </div>
                )}
              </div>
              {calendarPosts.map((p) => (
                <div
                  key={p.id}
                  className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-indigo-600 uppercase">{p.post_type}</span>
                      {p.status === "PAUSED" && (
                        <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-semibold">
                          PAUSED
                        </span>
                      )}
                      <span className="text-slate-300">•</span>
                      <span className="text-slate-700">{new Date(p.scheduled_at).toLocaleString()}</span>
                      <span className="text-slate-300">•</span>
                      <span className="text-slate-500">{p.ai_provider}</span>
                    </div>
                    <p className="text-xs text-slate-600 mt-1 truncate">{p.topic_prompt}</p>
                    {p.error_message && (
                      <p className="text-[11px] text-rose-600 mt-1">{p.error_message}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {p.status === "PAUSED" ? (
                      <button
                        onClick={async () => {
                          await api.resumePost(p.id);
                          await refreshAll();
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 text-xs font-medium"
                      >
                        <Play className="w-3.5 h-3.5" /> Resume
                      </button>
                    ) : (
                      <button
                        onClick={async () => {
                          await api.pausePost(p.id);
                          await refreshAll();
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-700 border border-amber-200 text-xs font-medium"
                      >
                        <Pause className="w-3.5 h-3.5" /> Pause
                      </button>
                    )}
                    <button
                      onClick={() => handleGenerateOne(p.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-xs font-medium"
                    >
                      <RefreshCw className="w-3.5 h-3.5" /> Generate Now
                    </button>
                    {canApprove && (
                      <button
                        onClick={async () => {
                          await api.deletePost(p.id);
                          await refreshAll();
                        }}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === "manual" && (
          <form
            onSubmit={handleManualUpload}
            className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4"
          >
            <h2 className="text-lg font-bold text-slate-900">Upload Photo, Carousel, or Reel</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-slate-600 mb-1">Scheduled Date & Time *</label>
                <input
                  type="datetime-local"
                  required
                  value={manDate}
                  onChange={(e) => setManDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">Post Type</label>
                <select
                  value={manType}
                  onChange={(e) => setManType(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
                >
                  <option value="photo">Single Photo</option>
                  <option value="carousel">Carousel (2-10 files)</option>
                  <option value="reel">Reel (Video)</option>
                  <option value="story">Story (9:16)</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs text-slate-600 mb-1">
                Media File(s) * {manType === "carousel" ? "(select multiple)" : ""}
              </label>
              <input
                type="file"
                required
                multiple={manType === "carousel"}
                accept={manType === "reel" ? "video/*" : "image/*,video/*"}
                onChange={(e) => setManFiles(Array.from(e.target.files || []))}
                className="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:bg-indigo-600 file:text-white file:text-xs"
              />
            </div>

            {manType === "reel" && (
              <div>
                <label className="block text-xs text-slate-600 mb-1">Reel Cover Image (optional)</label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(e) => setManCover(e.target.files?.[0] || null)}
                  className="w-full text-xs text-slate-600 file:mr-3 file:py-2 file:px-4 file:rounded-xl file:border-0 file:bg-slate-200 file:text-slate-700 file:text-xs"
                />
              </div>
            )}

            {manType !== "story" && (
              <>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Caption</label>
                  <textarea
                    rows={4}
                    value={manCaption}
                    onChange={(e) => setManCaption(e.target.value)}
                    placeholder="Write your Instagram caption..."
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-600 mb-1">Hashtags</label>
                  <input
                    value={manHashtags}
                    onChange={(e) => setManHashtags(e.target.value)}
                    placeholder="#brand #reels #instagram"
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-indigo-700"
                  />
                </div>
              </>
            )}
            <div className="flex justify-end">
              <button
                type="submit"
                className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
              >
                Send to Approval Queue
              </button>
            </div>
          </form>
        )}

        {tab === "history" && (
          selectedHistoryPost ? (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <button
                  onClick={() => setSelectedHistoryPost(null)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-medium text-slate-700"
                >
                  ← Back to Scheduled &amp; Logs
                </button>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-500">Post #{selectedHistoryPost.id}</span>
                  {canApprove && (
                    <>
                      {["FAILED", "PUBLISHING", "APPROVED"].includes(selectedHistoryPost.status) && (
                        <button
                          onClick={async () => {
                            await api.retryPost(selectedHistoryPost.id);
                            toast.success(`Post #${selectedHistoryPost.id} queued for publishing.`);
                            setSelectedHistoryPost(null);
                            await refreshAll();
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />{" "}
                          {selectedHistoryPost.status === "APPROVED" ? "Publish Now" : "Retry Publish"}
                        </button>
                      )}
                      <button
                        onClick={() => {
                          if (!editingHistory) {
                            setEditHistCaption(selectedHistoryPost.caption || "");
                            setEditHistHashtags(selectedHistoryPost.hashtags || "");
                            const d = new Date(selectedHistoryPost.scheduled_at);
                            const localIso = new Date(d.getTime() - d.getTimezoneOffset() * 60000)
                              .toISOString()
                              .slice(0, 16);
                            setEditHistDate(localIso);
                          }
                          setEditingHistory((v) => !v);
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-medium text-slate-700"
                      >
                        <Pencil className="w-3.5 h-3.5" /> {editingHistory ? "Cancel" : "Edit"}
                      </button>
                      <button
                        onClick={async () => {
                          const ok = await confirmDialog({
                            title: "Delete Post",
                            message: `Delete Post #${selectedHistoryPost.id}? This cannot be undone.`,
                            confirmText: "Delete Post",
                            danger: true,
                          });
                          if (!ok) return;
                          await api.deletePost(selectedHistoryPost.id);
                          toast.success(`Post #${selectedHistoryPost.id} deleted.`);
                          setSelectedHistoryPost(null);
                          await refreshAll();
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 hover:bg-rose-100 text-xs font-medium text-rose-700"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Delete
                      </button>
                    </>
                  )}
                </div>
              </div>

              {editingHistory && canApprove && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const updated = await api.updatePost(selectedHistoryPost.id, {
                      caption: editHistCaption,
                      hashtags: editHistHashtags,
                      scheduled_at: editHistDate ? new Date(editHistDate).toISOString() : undefined,
                    });
                    setSelectedHistoryPost(updated);
                    setEditingHistory(false);
                    await refreshAll();
                  }}
                  className="max-w-lg mx-auto rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
                >
                  <div className="text-xs font-bold text-slate-900">Edit Post #{selectedHistoryPost.id}</div>
                  <div>
                    <label className="block text-[11px] text-slate-600 mb-1">Scheduled Date &amp; Time</label>
                    <input
                      type="datetime-local"
                      value={editHistDate}
                      onChange={(e) => setEditHistDate(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900"
                    />
                  </div>
                  {selectedHistoryPost.post_type !== "story" && (
                    <>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Caption</label>
                        <textarea
                          rows={3}
                          value={editHistCaption}
                          onChange={(e) => setEditHistCaption(e.target.value)}
                          className="w-full px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-600 mb-1">Hashtags</label>
                        <input
                          value={editHistHashtags}
                          onChange={(e) => setEditHistHashtags(e.target.value)}
                          className="w-full px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-indigo-700"
                        />
                      </div>
                    </>
                  )}
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
                    >
                      Save Changes
                    </button>
                  </div>
                </form>
              )}

              <div className="max-w-lg mx-auto rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
                {/* Instagram Post Header */}
                <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <IgAvatar
                      src={igProfile?.profile?.profile_pic_url || ""}
                      name={project.ig_username || project.name}
                      sizeClass="w-8 h-8 text-xs"
                    />
                    <div>
                      <div className="text-xs font-bold text-slate-900">
                        @{project.ig_username || "client_account"}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {selectedHistoryPost.status === "PUBLISHED" ? "Published" : "Scheduled"}:{" "}
                        {new Date(selectedHistoryPost.scheduled_at).toLocaleString()}
                      </div>
                    </div>
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full font-semibold text-[10px] ${selectedHistoryPost.status === "PUBLISHED"
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                        : selectedHistoryPost.status === "APPROVED"
                          ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                          : selectedHistoryPost.status === "FAILED"
                            ? "bg-rose-50 text-rose-700 border border-rose-200"
                            : "bg-slate-100 text-slate-700"
                      }`}
                  >
                    {selectedHistoryPost.status}
                  </span>
                </div>

                {/* Media Viewer (Photo / Carousel / Reel / Story) */}
                {selectedHistoryPost.selected_media?.length > 0 && (
                  <div
                    className={`relative bg-slate-950 ${selectedHistoryPost.post_type === "story" ? "aspect-[9/16] max-h-[540px] mx-auto" : "aspect-square"
                      } flex items-center justify-center`}
                  >
                    {(() => {
                      const mediaList = selectedHistoryPost.selected_media;
                      const currentUrl = mediaList[Math.min(previewSlide, mediaList.length - 1)];
                      const isVideo =
                        currentUrl.endsWith(".mp4") ||
                        currentUrl.endsWith(".mov") ||
                        currentUrl.endsWith(".webm");
                      return isVideo ? (
                        <video src={mediaUrl(currentUrl)} className="w-full h-full object-contain" controls />
                      ) : (
                        <img
                          src={mediaUrl(currentUrl)}
                          alt=""
                          className={`w-full h-full ${
                            selectedHistoryPost.post_type === "story" ? "object-contain" : "object-cover"
                          }`}
                        />
                      );
                    })()}
                    {selectedHistoryPost.selected_media.length > 1 && (
                      <>
                        <button
                          onClick={() =>
                            setPreviewSlide((s) =>
                              s === 0 ? selectedHistoryPost.selected_media.length - 1 : s - 1
                            )
                          }
                          className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/60 text-white text-xs font-bold flex items-center justify-center hover:bg-black/80"
                        >
                          ‹
                        </button>
                        <button
                          onClick={() =>
                            setPreviewSlide((s) =>
                              (s + 1) % selectedHistoryPost.selected_media.length
                            )
                          }
                          className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/60 text-white text-xs font-bold flex items-center justify-center hover:bg-black/80"
                        >
                          ›
                        </button>
                        <div className="absolute bottom-2.5 left-1/2 -translate-x-1/2 flex gap-1.5">
                          {selectedHistoryPost.selected_media.map((_, idx) => (
                            <span
                              key={idx}
                              className={`w-1.5 h-1.5 rounded-full ${idx === previewSlide ? "bg-white" : "bg-white/40"
                                }`}
                            />
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {/* Full Caption & Hashtags */}
                <div className="p-4 space-y-3 text-xs">
                  {selectedHistoryPost.post_type !== "story" && (
                    <>
                      <div className="text-slate-800 whitespace-pre-wrap leading-relaxed">
                        <span className="font-bold text-slate-900 mr-1.5">
                          @{project.ig_username || "client_account"}
                        </span>
                        {selectedHistoryPost.caption || <span className="text-slate-400 italic">No caption</span>}
                      </div>
                      {selectedHistoryPost.hashtags && (
                        <div className="text-indigo-600 font-medium whitespace-pre-wrap">
                          {selectedHistoryPost.hashtags}
                        </div>
                      )}
                    </>
                  )}
                  {selectedHistoryPost.error_message && (
                    <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[11px]">
                      {selectedHistoryPost.error_message}
                    </div>
                  )}
                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between">
                    <span className="uppercase text-[11px] font-semibold text-slate-500">
                      Format: {selectedHistoryPost.post_type}
                    </span>
                    <div className="flex items-center gap-2">
                      {selectedHistoryPost.ig_permalink && (
                        <a
                          href={selectedHistoryPost.ig_permalink}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-medium"
                        >
                          View on Instagram <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                      {selectedHistoryPost.status === "FAILED" && canApprove && (
                        <button
                          onClick={async () => {
                            await api.retryPost(selectedHistoryPost.id);
                            setSelectedHistoryPost(null);
                            await refreshAll();
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 text-xs font-medium"
                        >
                          <RotateCcw className="w-3 h-3" /> Retry
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <h2 className="text-lg font-bold text-slate-900">Scheduled & Published Posts</h2>
              {historyPosts.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
                  No approved or published posts yet.
                </div>
              ) : (
                historyPosts.map((p) => (
                  <div
                    key={p.id}
                    onClick={() => {
                      setPreviewSlide(0);
                      setSelectedHistoryPost(p);
                    }}
                    className="cursor-pointer rounded-xl border border-slate-200 bg-white hover:border-indigo-400 p-4 shadow-sm flex flex-wrap items-center justify-between gap-4 transition"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {p.selected_media?.[0] && (
                        <img
                          src={mediaUrl(p.selected_media[0])}
                          alt=""
                          className="w-12 h-12 rounded-lg object-cover bg-slate-100 shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <span
                            className={`px-2 py-0.5 rounded-full font-semibold text-[10px] ${p.status === "PUBLISHED"
                                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                : p.status === "APPROVED"
                                  ? "bg-indigo-50 text-indigo-700 border border-indigo-200"
                                  : p.status === "FAILED"
                                    ? "bg-rose-50 text-rose-700 border border-rose-200"
                                    : "bg-slate-100 text-slate-700"
                              }`}
                          >
                            {p.status}
                          </span>
                          <span className="uppercase text-slate-500">{p.post_type}</span>
                          <span className="text-slate-400">
                            {new Date(p.scheduled_at).toLocaleString()}
                          </span>
                        </div>
                        <p className="text-xs text-slate-700 truncate mt-1 max-w-md">
                          {p.caption || p.topic_prompt}
                        </p>
                        {p.error_message && (
                          <p className="text-[11px] text-rose-600 mt-1">{p.error_message}</p>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      {canApprove && (
                        <button
                          onClick={async (e) => {
                            e.stopPropagation();
                            const ok = await confirmDialog({
                              title: "Delete Post",
                              message: `Delete Post #${p.id}? This cannot be undone.`,
                              confirmText: "Delete Post",
                              danger: true,
                            });
                            if (!ok) return;
                            await api.deletePost(p.id);
                            toast.success(`Post #${p.id} deleted.`);
                            await refreshAll();
                          }}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                          title="Delete post"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                      <span className="text-xs font-medium text-indigo-600">View Post →</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          )
        )}

        {tab === "profile" && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                <Instagram className="w-5 h-5 text-rose-500" />
                Live Instagram Profile
              </h2>
              <button
                onClick={loadIgProfile}
                disabled={loadingProfile}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-50 text-xs font-medium text-slate-700"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingProfile ? "animate-spin" : ""}`} />
                Refresh Profile
              </button>
            </div>

            {loadingProfile && !igProfile ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
                Loading Instagram profile &amp; existing posts...
              </div>
            ) : igProfile ? (
              <>
                <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm flex flex-col sm:flex-row gap-6 items-start">
                  <div className="flex flex-col items-center gap-2 shrink-0">
                    <img
                      src={mediaUrl(igProfile.profile_pic_url)}
                      alt={igProfile.username}
                      referrerPolicy="no-referrer"
                      className="w-24 h-24 rounded-full object-cover border border-slate-200 bg-slate-100"
                    />
                    <label className="cursor-pointer px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-medium text-slate-700">
                      {canApprove ? "Change Photo" : "Request Photo Change"}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          setSavingProfile(true);
                          setError("");
                          try {
                            if (canApprove) {
                              await api.uploadIgProfilePhoto(project.id, f);
                              setNotice("Instagram profile photo updated.");
                            } else {
                              await api.requestIgProfilePhoto(project.id, f);
                              setNotice("Profile photo change request sent to Admin for approval.");
                            }
                            await loadIgProfile();
                          } catch (err) {
                            setError(err.message);
                          } finally {
                            setSavingProfile(false);
                            e.target.value = "";
                          }
                        }}
                      />
                    </label>
                  </div>

                  <div className="flex-1 min-w-0 space-y-4 w-full">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-base font-bold text-slate-900">@{igProfile.username}</span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200">
                            {igProfile.is_private ? "Private" : "Public"}
                          </span>
                        </div>
                        <div className="flex items-center gap-4 mt-1 text-xs text-slate-600">
                          <span><b>{igProfile.media_count}</b> posts</span>
                          <span><b>{igProfile.follower_count}</b> followers</span>
                          <span><b>{igProfile.following_count}</b> following</span>
                        </div>
                      </div>
                      <a
                        href={`https://www.instagram.com/${igProfile.username}/`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-medium text-indigo-600"
                      >
                        Public Profile <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>

                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        setSavingProfile(true);
                        setError("");
                        try {
                          if (canApprove) {
                            const updated = await api.updateIgProfile(project.id, {
                              full_name: profFullName,
                              biography: profBio,
                              external_url: profUrl,
                            });
                            setIgProfile(updated);
                            setNotice("Instagram profile updated.");
                          } else {
                            await api.requestIgProfileChange(project.id, {
                              full_name: profFullName,
                              biography: profBio,
                              external_url: profUrl,
                            });
                            setNotice("Profile change request sent to Admin for approval.");
                            await loadIgProfile();
                          }
                        } catch (err) {
                          setError(err.message);
                        } finally {
                          setSavingProfile(false);
                        }
                      }}
                      className="space-y-3 pt-2 border-t border-slate-100"
                    >
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">Full Name</label>
                          <input
                            value={profFullName}
                            onChange={(e) => setProfFullName(e.target.value)}
                            className="w-full px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">Website / Link</label>
                          <input
                            value={profUrl}
                            onChange={(e) => setProfUrl(e.target.value)}
                            placeholder="https://..."
                            className="w-full px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">Bio</label>
                        <textarea
                          rows={2}
                          value={profBio}
                          onChange={(e) => setProfBio(e.target.value)}
                          className="w-full px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900"
                        />
                      </div>
                      <div className="flex justify-end">
                        <button
                          type="submit"
                          disabled={savingProfile}
                          className="px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold disabled:opacity-50"
                        >
                          {savingProfile
                            ? "Submitting..."
                            : canApprove
                              ? "Save Profile"
                              : "Request Profile Change"}
                        </button>
                      </div>
                    </form>
                  </div>
                </div>

                {/* Pending Profile Change Requests */}
                {profileRequests.filter((r) => r.status === "PENDING_APPROVAL").length > 0 && (
                  <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 space-y-3">
                    <div className="text-xs font-bold text-amber-800">
                      Pending Profile Change Requests ({profileRequests.filter((r) => r.status === "PENDING_APPROVAL").length})
                    </div>
                    {profileRequests
                      .filter((r) => r.status === "PENDING_APPROVAL")
                      .map((r) => (
                        <div
                          key={r.id}
                          className="rounded-xl bg-white border border-amber-200 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                        >
                          <div className="flex items-center gap-3">
                            {r.photo_url && (
                              <img
                                src={mediaUrl(r.photo_url)}
                                alt=""
                                className="w-12 h-12 rounded-full object-cover border border-slate-200"
                              />
                            )}
                            <div>
                              <div className="font-semibold text-slate-900">
                                Requested by {r.requested_by_name}
                              </div>
                              {r.photo_url ? (
                                <div className="text-slate-600 mt-0.5">New Profile Photo</div>
                              ) : (
                                <div className="text-slate-600 mt-0.5 space-y-0.5">
                                  <div><b>Name:</b> {r.full_name}</div>
                                  <div><b>Bio:</b> {r.biography}</div>
                                  {r.external_url && <div><b>Link:</b> {r.external_url}</div>}
                                </div>
                              )}
                            </div>
                          </div>
                          {canApprove ? (
                            <div className="flex items-center gap-2">
                              <button
                                onClick={async () => {
                                  await api.rejectIgProfileRequest(r.id);
                                  await loadIgProfile();
                                }}
                                className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-medium"
                              >
                                Reject
                              </button>
                              <button
                                onClick={async () => {
                                  setSavingProfile(true);
                                  try {
                                    await api.approveIgProfileRequest(r.id);
                                    setNotice("Profile change approved and applied to Instagram.");
                                    await loadIgProfile();
                                  } catch (err) {
                                    setError(err.message);
                                  } finally {
                                    setSavingProfile(false);
                                  }
                                }}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                              >
                                Approve &amp; Apply to IG
                              </button>
                            </div>
                          ) : (
                            <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 text-[11px] font-medium">
                              Waiting for Admin Approval
                            </span>
                          )}
                        </div>
                      ))}
                  </div>
                )}

                {/* Existing Instagram Posts Grid */}
                <div className="space-y-3">
                  <h3 className="text-sm font-bold text-slate-900">
                    Existing Instagram Posts ({igProfile.posts?.length || 0})
                  </h3>
                  {igProfile.posts?.length === 0 ? (
                    <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-xs text-slate-500">
                      No posts on this Instagram account yet.
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                      {igProfile.posts.map((mp) => (
                        <a
                          key={mp.id}
                          href={mp.permalink}
                          target="_blank"
                          rel="noreferrer"
                          className="group relative aspect-square rounded-xl overflow-hidden border border-slate-200 bg-slate-100"
                        >
                          {mp.thumbnail_url ? (
                            <img
                              src={mp.thumbnail_url}
                              alt=""
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover group-hover:scale-105 transition"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-xs text-slate-400">
                              Post
                            </div>
                          )}
                          <div className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 transition p-3 flex flex-col justify-between text-white text-xs">
                            <p className="line-clamp-4">{mp.caption_text || "No caption"}</p>
                            <div className="flex items-center gap-3 font-semibold text-[11px]">
                              <span>♥ {mp.like_count}</span>
                              <span>💬 {mp.comment_count}</span>
                            </div>
                          </div>
                        </a>
                      ))}
                    </div>
                  )}
                </div>
              </>
            ) : null}
          </div>
        )}

        {tab === "brand" && (
          <div className="space-y-6">
            <form
              onSubmit={handleSaveBrand}
              className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm space-y-4"
            >
              <div>
                <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-indigo-600" />
                  Brand Identity &amp; Prompt Context
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {canApprove
                    ? "A compact gist is cached once and prepended to every AI image & caption prompt so outputs stay on-brand."
                    : "Submit changes below — an Admin or Super Admin will review and approve them."}
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  {project.brand_logo_url ? (
                    <img
                      src={mediaUrl(project.brand_logo_url)}
                      alt="Brand Logo"
                      className="w-14 h-14 rounded-xl object-contain bg-white border border-slate-200 p-1 shrink-0"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-xl bg-white border border-dashed border-slate-300 flex items-center justify-center text-[11px] text-slate-400 shrink-0">
                      No Logo
                    </div>
                  )}
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-slate-800">Brand Logo &amp; Auto Color Palette</div>
                    {brandColors ? (
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {brandColors
                          .split(",")
                          .map((c) => c.trim())
                          .filter(Boolean)
                          .map((hex) => (
                            <span
                              key={hex}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-slate-200 text-[10px] font-mono text-slate-700"
                            >
                              <span
                                className="w-2.5 h-2.5 rounded-full border border-slate-300"
                                style={{ backgroundColor: hex }}
                              />
                              {hex}
                            </span>
                          ))}
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-500">
                        Upload a logo to extract visual colors and embed it into generated posts.
                      </div>
                    )}
                  </div>
                </div>
                {canApprove && (
                  <label className="cursor-pointer inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-700 shrink-0">
                    <Upload className="w-3.5 h-3.5" />
                    {uploadingLogo ? "Uploading..." : project.brand_logo_url ? "Change Brand Logo" : "Upload Brand Logo"}
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingLogo}
                      onChange={handleUploadBrandLogo}
                      className="hidden"
                    />
                  </label>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-semibold text-slate-800">
                      Website Screenshots (Used in Phone &amp; Web Mockup Posts)
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Upload mobile/desktop screenshots of your site so mockup posts display your real UI.
                    </div>
                  </div>
                  {canApprove && (
                    <div className="flex items-center gap-2 shrink-0">
                      {(project.brand_mockup_urls || []).length > 0 && (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.clearBrandMockups(project.id);
                            toast.info("Cleared mockup screenshots.");
                            await refreshAll();
                          }}
                          className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-xs font-semibold text-rose-700"
                        >
                          Clear
                        </button>
                      )}
                      <label className="cursor-pointer inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-700">
                        <Upload className="w-3.5 h-3.5" />
                        {uploadingMockups ? "Uploading..." : "Upload Screenshots"}
                        <input
                          type="file"
                          multiple
                          accept="image/*"
                          disabled={uploadingMockups}
                          onChange={handleUploadBrandMockups}
                          className="hidden"
                        />
                      </label>
                    </div>
                  )}
                </div>
                {(project.brand_mockup_urls || []).length > 0 && (
                  <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
                    {project.brand_mockup_urls.map((url, idx) => (
                      <img
                        key={url + idx}
                        src={mediaUrl(url)}
                        alt={`Website mockup ${idx + 1}`}
                        className="h-24 w-auto rounded-lg border border-slate-200 bg-white object-contain shrink-0"
                      />
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Brand Colors (Hex)
                </label>
                <input
                  value={brandColors}
                  onChange={(e) => setBrandColors(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono text-slate-900 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  What This Brand Does
                </label>
                <textarea
                  rows={3}
                  value={brandWhatWeDo}
                  onChange={(e) => setBrandWhatWeDo(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Visual Identity, Colors &amp; What to Avoid
                </label>
                <textarea
                  rows={3}
                  value={brandIdentity}
                  onChange={(e) => setBrandIdentity(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Website</label>
                  <input
                    value={brandWebsite}
                    onChange={(e) => setBrandWebsite(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Brand Voice</label>
                  <input
                    value={brandVoice}
                    onChange={(e) => setBrandVoice(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Default Hashtags</label>
                <input
                  value={defaultHashtags}
                  onChange={(e) => setDefaultHashtags(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-indigo-700 focus:outline-none focus:border-indigo-500"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingBrand}
                  className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {savingBrand
                    ? canApprove
                      ? "Caching Gist..."
                      : "Submitting..."
                    : canApprove
                      ? "Save & Cache Prompt Gist"
                      : "Submit for Admin Approval"}
                </button>
              </div>
            </form>

            <div className="rounded-2xl border border-indigo-200 bg-indigo-50/60 p-5 space-y-1.5">
              <div className="text-xs font-bold text-indigo-900">Cached Prompt Gist (Injected into AI Prompts)</div>
              <p className="text-xs text-indigo-800 leading-relaxed">
                {project.brand_gist ? (
                  project.brand_gist
                ) : (
                  <span className="text-indigo-500 italic">
                    No cached gist yet. Fill in the fields above and save to generate one.
                  </span>
                )}
              </p>
            </div>

            {brandRequests.length > 0 && (
              <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
                <div className="text-xs font-bold text-slate-900">Brand Identity Change Requests</div>
                <div className="space-y-2.5">
                  {brandRequests.map((req) => (
                    <div
                      key={req.id}
                      className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-slate-900">
                            Requested by {req.requested_by_name}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${req.status === "APPROVED"
                                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                : req.status === "REJECTED"
                                  ? "bg-rose-50 text-rose-700 border border-rose-200"
                                  : "bg-amber-50 text-amber-700 border border-amber-200"
                              }`}
                          >
                            {req.status}
                          </span>
                        </div>
                        {req.brand_what_we_do && (
                          <div className="text-slate-700 line-clamp-2">
                            <b>What it does:</b> {req.brand_what_we_do}
                          </div>
                        )}
                        {req.brand_identity && (
                          <div className="text-slate-600 line-clamp-2">
                            <b>Identity:</b> {req.brand_identity}
                          </div>
                        )}
                        {req.brand_website && (
                          <div className="text-slate-600">
                            <b>Website:</b> {req.brand_website}
                          </div>
                        )}
                        {req.rejection_reason && (
                          <div className="text-rose-600">{req.rejection_reason}</div>
                        )}
                      </div>
                      {canApprove && req.status === "PENDING_APPROVAL" && (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={async () => {
                              await api.approveBrandRequest(req.id);
                              toast.success("Brand identity approved & gist cached.");
                              await refreshAll();
                            }}
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold"
                          >
                            Approve &amp; Save
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.rejectBrandRequest(req.id);
                              toast.info("Brand identity request rejected.");
                              await refreshAll();
                            }}
                            className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold"
                          >
                            Reject
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === "credentials" && canApprove && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form
              onSubmit={handleSaveIg}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
            >
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Instagram className="w-5 h-5 text-rose-500" />
                Client Instagram Login (Encrypted)
              </h2>
              {project.ig_last_error && (
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs">
                  {project.ig_last_error}
                </div>
              )}
              <div>
                <label className="block text-xs text-slate-600 mb-1">Instagram Username (ID) *</label>
                <input
                  required
                  value={igUser}
                  onChange={(e) => setIgUser(e.target.value)}
                  placeholder="client_ig_handle"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="flex items-center justify-between text-xs text-slate-600 mb-1">
                  <span>Instagram Password {!project.ig_has_password && "*"}</span>
                  {project.ig_has_password && (
                    <span className="text-emerald-600 font-medium">Saved (encrypted)</span>
                  )}
                </label>
                <div className="relative">
                  <input
                    type={revealed.ig_password ? "text" : "password"}
                    required={!project.ig_has_password}
                    value={revealed.ig_password ?? (igPass || (project.ig_has_password ? "••••••••••••••••" : ""))}
                    onFocus={() => {
                      if (!revealed.ig_password && !igPass && project.ig_has_password) setIgPass("");
                    }}
                    onChange={(e) => {
                      setRevealed((p) => ({ ...p, ig_password: undefined }));
                      setIgPass(e.target.value);
                    }}
                    placeholder="••••••••"
                    className="w-full pl-3 pr-9 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
                  />
                  {project.ig_has_password && (
                    <button
                      type="button"
                      onClick={() => handleToggleReveal("ig_password")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      title="Verify with Google to reveal password"
                    >
                      {revealed.ig_password ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  )}
                </div>
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">2FA Code (only if prompted)</label>
                <input
                  value={ig2fa}
                  onChange={(e) => setIg2fa(e.target.value)}
                  placeholder="6-digit code"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-600 mb-1">
                  2FA Authenticator Secret Key (optional — auto-generates 6-digit codes)
                </label>
                <input
                  value={igTotpSecret}
                  onChange={(e) => setIgTotpSecret(e.target.value)}
                  placeholder="Base32 2FA setup key"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono text-slate-900"
                />
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-xs font-medium text-slate-700">
                    Manual Web Login &amp; <code className="text-[11px]">sessionid</code> Cookie
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      window.open(
                        "https://www.instagram.com/accounts/login/",
                        "ig_manual_login",
                        "width=480,height=720"
                      )
                    }
                    className="px-2.5 py-1 rounded-lg bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 text-[11px] font-semibold"
                  >
                    Open Instagram Login →
                  </button>
                </div>
                <input
                  value={igSessionId}
                  onChange={(e) => setIgSessionId(e.target.value)}
                  placeholder="Paste instagram.com sessionid cookie..."
                  className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-mono text-slate-900"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
              >
                Save & Verify Instagram Session
              </button>
            </form>

            <form
              onSubmit={handleSaveAiKeys}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4 flex flex-col justify-between"
            >
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                    <Key className="w-5 h-5 text-indigo-600" />
                    Client AI API Keys ({project.name})
                  </h2>
                  <span className="text-[11px] text-slate-500">
                    Encrypted &amp; isolated
                  </span>
                </div>
                <div>
                  <label className="flex items-center justify-between text-xs text-slate-600 mb-1">
                    <span>Gemini API Key</span>
                    <span className={project.gemini_configured ? "text-emerald-600 font-semibold" : "text-slate-400"}>
                      {project.gemini_configured ? "Configured" : "Not Set"}
                    </span>
                  </label>
                  <div className="relative">
                    <input
                      type={revealed.gemini_api_key ? "text" : "password"}
                      value={revealed.gemini_api_key ?? (geminiKey || (project.gemini_configured ? "••••••••••••••••••••••••" : ""))}
                      onChange={(e) => {
                        setRevealed((p) => ({ ...p, gemini_api_key: undefined }));
                        setGeminiKey(e.target.value);
                      }}
                      placeholder="AIza..."
                      className="w-full pl-3 pr-9 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
                    />
                    {project.gemini_configured && (
                      <button
                        type="button"
                        onClick={() => handleToggleReveal("gemini_api_key")}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                        title="Verify with Google to reveal key"
                      >
                        {revealed.gemini_api_key ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    )}
                  </div>
                </div>
                <div>
                  <label className="flex items-center justify-between text-xs text-slate-600 mb-1">
                    <span>OpenAI API Key</span>
                    <span className={project.openai_configured ? "text-emerald-600 font-semibold" : "text-slate-400"}>
                      {project.openai_configured ? "Configured" : "Not Set"}
                    </span>
                  </label>
                  <div className="relative">
                    <input
                      type={revealed.openai_api_key ? "text" : "password"}
                      value={revealed.openai_api_key ?? (openaiKey || (project.openai_configured ? "••••••••••••••••••••••••" : ""))}
                      onChange={(e) => {
                        setRevealed((p) => ({ ...p, openai_api_key: undefined }));
                        setOpenaiKey(e.target.value);
                      }}
                      placeholder="sk-..."
                      className="w-full pl-3 pr-9 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-900"
                    />
                    {project.openai_configured && (
                      <button
                        type="button"
                        onClick={() => handleToggleReveal("openai_api_key")}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                        title="Verify with Google to reveal key"
                      >
                        {revealed.openai_api_key ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <button
                type="submit"
                className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
              >
                Save Client AI Keys
              </button>
            </form>
          </div>
        )}
      </div>
      {showSampleModal && (
        <div
          onClick={() => setShowSampleModal(false)}
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-6xl max-h-[88vh] flex flex-col rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
                  Content Calendar Sheet Format (14 Columns)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Supports .xlsx and .csv. Title/banner rows above the header row are automatically skipped.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={apiUrl("/calendar/template")}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
                >
                  <Download className="w-3.5 h-3.5" /> Download Sample CSV
                </a>
                <button
                  type="button"
                  onClick={() => setShowSampleModal(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="p-5 overflow-auto space-y-4">
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="min-w-full text-left text-[11px]">
                  <thead className="bg-slate-900 text-white">
                    <tr>
                      {[
                        "Date",
                        "Day",
                        "Posting Time (IST)",
                        "Content Type",
                        "ID / Post #",
                        "Phase / Pillar",
                        "Format",
                        "Headline / Hook (On-Image Text)",
                        "Visual Layout & Colors",
                        "AI Visual Prompt & Concept (Copy-Paste)",
                        "Caption (Copy-Paste)",
                        "Hashtags",
                        "Story Sticker / Highlight Action",
                        "Status",
                      ].map((col) => (
                        <th key={col} className="px-3 py-2.5 font-semibold whitespace-nowrap">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 bg-white">
                    <tr className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 whitespace-nowrap font-medium text-slate-900">2026-12-26</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">Saturday</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">09:00 AM IST</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 font-semibold">Feed Post</span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">Post 01</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">Phase 1: Launch</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">Single Graphic (1080x1350)</td>
                      <td className="px-3 py-2.5 min-w-[180px] text-slate-700">KNOW WHO TO CALL FIRST.</td>
                      <td className="px-3 py-2.5 min-w-[180px] text-slate-600">Deep Navy (#0F172A) canvas with Crimson tag</td>
                      <td className="px-3 py-2.5 min-w-[240px] bg-indigo-50/40 text-slate-800">
                        Flat front-facing 4:5 Instagram Single Graphic (1080x1350) on deep navy (#0F172A)...
                      </td>
                      <td className="px-3 py-2.5 min-w-[200px] text-slate-700">
                        Keep verified emergency contacts ready before you need them.
                      </td>
                      <td className="px-3 py-2.5 min-w-[160px] text-indigo-700">#TopThreeInCity #Verified</td>
                      <td className="px-3 py-2.5 min-w-[160px] text-slate-600">Share to Story with Poll</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-emerald-700 font-medium">Scheduled</td>
                    </tr>
                    <tr className="bg-amber-50/40 hover:bg-amber-50/70">
                      <td className="px-3 py-2.5 whitespace-nowrap font-medium text-slate-900">2026-12-26</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">Saturday</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">11:30 AM IST</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">Daily Story</span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">Story 01</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">Daily Engagement</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">Static Story (1080x1920)</td>
                      <td className="px-3 py-2.5 min-w-[180px] text-slate-700">Why We Built Top Three in City</td>
                      <td className="px-3 py-2.5 min-w-[180px] text-slate-600">Navy &amp; Off-White 9:16 template</td>
                      <td className="px-3 py-2.5 min-w-[240px] bg-indigo-50/40 text-slate-800">
                        Vertical 9:16 Instagram Story graphic on deep navy (#0F172A)...
                      </td>
                      <td className="px-3 py-2.5 min-w-[200px] text-slate-400 italic">N/A (Stories have no caption)</td>
                      <td className="px-3 py-2.5 min-w-[160px] text-slate-400 italic">N/A</td>
                      <td className="px-3 py-2.5 min-w-[160px] text-slate-600">Poll Sticker</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-emerald-700 font-medium">Scheduled</td>
                    </tr>
                    <tr className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 whitespace-nowrap font-medium text-slate-900">2026-12-26</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">Saturday</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">02:00 PM IST</td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 font-semibold">Feed Post</span>
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">Post 02</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-600">Walkthrough</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-slate-700">Carousel (3 Slides)</td>
                      <td className="px-3 py-2.5 min-w-[180px] text-slate-700">
                        Slide 1: 3 Steps... / Slide 2: Pick City / Slide 3: Call Top 3
                      </td>
                      <td className="px-3 py-2.5 min-w-[180px] text-slate-600">Off-White (#F8FAFC) infographic</td>
                      <td className="px-3 py-2.5 min-w-[240px] bg-indigo-50/40 text-slate-800">
                        Slide 1: Title card. Slide 2: Select city. Slide 3: Call Top 3 directly.
                      </td>
                      <td className="px-3 py-2.5 min-w-[200px] text-slate-700">
                        No clutter—just the Top 3 verified providers in your city.
                      </td>
                      <td className="px-3 py-2.5 min-w-[160px] text-indigo-700">#HowItWorks #TopThreeInCity</td>
                      <td className="px-3 py-2.5 min-w-[160px] text-slate-600">Share Slide 1 to Story</td>
                      <td className="px-3 py-2.5 whitespace-nowrap text-emerald-700 font-medium">Scheduled</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="font-semibold text-slate-900">Date &amp; Time</div>
                  <p className="text-slate-600 mt-1">
                    Uses <strong>Date</strong> + <strong>Posting Time (IST)</strong> (e.g. <code>09:00 AM IST</code>).
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="font-semibold text-slate-900">Format Detection</div>
                  <p className="text-slate-600 mt-1">
                    <strong>Carousel (N Slides)</strong> generates N×3 options; <strong>Story</strong> generates 9:16 with no caption/hashtags.
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="font-semibold text-slate-900">AI Prompt Column</div>
                  <p className="text-slate-600 mt-1">
                    Reads <strong>AI Visual Prompt &amp; Concept (Copy-Paste)</strong> first, falling back to Visual/Topic columns.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
