import React, { useEffect, useState } from "react";
import { RefreshCw, Activity, CheckCircle2, AlertCircle, Sparkles, Clock } from "lucide-react";
import { api } from "../api";

export default function CronsSection() {
  const [cronStatus, setCronStatus] = useState(null);
  const [logs, setLogs] = useState([]);

  async function loadAll() {
    const [cs, l] = await Promise.all([api.getCronStatus(), api.getCronLogs()]);
    setCronStatus(cs);
    setLogs(l);
  }

  useEffect(() => {
    loadAll();
  }, []);

  const scheduledPostJobs = (cronStatus?.jobs || []).filter((j) =>
    j.id.startsWith("publish_")
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2.5">
          <Activity className="w-6 h-6 text-indigo-600" />
          Automation & Logs
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Each client uses its own AI API keys (configured inside that client&apos;s panel under <b>IG, Brand &amp; AI Keys</b>).
        </p>
      </div>

      <div className="rounded-2xl bg-white border border-slate-200 p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-slate-900">Automatic Pipeline</span>
          <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700 border border-emerald-200">
            Scheduler: {cronStatus?.running ? "Active" : "Stopped"}
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-start gap-3">
            <Sparkles className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-semibold text-slate-900">
                1. Instant AI Generation on Calendar Upload
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Automatically starts generating 5 image/carousel copies using that client&apos;s API key as soon as a calendar sheet or row is added.
              </div>
            </div>
          </div>
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex items-start gap-3">
            <Clock className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <div className="text-xs font-semibold text-slate-900">
                2. Exact-Time Auto-Scheduler ({scheduledPostJobs.length} queued)
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                Automatically schedules each Admin-approved post to publish at its exact calendar date &amp; time.
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">Recent Automation Activity</h3>
          <button onClick={loadAll} className="text-xs text-indigo-600 hover:text-indigo-500 flex items-center gap-1 font-medium">
            <RefreshCw className="w-3 h-3" /> Refresh
          </button>
        </div>
        <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
          {logs.length === 0 ? (
            <div className="p-6 text-xs text-slate-400 text-center">No automation activity logged yet.</div>
          ) : (
            logs.map((l) => (
              <div key={l.id} className="p-3 text-xs flex items-start gap-2.5">
                {l.status === "error" ? (
                  <AlertCircle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-mono text-slate-700">
                      {l.cron_name}
                    </span>
                    <span className="text-slate-400 text-[10px]">
                      {new Date(l.created_at).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-slate-700 mt-0.5 break-words">{l.message}</p>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
