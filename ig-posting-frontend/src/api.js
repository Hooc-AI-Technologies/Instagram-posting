const API_ORIGIN = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");
const BASE = `${API_ORIGIN}/api`;
const TOKEN_KEY = "instaflow_token";

export function getToken() {
  return localStorage.getItem(TOKEN_KEY) || "";
}

export function setToken(token) {
  if (token) localStorage.setItem(TOKEN_KEY, token);
  else localStorage.removeItem(TOKEN_KEY);
}

export function mediaUrl(path) {
  if (!path) return "";
  if (path.startsWith("http://") || path.startsWith("https://")) return path;
  return `${API_ORIGIN}${path.startsWith("/") ? "" : "/"}${path}`;
}

export function apiUrl(path) {
  return `${BASE}${path.startsWith("/") ? "" : "/"}${path}`;
}

async function req(path, options = {}) {
  const token = getToken();
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (options.body && !(options.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(`${BASE}${path}`, { ...options, headers });
  if (res.status === 401) {
    setToken("");
    window.dispatchEvent(new Event("auth:expired"));
  }
  if (!res.ok) {
    let msg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      msg = data.detail || msg;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json();
}

export const api = {
  bootstrapStatus: () => req("/auth/bootstrap-status"),
  googleLogin: (id_token) =>
    req("/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id_token }),
    }),
  me: () => req("/auth/me"),

  listUsers: () => req("/users"),
  createUser: (body) =>
    req("/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  updateUser: (id, body) =>
    req(`/users/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  deleteUser: (id) => req(`/users/${id}`, { method: "DELETE" }),
  getUserActivity: (id) => req(`/users/${id}/activity`),
  getAuditLogs: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.action) qs.set("action", params.action);
    if (params.project_id) qs.set("project_id", params.project_id);
    const s = qs.toString();
    return req(`/audit-logs${s ? `?${s}` : ""}`);
  },

  listNotifications: () => req("/notifications"),
  markAllNotificationsRead: () =>
    req("/notifications/read-all", { method: "POST" }),

  getSettings: () => req("/settings"),
  updateSettings: (body) =>
    req("/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),

  listProjects: () => req("/projects"),
  createProject: (body) =>
    req("/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  updateProject: (id, body) =>
    req(`/projects/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  deleteProject: (id) => req(`/projects/${id}`, { method: "DELETE" }),
  exportProjectData: async (id, filename) => {
    const token = getToken();
    const res = await fetch(apiUrl(`/projects/${id}/export`), {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error("Export failed");
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || `client_${id}_export.json`;
    a.click();
    URL.revokeObjectURL(url);
  },
  saveIgCredentials: (id, body) =>
    req(`/projects/${id}/ig-credentials`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  saveProjectAiKeys: (id, body) =>
    req(`/projects/${id}/ai-keys`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  revealSecret: (id, id_token, field) =>
    req(`/projects/${id}/reveal-secret`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id_token, field }),
    }),
  pauseGeneration: (id) => req(`/projects/${id}/generation/pause`, { method: "POST" }),
  resumeGeneration: (id) => req(`/projects/${id}/generation/resume`, { method: "POST" }),
  clearGeneration: (id) => req(`/projects/${id}/generation/clear`, { method: "POST" }),
  clearRejected: (id) => req(`/projects/${id}/rejected/clear`, { method: "POST" }),
  getIgProfile: (id) => req(`/projects/${id}/ig-profile`),
  updateIgProfile: (id, body) =>
    req(`/projects/${id}/ig-profile`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  uploadIgProfilePhoto: (id, file) => {
    const fd = new FormData();
    fd.append("file", file);
    return req(`/projects/${id}/ig-profile/photo`, {
      method: "POST",
      body: fd,
    });
  },
  listIgProfileRequests: (id) => req(`/projects/${id}/ig-profile/requests`),
  requestIgProfileChange: (id, body) =>
    req(`/projects/${id}/ig-profile/requests`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  requestIgProfilePhoto: (id, file) => {
    const fd = new FormData();
    fd.append("file", file);
    return req(`/projects/${id}/ig-profile/photo-request`, {
      method: "POST",
      body: fd,
    });
  },
  approveIgProfileRequest: (reqId) =>
    req(`/ig-profile-requests/${reqId}/approve`, { method: "POST" }),
  rejectIgProfileRequest: (reqId, reason = "") =>
    req(`/ig-profile-requests/${reqId}/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    }),
  listBrandRequests: (id) => req(`/projects/${id}/brand/requests`),
  requestBrandChange: (id, data) =>
    req(`/projects/${id}/brand/requests`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  approveBrandRequest: (reqId) =>
    req(`/brand-requests/${reqId}/approve`, { method: "POST" }),
  rejectBrandRequest: (reqId, reason = "") =>
    req(`/brand-requests/${reqId}/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    }),
  uploadBrandLogo: (id, file) => {
    const fd = new FormData();
    fd.append("file", file);
    return req(`/projects/${id}/brand/logo`, {
      method: "POST",
      body: fd,
    });
  },
  uploadBrandMockups: (id, files) => {
    const fd = new FormData();
    for (const f of files) fd.append("files", f);
    return req(`/projects/${id}/brand/mockups`, {
      method: "POST",
      body: fd,
    });
  },
  clearBrandMockups: (id) =>
    req(`/projects/${id}/brand/mockups`, { method: "DELETE" }),
  pausePost: (postId) => req(`/posts/${postId}/pause`, { method: "POST" }),
  resumePost: (postId) => req(`/posts/${postId}/resume`, { method: "POST" }),

  listPosts: (projectId, status) =>
    req(`/projects/${projectId}/posts${status ? `?status=${status}` : ""}`),
  addCalendarRow: (projectId, body) =>
    req(`/projects/${projectId}/calendar/row`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  importCalendarSheet: (projectId, file) => {
    const fd = new FormData();
    fd.append("file", file);
    return req(`/projects/${projectId}/calendar/import`, {
      method: "POST",
      body: fd,
    });
  },
  uploadManualPost: (projectId, formData) =>
    req(`/projects/${projectId}/posts/manual`, {
      method: "POST",
      body: formData,
    }),

  generateNow: (postId) => req(`/posts/${postId}/generate-now`, { method: "POST" }),
  generateMore: (postId) => req(`/posts/${postId}/generate-more`, { method: "POST" }),
  uploadPostMedia: (postId, files) => {
    const fd = new FormData();
    for (const f of files) fd.append("files", f);
    return req(`/posts/${postId}/upload-media`, {
      method: "POST",
      body: fd,
    });
  },
  approvePost: (postId, body) =>
    req(`/posts/${postId}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  rejectPost: (postId, reason = "") =>
    req(`/posts/${postId}/reject`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    }),
  resubmitPost: (postId, body) =>
    req(`/posts/${postId}/resubmit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  regeneratePost: (postId, topicPrompt) =>
    req(`/posts/${postId}/regenerate`, {
      method: "POST",
      body: JSON.stringify({ topic_prompt: topicPrompt ?? null }),
    }),
  retryPost: (postId) => req(`/posts/${postId}/retry`, { method: "POST" }),
  updatePost: (postId, body) =>
    req(`/posts/${postId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  deletePost: (postId) => req(`/posts/${postId}`, { method: "DELETE" }),

  getCronStatus: () => req("/crons/status"),
  runGeneratorCron: () => req("/crons/run-generator", { method: "POST" }),
  runPublisherCron: () => req("/crons/run-publisher", { method: "POST" }),
  getCronLogs: (projectId) =>
    req(`/crons/logs${projectId ? `?project_id=${projectId}` : ""}`),
};
