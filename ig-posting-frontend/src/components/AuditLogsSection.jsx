import React, { useEffect, useState } from "react";
import { RefreshCw, FileText } from "lucide-react";
import { api } from "../api";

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

export default function AuditLogsSection({ projects }) {
  const [logs, setLogs] = useState([]);
  const [actionFilter, setActionFilter] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [loading, setLoading] = useState(false);

  async function loadLogs() {
    setLoading(true);
    try {
      const data = await api.getAuditLogs({
        action: actionFilter || undefined,
        project_id: projectFilter || undefined,
      });
      setLogs(data);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadLogs();
  }, [actionFilter, projectFilter]);

  const projectName = (pid) =>
    pid ? projects.find((p) => p.id === pid)?.name || `Project #${pid}` : "—";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <FileText className="w-5 h-5 text-slate-700" />
            Audit Trail
          </h1>
        </div>

        <div className="flex items-center gap-2">
          <select
            value={actionFilter}
            onChange={(e) => setActionFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-md bg-white border border-slate-300 text-xs text-slate-700"
          >
            <option value="">All Actions</option>
            <option value="APPROVE_POST">APPROVE_POST</option>
            <option value="REJECT_POST">REJECT_POST</option>
            <option value="IMPORT_CALENDAR">IMPORT_CALENDAR</option>
            <option value="ADD_CALENDAR_ROW">ADD_CALENDAR_ROW</option>
            <option value="MANUAL_UPLOAD">MANUAL_UPLOAD</option>
            <option value="CREATE_PROJECT">CREATE_PROJECT</option>
            <option value="CREATE_USER">CREATE_USER</option>
            <option value="SAVE_AI_KEYS">SAVE_AI_KEYS</option>
          </select>

          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-md bg-white border border-slate-300 text-xs text-slate-700"
          >
            <option value="">All Clients</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>

          <button
            onClick={loadLogs}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white border border-slate-300 hover:bg-slate-50 text-xs font-medium text-slate-700"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                <th className="py-2.5 px-4">Timestamp</th>
                <th className="py-2.5 px-4">Actor</th>
                <th className="py-2.5 px-4">Action</th>
                <th className="py-2.5 px-4">Client</th>
                <th className="py-2.5 px-4">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-10 text-center text-slate-400">
                    No audit events recorded yet.
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/80">
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {new Date(log.created_at).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <div className="font-medium text-slate-900">{log.user_name}</div>
                      <div className="text-[11px] text-slate-500">{log.user_email}</div>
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
