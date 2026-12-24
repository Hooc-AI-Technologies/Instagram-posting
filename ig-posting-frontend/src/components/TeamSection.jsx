import React, { useEffect, useRef, useState } from "react";
import {
  UserPlus,
  Trash2,
  ShieldCheck,
  Users,
  Pencil,
  Check,
  X,
  ArrowLeft,
  ChevronRight,
  ChevronDown,
} from "lucide-react";
import { api } from "../api";
import { useToast } from "./ToastContext";

function ProjectAccessDropdown({ projects, allProjects, selectedIds, onChangeAll, onToggleProject }) {
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);

  useEffect(() => {
    function handleOutside(e) {
      if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const selectedNames = selectedIds
    .map((pid) => projects.find((p) => p.id === pid)?.name)
    .filter(Boolean);

  const summaryText = allProjects
    ? `All Client Projects (${projects.length})`
    : selectedNames.length > 0
    ? selectedNames.join(", ")
    : "No projects selected";

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3 py-2 rounded-lg bg-white border border-slate-300 hover:border-slate-400 text-xs text-slate-900 flex items-center justify-between gap-2 text-left transition"
      >
        <span className="truncate font-medium">{summaryText}</span>
        <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="absolute z-30 mt-1.5 w-full rounded-lg bg-white border border-slate-200 shadow-xl py-1 max-h-60 overflow-y-auto">
          <label className="px-3 py-2 hover:bg-slate-50 flex items-center justify-between cursor-pointer border-b border-slate-100">
            <span className="text-xs font-semibold text-slate-900">All Client Projects</span>
            <input
              type="checkbox"
              checked={allProjects}
              onChange={(e) => onChangeAll(e.target.checked)}
              className="rounded border-slate-300 text-indigo-600"
            />
          </label>

          {!allProjects && (
            <div className="divide-y divide-slate-50">
              {projects.length === 0 ? (
                <div className="px-3 py-3 text-xs text-slate-400 text-center">No client projects yet.</div>
              ) : (
                projects.map((p) => {
                  const checked = selectedIds.includes(p.id);
                  return (
                    <label
                      key={p.id}
                      className="px-3 py-2 hover:bg-indigo-50/50 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-medium text-slate-900 truncate">{p.name}</div>
                        {p.ig_username && (
                          <div className="text-[11px] text-slate-400 truncate">@{p.ig_username}</div>
                        )}
                      </div>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => onToggleProject(p.id)}
                        className="rounded border-slate-300 text-indigo-600 shrink-0"
                      />
                    </label>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const ACTION_BADGE = {
  APPROVE_POST: "bg-emerald-50 text-emerald-700 border-emerald-200",
  REJECT_POST: "bg-rose-50 text-rose-700 border-rose-200",
  DELETE_USER: "bg-rose-50 text-rose-700 border-rose-200",
  CREATE_PROJECT: "bg-indigo-50 text-indigo-700 border-indigo-200",
  CREATE_USER: "bg-sky-50 text-sky-700 border-sky-200",
  IMPORT_CALENDAR: "bg-violet-50 text-violet-700 border-violet-200",
  ADD_CALENDAR_ROW: "bg-violet-50 text-violet-700 border-violet-200",
  MANUAL_UPLOAD: "bg-amber-50 text-amber-700 border-amber-200",
  SAVE_AI_KEYS: "bg-slate-100 text-slate-700 border-slate-300",
};

export default function TeamSection({ mode, currentUser, projects, onUsersChanged }) {
  const { toast, confirmDialog } = useToast();
  const [users, setUsers] = useState([]);
  const [showAddModal, setShowAddModal] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [addAllProjects, setAddAllProjects] = useState(true);
  const [assignedIds, setAssignedIds] = useState([]);

  const [selectedUser, setSelectedUser] = useState(null);
  const [activityLogs, setActivityLogs] = useState([]);
  const [loadingActivity, setLoadingActivity] = useState(false);

  const [isEditingDetail, setIsEditingDetail] = useState(false);
  const [editRole, setEditRole] = useState("poster");
  const [editAllProjects, setEditAllProjects] = useState(true);
  const [editProjects, setEditProjects] = useState([]);

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);

  const isAdminsView = mode === "admins";
  const isSuper = currentUser?.role === "super_admin";
  const targetRole = isAdminsView ? "admin" : "poster";

  async function loadUsers() {
    const list = await api.listUsers();
    setUsers(list);
    if (selectedUser) {
      const fresh = list.find((u) => u.id === selectedUser.id);
      if (fresh) setSelectedUser(fresh);
    }
  }

  useEffect(() => {
    setSelectedUser(null);
    setIsEditingDetail(false);
    loadUsers();
  }, [mode]);

  function toggleProject(pid) {
    setAssignedIds((prev) =>
      prev.includes(pid) ? prev.filter((id) => id !== pid) : [...prev, pid]
    );
  }

  function toggleEditProject(pid) {
    setEditProjects((prev) =>
      prev.includes(pid) ? prev.filter((id) => id !== pid) : [...prev, pid]
    );
  }

  async function openUserDetail(u) {
    setSelectedUser(u);
    setEditRole(u.role);
    setEditAllProjects(u.all_projects ?? true);
    setEditProjects(u.assigned_project_ids || []);
    setIsEditingDetail(false);
    setLoadingActivity(true);
    try {
      const logs = await api.getUserActivity(u.id);
      setActivityLogs(logs);
    } finally {
      setLoadingActivity(false);
    }
  }

  async function saveDetailPermissions() {
    if (!selectedUser) return;
    await api.updateUser(selectedUser.id, {
      role: isSuper ? editRole : selectedUser.role,
      all_projects: editRole === "poster" ? editAllProjects : true,
      assigned_project_ids: editRole === "poster" && !editAllProjects ? editProjects : [],
    });
    setIsEditingDetail(false);
    setNotice(`Updated permissions for ${selectedUser.email}.`);
    await loadUsers();
    onUsersChanged?.();
  }

  async function handleAdd(e) {
    e.preventDefault();
    setError("");
    setNotice("");
    setSaving(true);
    try {
      await api.createUser({
        email: email.trim(),
        name: name.trim(),
        role: targetRole,
        all_projects: isAdminsView ? true : addAllProjects,
        assigned_project_ids: isAdminsView || addAllProjects ? [] : assignedIds,
      });
      setEmail("");
      setName("");
      setAddAllProjects(true);
      setAssignedIds([]);
      setShowAddModal(false);
      setNotice(
        `${isAdminsView ? "Admin" : "Content Creator"} access granted. They can now sign in with Google.`
      );
      await loadUsers();
      onUsersChanged?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(e, id) {
    e.stopPropagation();
    const ok = await confirmDialog({
      title: "Remove Access",
      message: "Remove this user's access to the panel?",
      confirmText: "Remove User",
      danger: true,
    });
    if (!ok) return;
    await api.deleteUser(id);
    toast.success("User access removed.");
    if (selectedUser?.id === id) setSelectedUser(null);
    await loadUsers();
    onUsersChanged?.();
  }

  const projectName = (pid) =>
    pid ? projects.find((p) => p.id === pid)?.name || `Project #${pid}` : "—";

  // FULL-PAGE USER DETAIL & ACTIVITY VIEW
  if (selectedUser) {
    const approvedCount = activityLogs.filter((l) => l.action === "APPROVE_POST").length;
    const rejectedCount = activityLogs.filter((l) => l.action === "REJECT_POST").length;
    const assignedNames = (selectedUser.assigned_project_ids || []).map(
      (pid) => projects.find((p) => p.id === pid)?.name || `#${pid}`
    );

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSelectedUser(null)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white border border-slate-300 hover:bg-slate-50 text-xs font-medium text-slate-700"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to {isAdminsView ? "Admins" : "Content Creators"}
            </button>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-semibold text-slate-900">{selectedUser.name}</h1>
                <span className="px-2 py-0.5 rounded border text-[10px] font-semibold uppercase bg-slate-100 text-slate-700 border-slate-300">
                  {selectedUser.role === "poster" ? "Content Creator" : selectedUser.role.replace("_", " ")}
                </span>
              </div>
              <p className="text-xs text-slate-500">{selectedUser.email}</p>
            </div>
          </div>

          {selectedUser.id !== currentUser.id && (
            <div className="flex items-center gap-2">
              <button
                onClick={() => setIsEditingDetail((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white border border-slate-300 hover:bg-slate-50 text-xs font-medium text-slate-700"
              >
                <Pencil className="w-3.5 h-3.5" />
                {isEditingDetail ? "Cancel Edit" : "Edit Role & Access"}
              </button>
              <button
                onClick={(e) => handleDelete(e, selectedUser.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-rose-50 border border-rose-200 hover:bg-rose-100 text-xs font-medium text-rose-700"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remove Access
              </button>
            </div>
          )}
        </div>

        {/* Summary KPI Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Total Actions</div>
            <div className="text-2xl font-bold text-slate-900 mt-1">{activityLogs.length}</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Posts Approved</div>
            <div className="text-2xl font-bold text-emerald-600 mt-1">{approvedCount}</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Posts Rejected</div>
            <div className="text-2xl font-bold text-rose-600 mt-1">{rejectedCount}</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-slate-500">Project Scope</div>
            <div className="text-xs font-semibold text-slate-800 mt-2 truncate">
              {selectedUser.role !== "poster" || selectedUser.all_projects !== false
                ? "All Projects"
                : assignedNames.length
                ? assignedNames.join(", ")
                : "No Projects Assigned"}
            </div>
          </div>
        </div>

        {isEditingDetail && (
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
            <div className="text-xs font-semibold text-slate-900">Modify Role & Project Access</div>
            {isSuper && (
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Role</label>
                <select
                  value={editRole}
                  onChange={(e) => setEditRole(e.target.value)}
                  className="px-3 py-1.5 rounded-md bg-white border border-slate-300 text-xs text-slate-900"
                >
                  <option value="poster">Content Creator (Poster)</option>
                  <option value="admin">Admin</option>
                  <option value="super_admin">Super Admin</option>
                </select>
              </div>
            )}
            {editRole === "poster" && (
              <div className="max-w-md">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Project Access
                </label>
                <ProjectAccessDropdown
                  projects={projects}
                  allProjects={editAllProjects}
                  selectedIds={editProjects}
                  onChangeAll={setEditAllProjects}
                  onToggleProject={toggleEditProject}
                />
              </div>
            )}
            <div className="flex justify-end">
              <button
                onClick={saveDetailPermissions}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold"
              >
                <Check className="w-3.5 h-3.5" /> Save Changes
              </button>
            </div>
          </div>
        )}

        {/* Full Corporate Activity Table */}
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-600">
            Activity & Audit Log ({activityLogs.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/60 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <th className="py-2.5 px-4">Timestamp</th>
                  <th className="py-2.5 px-4">Action</th>
                  <th className="py-2.5 px-4">Client</th>
                  <th className="py-2.5 px-4">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {loadingActivity ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-slate-400">Loading activity...</td>
                  </tr>
                ) : activityLogs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-slate-400">
                      No activity recorded for {selectedUser.name} yet.
                    </td>
                  </tr>
                ) : (
                  activityLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {new Date(log.created_at).toLocaleString()}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-block px-2 py-0.5 rounded border text-[10px] font-mono font-semibold ${
                            ACTION_BADGE[log.action] || "bg-slate-100 text-slate-700 border-slate-200"
                          }`}
                        >
                          {log.action}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                        {projectName(log.project_id)}
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">{log.details}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  const filtered = users.filter((u) =>
    isAdminsView ? u.role === "admin" : u.role === "poster"
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            {isAdminsView ? (
              <ShieldCheck className="w-5 h-5 text-indigo-600" />
            ) : (
              <Users className="w-5 h-5 text-sky-600" />
            )}
            {isAdminsView ? "Admins" : "Content Creators"}
          </h1>
        </div>

        <button
          onClick={() => {
            setError("");
            setShowAddModal(true);
          }}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-sm transition"
        >
          <UserPlus className="w-3.5 h-3.5" />
          Add {isAdminsView ? "Admin" : "Content Creator"}
        </button>
      </div>

      {notice && (
        <div className="p-3 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs flex items-center justify-between">
          <span>{notice}</span>
          <button onClick={() => setNotice("")}><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* Corporate Data Table */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-2.5 px-4">Name</th>
                <th className="py-2.5 px-4">Email</th>
                <th className="py-2.5 px-4">Role</th>
                {!isAdminsView && <th className="py-2.5 px-4">Project Access</th>}
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={isAdminsView ? 4 : 5} className="py-10 text-center text-slate-400">
                    No {isAdminsView ? "admins" : "content creators"} added yet.
                  </td>
                </tr>
              ) : (
                filtered.map((u) => {
                  const assignedNames = (u.assigned_project_ids || []).map(
                    (pid) => projects.find((p) => p.id === pid)?.name || `#${pid}`
                  );
                  return (
                    <tr
                      key={u.id}
                      onClick={() => openUserDetail(u)}
                      className="hover:bg-slate-50 cursor-pointer transition"
                    >
                      <td className="py-3 px-4 font-semibold text-slate-900">{u.name}</td>
                      <td className="py-3 px-4 text-slate-600">{u.email}</td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-block px-2 py-0.5 rounded border text-[10px] font-semibold uppercase ${
                            u.role === "admin"
                              ? "bg-sky-50 text-sky-700 border-sky-200"
                              : "bg-emerald-50 text-emerald-700 border-emerald-200"
                          }`}
                        >
                          {u.role === "poster" ? "Content Creator" : "Admin"}
                        </span>
                      </td>
                      {!isAdminsView && (
                        <td className="py-3 px-4 text-slate-600">
                          {u.all_projects !== false
                            ? "All Client Projects"
                            : assignedNames.length
                            ? assignedNames.join(", ")
                            : "No Projects Assigned"}
                        </td>
                      )}
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          {u.id !== currentUser.id && (
                            <button
                              onClick={(e) => handleDelete(e, u.id)}
                              className="p-1.5 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition"
                              title="Remove access"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <ChevronRight className="w-4 h-4 text-slate-400" />
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pop-up Modal: Add New Admin / Content Creator */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleAdd}
            className="w-full max-w-lg rounded-xl bg-white border border-slate-200 p-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-indigo-600" />
                Add {isAdminsView ? "New Admin" : "New Content Creator"}
              </h2>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {error && (
              <div className="p-2.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-xs">
                {error}
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Google Email *</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@gmail.com"
                className="w-full px-3 py-2 rounded-md bg-slate-50 border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Full Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Optional display name"
                className="w-full px-3 py-2 rounded-md bg-slate-50 border border-slate-300 text-xs text-slate-900 focus:outline-none focus:border-indigo-500"
              />
            </div>

            {!isAdminsView && (
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Project Access
                </label>
                <ProjectAccessDropdown
                  projects={projects}
                  allProjects={addAllProjects}
                  selectedIds={assignedIds}
                  onChangeAll={setAddAllProjects}
                  onToggleProject={toggleProject}
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="px-4 py-2 rounded-md bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-md bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white disabled:opacity-50"
              >
                {saving ? "Adding..." : `Grant ${isAdminsView ? "Admin" : "Creator"} Access`}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
