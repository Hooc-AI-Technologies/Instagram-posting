import React, { useEffect, useState } from "react";
import {
  ChevronDown,
  LayoutGrid,
  Users,
  ShieldCheck,
  Bell,
  LogOut,
  FolderKanban,
  FileText,
} from "lucide-react";
import { api, getToken, setToken } from "./api";
import { signOutFirebase } from "./firebase";
import HoocLogo from "./components/HoocLogo";
import LoginPage from "./components/LoginPage";
import ProjectsOverview from "./components/ProjectsOverview";
import ProjectWorkspace from "./components/ProjectWorkspace";
import TeamSection from "./components/TeamSection";
import AuditLogsSection from "./components/AuditLogsSection";

export default function App() {
  const [user, setUser] = useState(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [projects, setProjects] = useState([]);
  const [usersList, setUsersList] = useState([]);
  const [selectedProjectId, setSelectedProjectId] = useState(null);
  const [consoleTab, setConsoleTab] = useState("projects"); // projects | admins | creators | crons
  const [notifications, setNotifications] = useState([]);
  const [showNotifs, setShowNotifs] = useState(false);

  async function refreshAll(currentUserObj) {
    const activeUser = currentUserObj || user;
    const isMgr = activeUser?.role === "super_admin" || activeUser?.role === "admin";
    const [list, notifs, users] = await Promise.all([
      api.listProjects(),
      api.listNotifications(),
      isMgr ? api.listUsers() : Promise.resolve([]),
    ]);
    setProjects(list);
    setNotifications(notifs);
    setUsersList(users);
  }

  useEffect(() => {
    const onExpired = () => {
      setUser(null);
      setProjects([]);
      setSelectedProjectId(null);
    };
    window.addEventListener("auth:expired", onExpired);

    const token = getToken();
    if (!token) {
      setAuthChecking(false);
      return () => window.removeEventListener("auth:expired", onExpired);
    }
    api
      .me()
      .then((u) => {
        setUser(u);
        return refreshAll(u);
      })
      .catch(() => {
        // api.js already clears token on 401; keep token on transient network errors
      })
      .finally(() => setAuthChecking(false));

    return () => window.removeEventListener("auth:expired", onExpired);
  }, []);

  async function handleLoggedIn(u) {
    setUser(u);
    await refreshAll(u);
  }

  async function handleLogout() {
    setToken("");
    await signOutFirebase();
    setUser(null);
    setProjects([]);
    setSelectedProjectId(null);
  }

  async function handleOpenNotifs() {
    const next = !showNotifs;
    setShowNotifs(next);
    if (next && notifications.some((n) => !n.is_read)) {
      await api.markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    }
  }

  if (authChecking) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center text-xs text-slate-500">
        Loading Hooc AI Social Media Managing Panel...
      </div>
    );
  }

  if (!user) {
    return <LoginPage onLoggedIn={handleLoggedIn} />;
  }

  const isSuper = user.role === "super_admin";
  const isAdminOrSuper = user.role === "super_admin" || user.role === "admin";
  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const activeProject = projects.find((p) => p.id === selectedProjectId) || null;

  const adminsCount = usersList.filter((u) => u.role === "admin").length;
  const creatorsCount = usersList.filter((u) => u.role === "poster").length;

  const consoleNav = [
    { id: "projects", label: "Client Projects", icon: FolderKanban, badge: projects.length },
    ...(isSuper ? [{ id: "admins", label: "Admins", icon: ShieldCheck, badge: adminsCount }] : []),
    ...(isAdminOrSuper ? [{ id: "creators", label: "Content Creators", icon: Users, badge: creatorsCount }] : []),
    ...(isAdminOrSuper ? [{ id: "audit", label: "Audit Trail", icon: FileText }] : []),
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Light Top Console Bar */}
      <header className="sticky top-0 z-40 h-14 border-b border-slate-200 bg-white/95 backdrop-blur px-5 flex items-center justify-between gap-3 shadow-sm">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => {
              setSelectedProjectId(null);
              setConsoleTab("projects");
            }}
            className="flex items-center gap-2.5 font-bold text-slate-900 hover:opacity-85 transition shrink-0"
          >
            <HoocLogo className="w-8 h-8 border border-slate-200" />
            <span className="tracking-tight hidden sm:inline">
              Hooc AI Social Media Managing Panel
            </span>
          </button>

          <span className="text-slate-300">/</span>

          <div className="relative flex items-center">
            <select
              value={selectedProjectId || ""}
              onChange={(e) => setSelectedProjectId(e.target.value ? Number(e.target.value) : null)}
              className="appearance-none bg-slate-50 border border-slate-200 hover:border-slate-300 rounded-xl pl-3 pr-8 py-1.5 text-xs font-medium text-slate-700 focus:outline-none focus:border-indigo-500 cursor-pointer max-w-[200px]"
            >
              <option value="">All Projects ({projects.length})</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} {p.ig_username ? `(@${p.ig_username})` : ""}
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 pointer-events-none -ml-6" />
          </div>

          {activeProject && (
            <button
              onClick={() => {
                setSelectedProjectId(null);
                setConsoleTab("projects");
              }}
              className="hidden md:inline-flex items-center gap-1.5 text-xs text-slate-600 hover:text-slate-900 px-2.5 py-1 rounded-lg hover:bg-slate-100"
            >
              <LayoutGrid className="w-3.5 h-3.5" /> Console Home
            </button>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          {/* Notifications Bell */}
          <div className="relative">
            <button
              onClick={handleOpenNotifs}
              className="relative p-2 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200 text-slate-600"
              title="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-500 text-[10px] font-bold text-white flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>
            {showNotifs && (
              <div className="absolute right-0 mt-2 w-80 rounded-2xl bg-white border border-slate-200 shadow-xl p-3 space-y-2 z-50">
                <div className="text-xs font-semibold text-slate-900 px-1">Notifications</div>
                {notifications.length === 0 ? (
                  <div className="text-xs text-slate-400 p-3 text-center">No notifications yet.</div>
                ) : (
                  <div className="max-h-64 overflow-y-auto divide-y divide-slate-100">
                    {notifications.map((n) => (
                      <div
                        key={n.id}
                        onClick={() => {
                          setSelectedProjectId(n.project_id);
                          setShowNotifs(false);
                        }}
                        className="p-2 hover:bg-slate-50 rounded-lg cursor-pointer"
                      >
                        <div className="text-xs font-semibold text-rose-600">{n.title}</div>
                        <div className="text-[11px] text-slate-600 mt-0.5">{n.message}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="hidden sm:flex items-center gap-2 pl-2 border-l border-slate-200">
            <span className="text-xs font-medium text-slate-700">{user.name}</span>
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-semibold uppercase bg-indigo-50 text-indigo-700 border border-indigo-200">
              {user.role === "poster" ? "Content Creator" : user.role.replace("_", " ")}
            </span>
          </div>

          <button
            onClick={handleLogout}
            className="p-2 rounded-xl bg-slate-50 hover:bg-rose-50 border border-slate-200 text-slate-500 hover:text-rose-600 transition"
            title="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      <main className="flex-1">
        {activeProject ? (
          <ProjectWorkspace
            project={activeProject}
            currentUser={user}
            onRefreshProjects={refreshAll}
          />
        ) : (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 flex flex-col md:flex-row gap-6">
            {/* Diverse Console Sidebar */}
            <aside className="w-full md:w-60 shrink-0 space-y-1.5">
              <div className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Workspace
              </div>
              {consoleNav.map((item) => {
                const Icon = item.icon;
                const active = consoleTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => setConsoleTab(item.id)}
                    className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-semibold transition ${active
                      ? "bg-indigo-600 text-white shadow-sm"
                      : "text-slate-600 hover:bg-white hover:text-slate-900 border border-transparent hover:border-slate-200"
                      }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="w-4 h-4" />
                      {item.label}
                    </span>
                    {typeof item.badge === "number" && (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] ${active ? "bg-white/20 text-white" : "bg-slate-200/80 text-slate-700"
                          }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </aside>

            <div className="flex-1 min-w-0">
              {consoleTab === "projects" && (
                <ProjectsOverview
                  projects={projects}
                  currentUser={user}
                  onSelectProject={setSelectedProjectId}
                  onRefresh={refreshAll}
                />
              )}
              {consoleTab === "admins" && isSuper && (
                <TeamSection mode="admins" currentUser={user} projects={projects} onUsersChanged={() => refreshAll(user)} />
              )}
              {consoleTab === "creators" && isAdminOrSuper && (
                <TeamSection mode="creators" currentUser={user} projects={projects} onUsersChanged={() => refreshAll(user)} />
              )}
              {consoleTab === "audit" && isAdminOrSuper && (
                <AuditLogsSection projects={projects} />
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
