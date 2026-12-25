import React, { useState } from "react";
import {
  Plus,
  Instagram,
  CheckCircle2,
  AlertTriangle,
  Clock,
  Trash2,
  FolderKanban,
} from "lucide-react";
import { api } from "../api";
import { useToast } from "./ToastContext";

export default function ProjectsOverview({ projects, currentUser, onSelectProject, onRefresh }) {
  const { toast, confirmDialog } = useToast();
  const canCreate = currentUser?.role === "super_admin" || currentUser?.role === "admin";
  const canDelete = currentUser?.role === "super_admin";

  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [platform, setPlatform] = useState("");
  const [igUsername, setIgUsername] = useState("");
  const [igPassword, setIgPassword] = useState("");
  const [ig2fa, setIg2fa] = useState("");
  const [igTotpSecret, setIgTotpSecret] = useState("");
  const [igSessionId, setIgSessionId] = useState("");
  const [saving, setSaving] = useState(false);
  const [creationStep, setCreationStep] = useState(0);
  const [pending2faProject, setPending2faProject] = useState(null);
  const [error, setError] = useState("");

  async function handleCreate(e) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setCreationStep(1);
    setError("");
    try {
      const created = await api.createProject({
        name: name.trim(),
        client_name: name.trim(),
      });
      if (igUsername.trim() && (igPassword || igSessionId.trim())) {
        setCreationStep(2);
        const updated = await api.saveIgCredentials(created.id, {
          ig_username: igUsername.trim(),
          ig_password: igPassword || null,
          verification_code: ig2fa.trim() || null,
          ig_totp_secret: igTotpSecret.trim() || null,
          ig_sessionid: igSessionId.trim() || null,
        });
        if (updated.ig_status === "challenge_required") {
          await onRefresh();
          setPending2faProject(updated);
          setIg2fa("");
          setError(updated.ig_last_error || "Enter the 6-digit Authenticator code to finish connecting.");
          return;
        }
      }
      setCreationStep(3);
      await onRefresh();
      setName("");
      setPlatform("");
      setIgUsername("");
      setIgPassword("");
      setIg2fa("");
      setIgTotpSecret("");
      setIgSessionId("");
      setPending2faProject(null);
      setShowCreate(false);
      onSelectProject(created.id);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
      setCreationStep(0);
    }
  }

  async function handleDelete(e, id, projName) {
    e.stopPropagation();
    const ok = await confirmDialog({
      title: "Delete Project",
      message: `Delete project "${projName}" and all its scheduled/generated posts? This cannot be undone.`,
      confirmText: "Delete Project",
      danger: true,
    });
    if (!ok) return;
    await api.deleteProject(id);
    toast.success(`Project "${projName}" deleted.`);
    await onRefresh();
  }

  function openCreateModal() {
    setName("");
    setPlatform("");
    setIgUsername("");
    setIgPassword("");
    setIg2fa("");
    setIgTotpSecret("");
    setIgSessionId("");
    setPending2faProject(null);
    setError("");
    setShowCreate(true);
  }

  const totalPending = projects.reduce((s, p) => s + (p.pending_count || 0), 0);
  const totalGen = projects.reduce((s, p) => s + (p.needs_generation_count || 0), 0);
  const totalPublished = projects.reduce((s, p) => s + (p.published_count || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2.5">
            <FolderKanban className="w-6 h-6 text-indigo-600" />
            Client Projects
          </h1>
        </div>
        {canCreate && (
          <button
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-medium text-sm transition shadow-sm"
          >
            <Plus className="w-4 h-4" />
            Add Client Project
          </button>
        )}
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Total Clients</div>
          <div className="text-2xl font-bold text-slate-900 mt-1">{projects.length}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Pending Approval</div>
          <div className="text-2xl font-bold text-amber-600 mt-1">{totalPending}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Queued for AI</div>
          <div className="text-2xl font-bold text-indigo-600 mt-1">{totalGen}</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-slate-500">Published Posts</div>
          <div className="text-2xl font-bold text-emerald-600 mt-1">{totalPublished}</div>
        </div>
      </div>

      {projects.length === 0 ? (
        <div className="border border-dashed border-slate-300 rounded-2xl p-12 text-center bg-white">
          <Instagram className="w-10 h-10 text-indigo-600 mx-auto mb-3" />
          <h2 className="text-lg font-semibold text-slate-900">No client projects yet</h2>
          <p className="text-slate-500 text-sm mt-1 mb-5">
            Create your first client project to connect an Instagram account and upload a content calendar.
          </p>
          {canCreate && (
            <button
              onClick={openCreateModal}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium"
            >
              <Plus className="w-4 h-4" /> Create First Project
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {projects.map((p) => (
            <div
              key={p.id}
              onClick={() => onSelectProject(p.id)}
              className="group cursor-pointer rounded-2xl border border-slate-200 bg-white hover:border-indigo-400 hover:shadow-md p-5 transition flex flex-col justify-between shadow-sm"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-semibold text-slate-900 group-hover:text-indigo-600 transition">
                      {p.name}
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {p.client_name || p.slug}
                    </p>
                  </div>
                  {canDelete && (
                    <button
                      onClick={(e) => handleDelete(e, p.id, p.name)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                      title="Delete project"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="mt-4 flex items-center gap-2 text-xs">
                  {p.ig_status === "connected" ? (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                      <CheckCircle2 className="w-3.5 h-3.5" /> @{p.ig_username}
                    </span>
                  ) : p.ig_username ? (
                    <div className="space-y-1">
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-50 text-amber-700 border border-amber-200 font-medium">
                        <AlertTriangle className="w-3.5 h-3.5" /> @{p.ig_username} ({p.ig_status})
                      </span>
                      {p.ig_last_error && (
                        <p className="text-[11px] text-rose-600 line-clamp-2">{p.ig_last_error}</p>
                      )}
                    </div>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-100 text-slate-600 border border-slate-200">
                      <Instagram className="w-3.5 h-3.5" /> IG Not Connected
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 mt-5 pt-4 border-t border-slate-100 text-center">
                  <div className="rounded-xl bg-slate-50 p-2">
                    <div className="text-base font-bold text-amber-600">{p.pending_count}</div>
                    <div className="text-[11px] text-slate-500 flex items-center justify-center gap-1">
                      <Clock className="w-3 h-3" /> Approval
                    </div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-2">
                    <div className="text-base font-bold text-indigo-600">{p.needs_generation_count}</div>
                    <div className="text-[11px] text-slate-500">To Gen</div>
                  </div>
                  <div className="rounded-xl bg-slate-50 p-2">
                    <div className="text-base font-bold text-emerald-600">{p.published_count}</div>
                    <div className="text-[11px] text-slate-500">Posted</div>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {showCreate && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
          {saving ? (
            <div className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-8 shadow-2xl space-y-6 text-center">
              <div className="w-12 h-12 rounded-full border-4 border-indigo-100 border-t-indigo-600 animate-spin mx-auto" />
              <div>
                <h2 className="text-lg font-bold text-slate-900">Setting up "{name}"</h2>
                <p className="text-xs text-slate-500 mt-1">Please wait while we provision your client workspace</p>
              </div>
              <div className="space-y-3 text-left text-xs bg-slate-50 rounded-xl p-4 border border-slate-200">
                <div className="flex items-center gap-2.5">
                  {creationStep > 1 ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <div className="w-4 h-4 rounded-full border-2 border-indigo-600 border-t-transparent animate-spin shrink-0" />
                  )}
                  <span className={creationStep > 1 ? "text-slate-900 font-medium" : "text-indigo-700 font-medium"}>
                    Creating project &amp; MongoDB collection folder
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  {creationStep > 2 ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : creationStep === 2 ? (
                    <div className="w-4 h-4 rounded-full border-2 border-indigo-600 border-t-transparent animate-spin shrink-0" />
                  ) : (
                    <div className="w-4 h-4 rounded-full border-2 border-slate-300 shrink-0" />
                  )}
                  <span className={creationStep === 2 ? "text-indigo-700 font-medium" : creationStep > 2 ? "text-slate-900 font-medium" : "text-slate-400"}>
                    Verifying @{igUsername} on Instagram
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  {creationStep >= 3 ? (
                    <div className="w-4 h-4 rounded-full border-2 border-indigo-600 border-t-transparent animate-spin shrink-0" />
                  ) : (
                    <div className="w-4 h-4 rounded-full border-2 border-slate-300 shrink-0" />
                  )}
                  <span className={creationStep >= 3 ? "text-indigo-700 font-medium" : "text-slate-400"}>
                    Opening client panel
                  </span>
                </div>
              </div>
            </div>
          ) : pending2faProject ? (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!ig2fa.trim()) return;
              setSaving(true);
              setError("");
              try {
                const updated = await api.saveIgCredentials(pending2faProject.id, {
                  ig_username: pending2faProject.ig_username,
                  verification_code: ig2fa.trim(),
                });
                await onRefresh();
                if (updated.ig_status === "connected") {
                  const pid = pending2faProject.id;
                  setPending2faProject(null);
                  setIg2fa("");
                  setShowCreate(false);
                  onSelectProject(pid);
                } else {
                  setError(updated.ig_last_error || `Status: ${updated.ig_status}`);
                }
              } catch (err) {
                setError(err.message);
              } finally {
                setSaving(false);
              }
            }}
            className="w-full max-w-md rounded-2xl bg-white border border-slate-200 p-6 shadow-2xl space-y-4"
          >
            <h2 className="text-lg font-bold text-slate-900">Enter 2FA Authenticator Code</h2>
            <p className="text-xs text-slate-600">
              Project <b>{pending2faProject.name}</b> was created. Enter the 6-digit code from your Authenticator app (or email/SMS) for <b>@{pending2faProject.ig_username}</b>.
            </p>
            {error && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs">
                {error}
              </div>
            )}
            <input
              required
              autoFocus
              value={ig2fa}
              onChange={(e) => setIg2fa(e.target.value)}
              placeholder="6-digit code"
              maxLength={8}
              className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm font-mono text-slate-900 focus:outline-none focus:border-indigo-500"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  const pid = pending2faProject.id;
                  setPending2faProject(null);
                  setIg2fa("");
                  setShowCreate(false);
                  onSelectProject(pid);
                }}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700"
              >
                Skip for Now
              </button>
              <button
                type="submit"
                disabled={!ig2fa.trim()}
                className="px-5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white disabled:opacity-50"
              >
                Verify &amp; Connect
              </button>
            </div>
          </form>
          ) : (
          <form
            onSubmit={handleCreate}
            className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 p-6 shadow-2xl space-y-4"
          >
            <h2 className="text-lg font-bold text-slate-900">Create New Client Project</h2>
            {error && (
              <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
                {error}
              </div>
            )}
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Project Name *</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Brew & Bean Coffee"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Social Media Profile *</label>
              <select
                required
                value={platform}
                onChange={(e) => setPlatform(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-indigo-500"
              >
                <option value="">Select platform...</option>
                <option value="instagram">Instagram</option>
              </select>
            </div>
            {name.trim() && platform === "instagram" && (
              <div className="space-y-4 pt-1 border-t border-slate-100">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Instagram Username *</label>
                  <input
                    required
                    value={igUsername}
                    onChange={(e) => setIgUsername(e.target.value)}
                    placeholder="client_ig_handle"
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Instagram Password {!igSessionId.trim() && "*"}
                  </label>
                  <input
                    type="password"
                    required={!igSessionId.trim()}
                    value={igPassword}
                    onChange={(e) => setIgPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 focus:outline-none focus:border-indigo-500"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Authenticator 2FA Code (optional)
                    </label>
                    <input
                      value={ig2fa}
                      onChange={(e) => setIg2fa(e.target.value)}
                      placeholder="6-digit code"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono text-slate-900 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      2FA Secret Key (optional)
                    </label>
                    <input
                      value={igTotpSecret}
                      onChange={(e) => setIgTotpSecret(e.target.value)}
                      placeholder="Base32 2FA key (auto-TOTP)"
                      className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-mono text-slate-900 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                </div>
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800">
                      Manual Web Login &amp; Store Session
                    </span>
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
                    placeholder="Paste sessionid cookie after logging in (optional)"
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-mono text-slate-900 focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-sm text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-sm font-medium text-white disabled:opacity-50"
              >
                {saving ? "Creating..." : "Create Project"}
              </button>
            </div>
          </form>
          )}
        </div>
      )}
    </div>
  );
}
