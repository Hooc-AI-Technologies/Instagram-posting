import React, { useEffect, useState } from "react";
import { X, Key, Play, RefreshCw, Activity, CheckCircle2, AlertCircle } from "lucide-react";
import { api } from "../api";

export default function SettingsModal({ onClose, onSaved }) {
  const [settings, setSettings] = useState(null);
  const [openaiKey, setOpenaiKey] = useState("");
  const [geminiKey, setGeminiKey] = useState("");
  const [cronStatus, setCronStatus] = useState(null);
  const [logs, setLogs] = useState([]);
  const [runningGen, setRunningGen] = useState(false);
  const [runningPub, setRunningPub] = useState(false);
  const [msg, setMsg] = useState("");

  async function loadAll() {
    const [s, cs, l] = await Promise.all([
      api.getSettings(),
      api.getCronStatus(),
      api.getCronLogs(),
    ]);
    setSettings(s);
    setCronStatus(cs);
    setLogs(l);
  }

  useEffect(() => {
    loadAll();
  }, []);

  async function handleSaveKeys(e) {
    e.preventDefault();
    const body = {};
    if (openaiKey.trim()) body.openai_api_key = openaiKey.trim();
    if (geminiKey.trim()) body.gemini_api_key = geminiKey.trim();
    await api.updateSettings(body);
    setOpenaiKey("");
    setGeminiKey("");
    setMsg("API keys saved & encrypted.");
    await loadAll();
    onSaved?.();
  }

  async function triggerGen() {
    setRunningGen(true);
    setMsg("");
    try {
      const res = await api.runGeneratorCron();
      setMsg(`Cron 1 (AI Generator) finished: ${res.processed} generated, ${res.errors} errors.`);
      await loadAll();
      onSaved?.();
    } finally {
      setRunningGen(false);
    }
  }

  async function triggerPub() {
    setRunningPub(true);
    setMsg("");
    try {
      const res = await api.runPublisherCron();
      setMsg(`Cron 2 (Publisher) finished: ${res.published} posted, ${res.errors} errors.`);
      await loadAll();
      onSaved?.();
    } finally {
      setRunningPub(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl bg-slate-900 border border-slate-800 p-6 shadow-2xl space-y-6">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Activity className="w-5 h-5 text-indigo-400" />
            Global AI Keys & Dual-Cron Monitor
          </h2>
          <button onClick={onClose} className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800">
            <X className="w-5 h-5" />
          </button>
        </div>

        {msg && (
          <div className="p-3 rounded-xl bg-indigo-500/10 border border-indigo-500/30 text-indigo-200 text-xs">
            {msg}
          </div>
        )}

        {/* API Keys */}
        <form onSubmit={handleSaveKeys} className="space-y-4 rounded-xl bg-slate-950/60 border border-slate-800 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Key className="w-4 h-4 text-amber-400" /> AI Image & Caption Providers
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="flex items-center justify-between text-xs text-slate-300 mb-1">
                <span>Gemini API Key</span>
                <span className={settings?.gemini_configured ? "text-emerald-400" : "text-slate-500"}>
                  {settings?.gemini_configured ? "Configured" : "Not Set"}
                </span>
              </label>
              <input
                type="password"
                value={geminiKey}
                onChange={(e) => setGeminiKey(e.target.value)}
                placeholder="AIza... (leave blank to keep)"
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="flex items-center justify-between text-xs text-slate-300 mb-1">
                <span>OpenAI API Key</span>
                <span className={settings?.openai_configured ? "text-emerald-400" : "text-slate-500"}>
                  {settings?.openai_configured ? "Configured" : "Not Set"}
                </span>
              </label>
              <input
                type="password"
                value={openaiKey}
                onChange={(e) => setOpenaiKey(e.target.value)}
                placeholder="sk-... (leave blank to keep)"
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>
          <div className="flex justify-end">
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-medium text-white"
            >
              Save Encrypted Keys
            </button>
          </div>
        </form>

        {/* Dual Cron Controls */}
        <div className="rounded-xl bg-slate-950/60 border border-slate-800 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-white">Dual Cron Jobs</span>
            <span className="text-xs text-emerald-400">
              Scheduler: {cronStatus?.running ? "Running" : "Stopped"}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold text-white">Cron 1: AI 5-Copy Generator</div>
                <div className="text-[11px] text-slate-400">
                  Every {settings?.cron_generator_minutes || 5} min across all calendars
                </div>
              </div>
              <button
                onClick={triggerGen}
                disabled={runningGen}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600/20 hover:bg-indigo-600/40 text-indigo-300 text-xs font-medium border border-indigo-500/30 disabled:opacity-50"
              >
                {runningGen ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Run Now
              </button>
            </div>
            <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold text-white">Cron 2: Approved Auto-Poster</div>
                <div className="text-[11px] text-slate-400">
                  Every {settings?.cron_publisher_minutes || 1} min for due posts
                </div>
              </div>
              <button
                onClick={triggerPub}
                disabled={runningPub}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/40 text-emerald-300 text-xs font-medium border border-emerald-500/30 disabled:opacity-50"
              >
                {runningPub ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Run Now
              </button>
            </div>
          </div>
        </div>

        {/* Logs */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Recent Cron Activity</h3>
            <button onClick={loadAll} className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-1">
              <RefreshCw className="w-3 h-3" /> Refresh
            </button>
          </div>
          <div className="max-h-52 overflow-y-auto rounded-xl bg-slate-950 border border-slate-800 divide-y divide-slate-800/70">
            {logs.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 text-center">No cron activity logged yet.</div>
            ) : (
              logs.map((l) => (
                <div key={l.id} className="p-2.5 text-xs flex items-start gap-2.5">
                  {l.status === "error" ? (
                    <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-300">
                        {l.cron_name}
                      </span>
                      <span className="text-slate-500 text-[10px]">
                        {new Date(l.created_at).toLocaleString()}
                      </span>
                    </div>
                    <p className="text-slate-300 mt-0.5 break-words">{l.message}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
