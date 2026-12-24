import React, { createContext, useCallback, useContext, useState } from "react";
import { CheckCircle2, AlertTriangle, Info, X, Trash2 } from "lucide-react";

const ToastContext = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [confirmState, setConfirmState] = useState(null);

  const removeToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const pushToast = useCallback(
    (type, message, title) => {
      const id = Date.now() + Math.random();
      setToasts((prev) => [...prev, { id, type, message, title }]);
      setTimeout(() => removeToast(id), 4000);
    },
    [removeToast]
  );

  const toast = {
    success: (msg, title = "Success") => pushToast("success", msg, title),
    error: (msg, title = "Attention") => pushToast("error", msg, title),
    info: (msg, title = "Info") => pushToast("info", msg, title),
  };

  const confirmDialog = useCallback(
    ({
      title = "Confirm Action",
      message = "Are you sure you want to proceed?",
      confirmText = "Confirm",
      cancelText = "Cancel",
      danger = true,
    }) => {
      return new Promise((resolve) => {
        setConfirmState({
          title,
          message,
          confirmText,
          cancelText,
          danger,
          resolve,
        });
      });
    },
    []
  );

  function closeConfirm(result) {
    if (confirmState?.resolve) confirmState.resolve(result);
    setConfirmState(null);
  }

  return (
    <ToastContext.Provider value={{ toast, confirmDialog }}>
      {children}

      {/* Floating Toast Stack */}
      <div className="fixed top-5 right-5 z-[100] flex flex-col gap-2.5 max-w-sm w-full pointer-events-none">
        {toasts.map((t) => {
          const styles =
            t.type === "success"
              ? {
                  wrap: "border-emerald-200 bg-white/95",
                  iconWrap: "bg-emerald-50 text-emerald-600 border-emerald-200",
                  Icon: CheckCircle2,
                }
              : t.type === "error"
              ? {
                  wrap: "border-rose-200 bg-white/95",
                  iconWrap: "bg-rose-50 text-rose-600 border-rose-200",
                  Icon: AlertTriangle,
                }
              : {
                  wrap: "border-indigo-200 bg-white/95",
                  iconWrap: "bg-indigo-50 text-indigo-600 border-indigo-200",
                  Icon: Info,
                };
          const { Icon } = styles;
          return (
            <div
              key={t.id}
              className={`pointer-events-auto flex items-start gap-3 p-3.5 rounded-2xl border shadow-xl backdrop-blur-md transition-all ${styles.wrap}`}
            >
              <div className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${styles.iconWrap}`}>
                <Icon className="w-4 h-4" />
              </div>
              <div className="flex-1 min-w-0 pt-0.5">
                <div className="text-xs font-bold text-slate-900">{t.title}</div>
                <div className="text-xs text-slate-600 mt-0.5 leading-relaxed">{t.message}</div>
              </div>
              <button
                type="button"
                onClick={() => removeToast(t.id)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Corporate Confirmation Dialog */}
      {confirmState && (
        <div
          onClick={() => closeConfirm(false)}
          className="fixed inset-0 z-[110] bg-slate-950/45 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
          >
            <div className="p-5 flex items-start gap-4">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                  confirmState.danger
                    ? "bg-rose-50 text-rose-600 border-rose-200"
                    : "bg-indigo-50 text-indigo-600 border-indigo-200"
                }`}
              >
                {confirmState.danger ? (
                  <Trash2 className="w-5 h-5" />
                ) : (
                  <AlertTriangle className="w-5 h-5" />
                )}
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-bold text-slate-900">{confirmState.title}</h3>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  {confirmState.message}
                </p>
              </div>
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => closeConfirm(false)}
                className="px-4 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-700 transition"
              >
                {confirmState.cancelText}
              </button>
              <button
                type="button"
                onClick={() => closeConfirm(true)}
                className={`px-4 py-2 rounded-xl text-xs font-semibold text-white shadow-sm transition ${
                  confirmState.danger
                    ? "bg-rose-600 hover:bg-rose-500"
                    : "bg-indigo-600 hover:bg-indigo-500"
                }`}
              >
                {confirmState.confirmText}
              </button>
            </div>
          </div>
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within ToastProvider");
  return ctx;
}
