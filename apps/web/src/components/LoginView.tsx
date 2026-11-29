import { useState, type FormEvent } from "react";
import { Lock, Moon, Sun } from "lucide-react";
import { ApiError, loginApi, type AuthUser } from "../lib/api.js";

interface LoginViewProps {
  onSuccess: (token: string, user: AuthUser) => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
}

const DEMO_QUICK_ACCOUNTS = [
  { label: "TA Lớp A", email: "ta1@leetkob.test", password: "TaOnePassword123!" },
  { label: "TA Lớp B", email: "ta2@leetkob.test", password: "TaTwoPassword123!" },
  { label: "Sinh viên 1", email: "student1@leetkob.test", password: "StudentOne123!" },
  { label: "Sinh viên 2", email: "student2@leetkob.test", password: "StudentTwo123!" },
  { label: "Admin", email: "admin@leetkob.test", password: "AdminPassword123!" },
] as const;

export function LoginView({ onSuccess, theme, onToggleTheme }: LoginViewProps) {
  const [email, setEmail] = useState("ta1@leetkob.test");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await loginApi(email.trim(), password);
      onSuccess(res.accessToken, res.user);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Không thể kết nối tới máy chủ API.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between px-6">
          <div className="flex items-center gap-2.5">
            <span className="font-mono-code inline-flex h-7 w-7 items-center justify-center rounded-[var(--radius-sm)] bg-[var(--accent)] text-xs font-bold text-[var(--accent-ink)]">
              LK
            </span>
            <span className="text-base font-bold tracking-tight">LeeTKOB</span>
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            className="oj-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
            aria-label="Chuyển giao diện Sáng / Tối"
          >
            {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            <span>{theme === "dark" ? "Sáng" : "Tối"}</span>
          </button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 items-center px-6 py-10">
        <div className="grid w-full gap-10 lg:grid-cols-12 lg:items-center">
          {/* Left: Product truth — live code-review diff frame, zero marketing fluff */}
          <section className="space-y-6 lg:col-span-7">
            <div className="space-y-3">
              <h1 className="max-w-xl text-3xl font-bold leading-tight tracking-tight break-words sm:text-4xl">
                Chấm bài C++17 cô lập và soát ràng buộc đề có trợ giảng duyệt
              </h1>
              <p className="max-w-lg text-sm leading-relaxed text-[var(--text-secondary)]">
                Mỗi bài nộp chạy trong Docker sandbox không mạng. Bài đạt Accepted đi qua luật cứng
                AST và mô hình ngôn ngữ rồi dừng lại ở hàng chờ TA trước khi công bố điểm.
              </p>
            </div>

            {/* Real product UI preview: AST constraint diff frame */}
            <div className="oj-panel overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-inset)] px-4 py-2.5 text-xs">
                <div className="flex items-center gap-3">
                  <span className="font-mono-code font-semibold text-[var(--text-primary)]">
                    sort-merge/s01.cpp
                  </span>
                  <span className="rounded bg-[var(--verdict-ac-bg)] px-2 py-0.5 font-mono-code font-medium text-[var(--verdict-ac)]">
                    AC
                  </span>
                </div>
                <span className="font-mono-code text-[var(--text-muted)]">g++ -std=c++17 -O2</span>
              </div>

              <div className="font-mono-code overflow-x-auto bg-[var(--bg-inset)] py-2 text-xs leading-6">
                <div className="flex px-4 text-[var(--text-muted)]">
                  <span className="w-8 shrink-0 select-none text-right pr-3 tabular-nums">9</span>
                  <span>std::vector&lt;int&gt; a(n);</span>
                </div>
                <div className="flex px-4 text-[var(--text-secondary)]">
                  <span className="w-8 shrink-0 select-none text-right pr-3 tabular-nums">10</span>
                  <span>for (int i = 0; i &lt; n; i++) std::cin &gt;&gt; a[i];</span>
                </div>
                <div className="flex border-l-2 border-[var(--verdict-wa)] bg-[var(--verdict-wa-bg)] px-4 text-[var(--text-primary)]">
                  <span className="w-8 shrink-0 select-none text-right pr-3 font-semibold text-[var(--verdict-wa)] tabular-nums">
                    11
                  </span>
                  <span className="font-medium">std::sort(a.begin(), a.end());</span>
                </div>
                <div className="flex px-4 text-[var(--text-secondary)]">
                  <span className="w-8 shrink-0 select-none text-right pr-3 tabular-nums">12</span>
                  <span>for (int x : a) std::cout &lt;&lt; x &lt;&lt; &quot; &quot;;</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] px-4 py-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-[var(--verdict-wa-bg)] px-2 py-0.5 font-mono-code font-semibold text-[var(--verdict-wa)]">
                    C1 (-3.0đ)
                  </span>
                  <span className="text-[var(--text-secondary)]">
                    Luật cứng AST phát hiện lời gọi bị cấm ở dòng 11 — chờ TA xác nhận
                  </span>
                </div>
                <span className="font-mono-code text-[11px] text-[var(--text-muted)]">
                  FAQ-09 / FAQ-12
                </span>
              </div>
            </div>
          </section>

          {/* Right: Matte Sign-in Form */}
          <section className="oj-panel p-6 sm:p-8 lg:col-span-5">
            <div className="mb-6 space-y-1">
              <h2 className="text-lg font-semibold">Đăng nhập vào lớp học</h2>
              <p className="text-xs text-[var(--text-secondary)]">
                Phân quyền cô lập theo lớp học (Admin, TA, Sinh viên — FAQ-01).
              </p>
            </div>

            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="login-email"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Email tài khoản
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="ta1@leetkob.test"
                  className="oj-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="login-password"
                  className="block text-xs font-medium text-[var(--text-secondary)]"
                >
                  Mật khẩu
                </label>
                <input
                  id="login-password"
                  type="password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Nhập mật khẩu"
                  className="oj-input w-full px-3.5 py-2.5 text-sm"
                />
              </div>

              {error && (
                <div
                  role="alert"
                  className="rounded-[var(--radius-sm)] border border-[var(--verdict-wa)] bg-[var(--verdict-wa-bg)] px-3.5 py-2.5 text-xs text-[var(--verdict-wa)]"
                >
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="oj-btn-primary flex w-full items-center justify-center gap-2 px-4 py-2.5 text-sm"
              >
                <Lock className="h-4 w-4" />
                <span>{submitting ? "Đang xác thực..." : "Đăng nhập"}</span>
              </button>
            </form>

            {/* Quick-fill synthetic demo accounts for PA#3 testing */}
            <div className="mt-6 border-t border-[var(--border-subtle)] pt-5">
              <p className="mb-2.5 text-xs font-medium text-[var(--text-secondary)]">
                Điền nhanh tài khoản thử nghiệm (PA#3):
              </p>
              <div className="flex flex-wrap gap-1.5">
                {DEMO_QUICK_ACCOUNTS.map((acc) => (
                  <button
                    key={acc.email}
                    type="button"
                    onClick={() => {
                      setEmail(acc.email);
                      setPassword(acc.password);
                      setError(null);
                    }}
                    className="oj-btn-secondary px-2.5 py-1 text-xs"
                  >
                    {acc.label}
                  </button>
                ))}
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
