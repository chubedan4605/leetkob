import { useEffect, useState } from "react";
import {
  ChevronRight,
  ClipboardCheck,
  Code2,
  ListChecks,
  LogOut,
  Moon,
  Plus,
  Search,
  Shield,
  Sun,
} from "lucide-react";
import type { VersionResponse } from "@leetkob/contracts";
import { AdminLabReadOnly, AdminOverviewPanel } from "./components/AdminOverviewPanel.js";
import { CreateLabForm } from "./components/CreateLabForm.js";
import { LoginView } from "./components/LoginView.js";
import { StudentLabWorkspace } from "./components/StudentLabWorkspace.js";
import { TaReviewQueuePanel } from "./components/TaReviewQueuePanel.js";
import {
  fetchMeApi,
  fetchVersionApi,
  getStoredToken,
  listLabsApi,
  setStoredToken,
  type AuthUser,
  type LabDto,
} from "./lib/api.js";
import { initialViewForRole, roleScreens } from "./role-screens.js";

function ReleaseFooter({ version }: { version: VersionResponse | null }) {
  const tag = version?.tag ?? "dev";
  const shortCommit = version?.shortCommit ?? "local";
  const fullCommit = version?.commit ?? "local";
  return (
    <footer className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-[11px] text-[var(--text-muted)] sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span>LeeTKOB C++17 Lab Grading Workbench</span>
        <span className="font-mono-code tabular-nums" title={`Full commit: ${fullCommit}`}>
          Release: {tag} · Commit: {shortCommit}
        </span>
      </div>
    </footer>
  );
}

type ActiveView = "problems" | "workspace" | "create" | "admin";

function getInitialTheme(): "dark" | "light" {
  try {
    const saved = localStorage.getItem("leetkob_theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // ignore storage errors
  }
  return "dark";
}

export function App() {
  const [theme, setTheme] = useState<"dark" | "light">(getInitialTheme);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [labs, setLabs] = useState<LabDto[]>([]);
  const [selectedLabId, setSelectedLabId] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<ActiveView>("problems");
  const [searchQuery, setSearchQuery] = useState("");
  const [version, setVersion] = useState<VersionResponse | null>(null);

  useEffect(() => {
    void fetchVersionApi().then((v) => setVersion(v));
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      localStorage.setItem("leetkob_theme", theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  async function loadLabs(preferredId?: string): Promise<void> {
    try {
      const res = await listLabsApi();
      setLabs(res.labs);
      if (preferredId) {
        setSelectedLabId(preferredId);
      } else if (res.labs.length > 0 && !res.labs.some((l) => l.id === selectedLabId)) {
        setSelectedLabId(res.labs[0]!.id);
      }
    } catch {
      setLabs([]);
    }
  }

  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }
    void fetchMeApi(token)
      .then((res) => {
        setUser(res.user);
        setActiveView(initialViewForRole(res.user.role));
        return loadLabs();
      })
      .catch(() => {
        setStoredToken(null);
      })
      .finally(() => setCheckingAuth(false));
  }, []);

  function toggleTheme(): void {
    setTheme((prev) => (prev === "dark" ? "light" : "dark"));
  }

  function handleLoginSuccess(token: string, loggedInUser: AuthUser): void {
    setStoredToken(token);
    setUser(loggedInUser);
    setActiveView(initialViewForRole(loggedInUser.role));
    void loadLabs();
  }

  function handleLogout(): void {
    setStoredToken(null);
    setUser(null);
    setLabs([]);
    setSelectedLabId(null);
    setActiveView("problems");
  }

  if (checkingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] text-sm text-[var(--text-secondary)]">
        Đang tải phiên làm việc LeeTKOB...
      </div>
    );
  }

  if (!user) {
    return (
      <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
        <div className="flex-1">
          <LoginView onSuccess={handleLoginSuccess} theme={theme} onToggleTheme={toggleTheme} />
        </div>
        <ReleaseFooter version={version} />
      </div>
    );
  }

  const isStaff = user.role === "TA" || user.role === "ADMIN";
  const screens = roleScreens(user.role);
  const selectedLab = labs.find((l) => l.id === selectedLabId) ?? null;
  const filteredLabs = labs.filter((lab) =>
    lab.title.toLowerCase().includes(searchQuery.trim().toLowerCase()),
  );

  function openLab(labId: string): void {
    setSelectedLabId(labId);
    setActiveView("workspace");
  }

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Slim sticky OJ Forum Header (52px) */}
      <header className="sticky top-0 z-20 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="flex h-14 w-full items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6">
          <div className="flex h-full min-w-0 flex-1 items-center gap-3 sm:gap-6">
            <button
              type="button"
              onClick={() => setActiveView("problems")}
              className="flex shrink-0 items-center text-left"
            >
              <span className="text-base font-bold tracking-tight text-[var(--text-primary)]">
                LeeTKOB
              </span>
            </button>

            {/* Forum-style horizontal nav tabs with bottom indicator */}
            <nav
              aria-label="Điều hướng chính"
              className="flex h-full min-w-0 items-center gap-0.5 sm:gap-1"
            >
              {screens.adminOverview && (
                <button
                  type="button"
                  onClick={() => setActiveView("admin")}
                  className={`oj-interactive relative flex h-full shrink-0 items-center gap-1.5 whitespace-nowrap px-2 text-xs font-medium sm:px-3 ${
                    activeView === "admin"
                      ? "text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Shield className="h-3.5 w-3.5 shrink-0" />
                  <span>Quản trị</span>
                  {activeView === "admin" && (
                    <span className="absolute inset-x-1.5 bottom-0 h-0.5 bg-[var(--accent)] sm:inset-x-2" />
                  )}
                </button>
              )}
              <button
                type="button"
                onClick={() => setActiveView("problems")}
                className={`oj-interactive relative flex h-full shrink-0 items-center gap-1.5 whitespace-nowrap px-2 text-xs font-medium sm:px-3 ${
                  activeView === "problems"
                    ? "text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <ListChecks className="h-3.5 w-3.5 shrink-0" />
                <span className="sm:hidden">Bài tập</span>
                <span className="hidden sm:inline">Danh sách bài tập</span>
                <span className="font-mono-code rounded bg-[var(--bg-hover)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)] tabular-nums">
                  {labs.length}
                </span>
                {activeView === "problems" && (
                  <span className="absolute inset-x-1.5 bottom-0 h-0.5 bg-[var(--accent)] sm:inset-x-2" />
                )}
              </button>

              {selectedLab && (
                <button
                  type="button"
                  onClick={() => setActiveView("workspace")}
                  className={`oj-interactive relative hidden h-full min-w-0 items-center gap-1.5 whitespace-nowrap px-2 text-xs font-medium sm:flex sm:px-3 ${
                    activeView === "workspace"
                      ? "text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {isStaff ? (
                    <ClipboardCheck className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <Code2 className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="max-w-44 truncate">{selectedLab.title}</span>
                  {activeView === "workspace" && (
                    <span className="absolute inset-x-2 bottom-0 h-0.5 bg-[var(--accent)]" />
                  )}
                </button>
              )}

              {isStaff && (
                <button
                  type="button"
                  onClick={() => setActiveView("create")}
                  className={`oj-interactive relative flex h-full shrink-0 items-center gap-1.5 whitespace-nowrap px-2 text-xs font-medium sm:px-3 ${
                    activeView === "create"
                      ? "text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                  <span>Tạo Lab</span>
                  {activeView === "create" && (
                    <span className="absolute inset-x-1.5 bottom-0 h-0.5 bg-[var(--accent)] sm:inset-x-2" />
                  )}
                </button>
              )}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            {user.classes.length > 0 && (
              <span className="font-mono-code hidden rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-1 text-[11px] text-[var(--text-secondary)] md:inline-block">
                {user.classes.map((c) => c.code).join(", ")}
              </span>
            )}

            <div className="hidden items-center gap-2 border-l border-[var(--border-subtle)] pl-3 sm:flex">
              <span className="text-xs font-medium text-[var(--text-primary)]">
                {user.fullName}
              </span>
              <span className="font-mono-code rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                {user.role}
              </span>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              className="oj-btn-secondary inline-flex h-8 w-8 items-center justify-center"
              aria-label="Đổi giao diện Sáng / Tối"
              title="Đổi giao diện Sáng / Tối"
            >
              {theme === "dark" ? (
                <Sun className="h-3.5 w-3.5" />
              ) : (
                <Moon className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={handleLogout}
              className="oj-btn-secondary inline-flex h-8 items-center gap-1.5 px-2.5 text-xs"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Đăng xuất</span>
            </button>
          </div>
        </div>
      </header>

      <main className="w-full flex-1 px-4 py-5 sm:px-6">
        {activeView === "admin" && screens.adminOverview ? (
          <AdminOverviewPanel labs={labs} onOpenLab={openLab} />
        ) : activeView === "create" && isStaff ? (
          <CreateLabForm
            classes={user.classes}
            onCreated={(newLab) => {
              setSelectedLabId(newLab.id);
              setActiveView("workspace");
              void loadLabs(newLab.id);
            }}
            onCancel={() => setActiveView(selectedLab ? "workspace" : "problems")}
          />
        ) : activeView === "workspace" && selectedLab ? (
          <div className="space-y-4">
            {/* Compact breadcrumb & quick lab switcher */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                <button
                  type="button"
                  onClick={() => setActiveView("problems")}
                  className="hover:text-[var(--text-primary)] hover:underline"
                >
                  Danh sách bài tập
                </button>
                <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                <span className="font-medium text-[var(--text-primary)]">{selectedLab.title}</span>
              </div>

              {labs.length > 1 && (
                <select
                  aria-label="Chuyển nhanh bài lab"
                  value={selectedLab.id}
                  onChange={(e) => setSelectedLabId(e.target.value)}
                  className="oj-input px-2.5 py-1 text-xs"
                >
                  {labs.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {screens.reviewQueue ? (
              <TaReviewQueuePanel
                lab={selectedLab}
                onLabPublished={() => void loadLabs(selectedLab.id)}
              />
            ) : screens.adminOverview ? (
              <AdminLabReadOnly lab={selectedLab} />
            ) : (
              <StudentLabWorkspace lab={selectedLab} />
            )}
          </div>
        ) : (
          /* Problemset Forum Table View (LeetCode / Codeforces / AtCoder inspired) */
          <div className="space-y-4">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <h1 className="text-xl font-bold tracking-tight">Danh sách bài tập C++17</h1>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  {screens.adminOverview
                    ? "Xem cấu hình các bài lab của mọi lớp (chỉ đọc). Duyệt và Publish do TA phụ trách lớp thực hiện."
                    : isStaff
                      ? "Chọn một bài lab để mở hàng chờ duyệt ràng buộc hoặc tạo bài tập mới cho lớp phụ trách."
                      : "Chọn một bài lab để xem đề, danh sách ràng buộc và nộp mã nguồn C++17 trước hạn."}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm tên lab..."
                    className="oj-input w-56 py-1.5 pl-8 pr-3 text-xs"
                  />
                </div>
                {isStaff && (
                  <button
                    type="button"
                    onClick={() => setActiveView("create")}
                    className="oj-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Tạo Lab mới</span>
                  </button>
                )}
              </div>
            </div>

            <div className="oj-panel overflow-hidden">
              {filteredLabs.length === 0 ? (
                <div className="px-6 py-14 text-center">
                  <p className="text-sm font-medium text-[var(--text-primary)]">
                    {labs.length === 0
                      ? isStaff
                        ? "Chưa có bài lab nào trong lớp của bạn."
                        : "Chưa có bài lab nào được mở trong lớp của bạn."
                      : "Không tìm thấy bài lab khớp từ khóa."}
                  </p>
                  {isStaff && labs.length === 0 && (
                    <button
                      type="button"
                      onClick={() => setActiveView("create")}
                      className="oj-btn-primary mt-4 inline-flex items-center gap-1.5 px-4 py-2 text-xs"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Tạo bài lab đầu tiên</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)]">
                        <th className="w-12 px-4 py-3 font-medium">#</th>
                        <th className="px-4 py-3 font-medium">Bài tập</th>
                        <th className="px-4 py-3 font-medium">Ràng buộc</th>
                        <th className="px-4 py-3 font-medium">Giới hạn</th>
                        <th className="px-4 py-3 font-medium">Hạn nộp</th>
                        <th className="px-4 py-3 font-medium">Trạng thái</th>
                        <th className="px-4 py-3 text-right font-medium">Thao tác</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {filteredLabs.map((lab, idx) => {
                        const isPastDue = Date.now() > new Date(lab.dueAt).getTime();
                        return (
                          <tr key={lab.id} className="oj-interactive hover:bg-[var(--bg-hover)]">
                            <td className="font-mono-code px-4 py-3.5 text-[var(--text-muted)] tabular-nums">
                              {String(idx + 1).padStart(2, "0")}
                            </td>
                            <td className="px-4 py-3.5">
                              <button
                                type="button"
                                onClick={() => openLab(lab.id)}
                                className="text-left text-sm font-semibold text-[var(--text-primary)] hover:text-[var(--accent)]"
                              >
                                {lab.title}
                              </button>
                              <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                                {lab.totalTestCases} test cases
                              </div>
                            </td>
                            <td className="px-4 py-3.5">
                              <div className="flex flex-wrap gap-1">
                                {lab.constraints.map((c) => (
                                  <span
                                    key={c.code}
                                    className="font-mono-code rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]"
                                    title={c.description}
                                  >
                                    {c.code} (-{c.deduction}đ)
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="font-mono-code px-4 py-3.5 text-[var(--text-secondary)] tabular-nums">
                              {lab.cpuTimeLimitSeconds}s / {lab.memoryLimitMb} MB
                            </td>
                            <td className="font-mono-code px-4 py-3.5 text-[var(--text-secondary)] tabular-nums">
                              {new Date(lab.dueAt).toLocaleString("vi-VN")}
                            </td>
                            <td className="px-4 py-3.5">
                              {lab.publishedAt ? (
                                <span className="rounded bg-[var(--verdict-ac-bg)] px-2 py-0.5 font-medium text-[var(--verdict-ac)]">
                                  Đã công bố
                                </span>
                              ) : isPastDue ? (
                                <span className="rounded bg-[var(--verdict-tle-bg)] px-2 py-0.5 font-medium text-[var(--verdict-tle)]">
                                  Hết hạn nộp
                                </span>
                              ) : (
                                <span className="rounded bg-[var(--verdict-info-bg)] px-2 py-0.5 font-medium text-[var(--verdict-info)]">
                                  Đang mở
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3.5 text-right">
                              <button
                                type="button"
                                onClick={() => openLab(lab.id)}
                                className="oj-btn-secondary px-3 py-1.5 text-xs"
                              >
                                {screens.reviewQueue
                                  ? "Mở hàng duyệt"
                                  : screens.adminOverview
                                    ? "Xem lab"
                                    : "Làm bài"}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </main>
      <ReleaseFooter version={version} />
    </div>
  );
}
