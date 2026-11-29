import { useEffect, useState } from "react";
import { FileCode2, LogOut, Plus } from "lucide-react";
import { CreateLabForm } from "./components/CreateLabForm.js";
import { LoginView } from "./components/LoginView.js";
import { StudentLabWorkspace } from "./components/StudentLabWorkspace.js";
import { TaReviewQueuePanel } from "./components/TaReviewQueuePanel.js";
import {
  fetchMeApi,
  getStoredToken,
  listLabsApi,
  setStoredToken,
  type AuthUser,
  type LabDto,
} from "./lib/api.js";

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [labs, setLabs] = useState<LabDto[]>([]);
  const [selectedLabId, setSelectedLabId] = useState<string | null>(null);
  const [creatingLab, setCreatingLab] = useState(false);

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
        return loadLabs();
      })
      .catch(() => {
        setStoredToken(null);
      })
      .finally(() => setCheckingAuth(false));
  }, []);

  function handleLoginSuccess(token: string, loggedInUser: AuthUser): void {
    setStoredToken(token);
    setUser(loggedInUser);
    setCreatingLab(false);
    void loadLabs();
  }

  function handleLogout(): void {
    setStoredToken(null);
    setUser(null);
    setLabs([]);
    setSelectedLabId(null);
    setCreatingLab(false);
  }

  if (checkingAuth) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-sm text-slate-400">
        Đang tải phiên đăng nhập LeeTKOB...
      </div>
    );
  }

  if (!user) {
    return <LoginView onSuccess={handleLoginSuccess} />;
  }

  const isStaff = user.role === "TA" || user.role === "ADMIN";
  const selectedLab = labs.find((l) => l.id === selectedLabId) ?? null;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/80 px-6 py-4">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <FileCode2 className="h-6 w-6 text-emerald-400" />
            <div>
              <h1 className="text-lg font-bold tracking-tight">LeeTKOB</h1>
              <p className="text-xs text-slate-400">
                {user.fullName} ({user.email}) ·{" "}
                <span className="font-semibold text-emerald-400">{user.role}</span>
                {user.classes.length > 0 && ` · Lớp: ${user.classes.map((c) => c.code).join(", ")}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {isStaff && (
              <button
                type="button"
                onClick={() => setCreatingLab((v) => !v)}
                className="flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400"
              >
                <Plus className="h-4 w-4" /> Tạo Lab mới
              </button>
            )}
            <button
              type="button"
              onClick={handleLogout}
              className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs text-slate-300 hover:bg-slate-700"
            >
              <LogOut className="h-3.5 w-3.5" /> Đăng xuất
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-6 py-8">
        {creatingLab && isStaff ? (
          <CreateLabForm
            classes={user.classes}
            onCreated={(newLab) => {
              setCreatingLab(false);
              void loadLabs(newLab.id);
            }}
            onCancel={() => setCreatingLab(false)}
          />
        ) : (
          <>
            {/* Lab selector bar */}
            <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-900 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-slate-400">Danh sách Lab:</span>
                {labs.length === 0 ? (
                  <span className="text-xs text-slate-500">
                    {isStaff
                      ? 'Chưa có lab nào — bấm "Tạo Lab mới" để tạo lab.'
                      : "Chưa có lab nào mở trong lớp của bạn."}
                  </span>
                ) : (
                  labs.map((lab) => (
                    <button
                      key={lab.id}
                      type="button"
                      onClick={() => setSelectedLabId(lab.id)}
                      className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                        selectedLab?.id === lab.id
                          ? "bg-emerald-500 text-slate-950"
                          : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                      }`}
                    >
                      {lab.title}
                    </button>
                  ))
                )}
              </div>
              {selectedLab && (
                <span className="text-xs text-slate-400">
                  {selectedLab.constraints.length} ràng buộc · {selectedLab.totalTestCases} test
                  cases
                </span>
              )}
            </section>

            {selectedLab &&
              (isStaff ? (
                <TaReviewQueuePanel
                  lab={selectedLab}
                  onLabPublished={() => void loadLabs(selectedLab.id)}
                />
              ) : (
                <StudentLabWorkspace lab={selectedLab} />
              ))}
          </>
        )}
      </main>
    </div>
  );
}
