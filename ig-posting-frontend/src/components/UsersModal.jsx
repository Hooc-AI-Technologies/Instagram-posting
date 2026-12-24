import React, { useEffect, useState } from "react";
import { X, UserPlus, Trash2, Shield } from "lucide-react";
import { api } from "../api";
import { useToast } from "./ToastContext";

export default function UsersModal({ currentUser, projects, onClose }) {
  const { toast, confirmDialog } = useToast();
  const [users, setUsers] = useState([]);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("poster");
  const [assignedIds, setAssignedIds] = useState([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const isSuper = currentUser.role === "super_admin";

  async function loadUsers() {
    const list = await api.listUsers();
    setUsers(list);
  }

  useEffect(() => {
    loadUsers();
  }, []);

  function toggleProject(pid) {
    setAssignedIds((prev) =>
      prev.includes(pid) ? prev.filter((id) => id !== pid) : [...prev, pid]
    );
  }

  async function handleAdd(e) {
    e.preventDefault();
    setError("");
    setSaving(true);
    try {
      await api.createUser({
        email: email.trim(),
        name: name.trim(),
        role: isSuper ? role : "poster",
        assigned_project_ids: role === "poster" ? assignedIds : [],
      });
      setEmail("");
      setName("");
      setAssignedIds([]);
      await loadUsers();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id) {
    const ok = await confirmDialog({
      title: "Remove Access",
      message: "Remove this user's access to the panel?",
      confirmText: "Remove User",
      danger: true,
    });
    if (!ok) return;
    await api.deleteUser(id);
    toast.success("User access removed.");
    await loadUsers();
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-2xl space-y-5">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Shield className="w-5 h-5 text-indigo-400" />
            {isSuper ? "Team Permissions (Admins & Posters)" : "Manage Posters"}
          </h2>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800">
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleAdd} className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 space-y-3">
          <div className="text-xs font-semibold text-white flex items-center gap-1.5">
            <UserPlus className="w-4 h-4 text-emerald-400" /> Grant Google Email Access (No Password Needed)
          </div>
          {error && (
            <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
              {error}
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="user@gmail.com *"
              className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
            />
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Name (optional)"
              className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
            />
            {isSuper ? (
              <select
                value={role}
                onChange={(e) => setRole(e.target.value)}
                className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white"
              >
                <option value="poster">Poster (Upload & Wait Approval)</option>
                <option value="admin">Admin (Approve + Create Posters)</option>
                <option value="super_admin">Super Admin (Full Access)</option>
              </select>
            ) : (
              <div className="px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-slate-400 flex items-center">
                Role: Poster
              </div>
            )}
          </div>

          {(!isSuper || role === "poster") && projects.length > 0 && (
            <div>
              <div className="text-[11px] text-slate-400 mb-1.5">
                Assign Projects (leave unchecked for access to all projects):
              </div>
              <div className="flex flex-wrap gap-2">
                {projects.map((p) => (
                  <label
                    key={p.id}
                    className={`cursor-pointer px-2.5 py-1 rounded-lg border text-xs flex items-center gap-1.5 ${
                      assignedIds.includes(p.id)
                        ? "bg-indigo-600/20 border-indigo-500 text-indigo-200"
                        : "bg-slate-900 border-slate-800 text-slate-400"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={assignedIds.includes(p.id)}
                      onChange={() => toggleProject(p.id)}
                      className="hidden"
                    />
                    {p.name}
                  </label>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white disabled:opacity-50"
            >
              {saving ? "Adding..." : "Grant Access"}
            </button>
          </div>
        </form>

        <div className="space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Authorized Users ({users.length})
          </div>
          <div className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-950/60">
            {users.map((u) => (
              <div key={u.id} className="p-3 flex items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-semibold text-white">
                    {u.name}{" "}
                    <span className="ml-1.5 px-2 py-0.5 rounded-full text-[10px] uppercase bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                      {u.role.replace("_", " ")}
                    </span>
                  </div>
                  <div className="text-slate-400 mt-0.5">{u.email}</div>
                </div>
                {u.id !== currentUser.id && (
                  <button
                    onClick={() => handleDelete(u.id)}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
