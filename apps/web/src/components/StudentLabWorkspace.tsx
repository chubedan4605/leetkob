import { useEffect, useState, type ChangeEvent } from "react";
import { SANDBOX_DEFAULTS } from "@leetkob/contracts";
import { Clock, RefreshCw, Upload } from "lucide-react";
import {
  ApiError,
  listLabSubmissionsApi,
  submitSolutionApi,
  type LabDto,
  type StudentSubmissionDto,
} from "../lib/api.js";

interface StudentLabWorkspaceProps {
  lab: LabDto;
}

const DEFAULT_CPP = "#include <iostream>\n#include <vector>\n\nint main() {\n    return 0;\n}\n";

function verdictBadgeClass(verdict: StudentSubmissionDto["status"]): string {
  switch (verdict) {
    case "AC":
      return "bg-emerald-500/20 text-emerald-300";
    case "PENDING":
    case "RUNNING":
      return "bg-sky-500/20 text-sky-300";
    default:
      return "bg-rose-500/20 text-rose-300";
  }
}

export function StudentLabWorkspace({ lab }: StudentLabWorkspaceProps) {
  const [sourceCode, setSourceCode] = useState(DEFAULT_CPP);
  const [submissions, setSubmissions] = useState<StudentSubmissionDto[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const codeBytes = new TextEncoder().encode(sourceCode).length;
  const exceedsSize = codeBytes > SANDBOX_DEFAULTS.MAX_SOURCE_BYTES;

  async function refreshSubmissions(): Promise<void> {
    try {
      const res = await listLabSubmissionsApi(lab.id);
      setSubmissions(res.submissions);
    } catch {
      // Ignore transient polling failures
    }
  }

  useEffect(() => {
    void refreshSubmissions();
  }, [lab.id]);

  // Poll automatically while any submission is queued (PENDING) or judging (RUNNING)
  const hasInFlight = submissions.some((s) => s.status === "PENDING" || s.status === "RUNNING");
  useEffect(() => {
    if (!hasInFlight) return;
    const timer = window.setInterval(() => {
      void refreshSubmissions();
    }, 1500);
    return () => window.clearInterval(timer);
  }, [hasInFlight, lab.id]);

  function handleFileUpload(e: ChangeEvent<HTMLInputElement>): void {
    const file = e.target.files?.[0];
    if (!file) return;
    void file.text().then((txt) => setSourceCode(txt));
  }

  async function handleSubmit(): Promise<void> {
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const idemKey = crypto.randomUUID();
      const res = await submitSolutionApi(lab.id, sourceCode, idemKey);
      setSuccessMsg(
        `Đã đưa bài nộp ${res.submissionId.slice(0, 8)} vào hàng đợi chấm (${res.status}).`,
      );
      await refreshSubmissions();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Nộp bài thất bại.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-6 lg:col-span-5">
          <div className="flex items-center justify-between">
            <span className="rounded bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-400">
              Hạn: {new Date(lab.dueAt).toLocaleString()}
            </span>
            <span className="text-xs text-slate-400">
              C++17 · {lab.cpuTimeLimitSeconds}s · {lab.memoryLimitMb} MB
            </span>
          </div>
          <h2 className="text-xl font-semibold">{lab.title}</h2>
          <pre className="whitespace-pre-wrap rounded-lg bg-slate-950 p-3 font-sans text-sm text-slate-300">
            {lab.statementMd}
          </pre>

          {lab.testCases.length > 0 && (
            <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs">
              <h3 className="font-semibold text-slate-300">
                Sample Test Cases ({lab.testCases.length} / {lab.totalTestCases} tổng số test)
              </h3>
              {lab.testCases.map((tc, i) => (
                <div
                  key={tc.testCaseId ?? i}
                  className="grid gap-2 border-t border-slate-800 pt-2 md:grid-cols-2"
                >
                  <div>
                    <div className="text-slate-500">Input #{i + 1}</div>
                    <pre className="mt-1 rounded bg-slate-900 p-1.5 font-mono text-slate-200">
                      {tc.input}
                    </pre>
                  </div>
                  <div>
                    <div className="text-slate-500">Expected Output #{i + 1}</div>
                    <pre className="mt-1 rounded bg-slate-900 p-1.5 font-mono text-slate-200">
                      {tc.expectedOutput}
                    </pre>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
            <h3 className="text-sm font-semibold text-amber-300">
              Ràng buộc bắt buộc & Mức trừ (FAQ-06)
            </h3>
            <ul className="space-y-1.5 text-xs text-slate-200">
              {lab.constraints.map((c) => (
                <li key={c.code}>
                  <strong>
                    {c.code} (-{c.deduction} điểm):
                  </strong>{" "}
                  {c.description}
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-4 text-xs text-slate-300">
            <p className="font-semibold text-sky-300">Thông báo soát tự động (FAQ-06, FAQ-12):</p>
            <ul className="mt-1 list-disc space-y-1 pl-4">
              <li>Bài nộp cuối cùng trước hạn là bài được tính điểm (FAQ-02).</li>
              <li>Code Accepted sẽ được soát bằng luật cứng AST và mô hình ngôn ngữ.</li>
              <li>Mô hình chỉ nhận đề, ràng buộc và code đã xóa comment, họ tên, MSSV.</li>
              <li>
                Trước khi TA duyệt & Publish, bạn chỉ thấy kết quả chấm test (queued → judged),
                không thấy khoản trừ hay verdict ràng buộc (FAQ-09, FAQ-12).
              </li>
            </ul>
          </div>
        </section>

        <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="cpp-editor" className="text-sm font-semibold">
              Mã nguồn C++17 (<code>g++ -std=c++17 -O2</code>)
            </label>
            <div className="flex items-center gap-3">
              <label className="flex cursor-pointer items-center gap-1.5 rounded bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700">
                <Upload className="h-3.5 w-3.5" /> Chọn file .cpp
                <input
                  type="file"
                  accept=".cpp,.cc,.cxx,.h,.hpp,.txt"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </label>
              <span
                className={`font-mono text-xs ${
                  exceedsSize ? "font-bold text-rose-400" : "text-slate-400"
                }`}
              >
                {(codeBytes / 1024).toFixed(2)} / 64.00 KB
              </span>
            </div>
          </div>

          <textarea
            id="cpp-editor"
            value={sourceCode}
            onChange={(e) => setSourceCode(e.target.value)}
            rows={15}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 p-4 font-mono text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
          />

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
              {error}
            </div>
          )}
          {successMsg && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-300">
              {successMsg}
            </div>
          )}

          <div className="flex items-center justify-between">
            <span className="text-xs text-slate-400">
              Tự động gắn <code>Idempotency-Key</code> chống nộp đúp (D1)
            </span>
            <button
              type="button"
              disabled={submitting || exceedsSize || codeBytes === 0}
              onClick={() => void handleSubmit()}
              className="rounded-lg bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {submitting ? "Đang nộp..." : "Nộp bài vào hàng đợi"}
            </button>
          </div>
        </section>
      </div>

      {/* Submission history with live queued -> judged status */}
      <section className="rounded-xl border border-slate-800 bg-slate-900 p-6">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-emerald-400" />
            <h3 className="text-sm font-semibold">
              Lịch sử bài nộp của bạn ({submissions.length})
            </h3>
          </div>
          <button
            type="button"
            onClick={() => void refreshSubmissions()}
            className="flex items-center gap-1.5 rounded bg-slate-800 px-3 py-1 text-xs text-slate-300 hover:bg-slate-700"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Làm mới
          </button>
        </div>

        {submissions.length === 0 ? (
          <p className="text-xs text-slate-400">Chưa có bài nộp nào cho lab này.</p>
        ) : (
          <div className="space-y-2">
            {submissions.map((sub) => (
              <div
                key={sub.submissionId}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950 px-4 py-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-slate-200">
                      #{sub.submissionId.slice(0, 8)}
                    </span>
                    <span
                      className={`rounded px-2 py-0.5 font-semibold ${verdictBadgeClass(sub.status)}`}
                    >
                      {sub.status === "PENDING"
                        ? "QUEUED (PENDING)"
                        : sub.status === "RUNNING"
                          ? "JUDGING (RUNNING)"
                          : sub.status}
                    </span>
                    {sub.isCounted && (
                      <span className="rounded bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
                        Bài được tính (FAQ-02)
                      </span>
                    )}
                  </div>
                  <p className="text-slate-400">
                    Nộp lúc: {new Date(sub.receivedAt).toLocaleString()} ·{" "}
                    {sub.judgedAt
                      ? `Đã chấm: ${sub.passedTests}/${sub.totalTests} tests`
                      : "Đang chờ worker chấm trong sandbox..."}
                  </p>
                  {sub.compileMessage && (
                    <pre className="mt-1 max-h-24 overflow-auto rounded bg-slate-900 p-2 font-mono text-[11px] text-rose-300">
                      {sub.compileMessage}
                    </pre>
                  )}
                </div>
                <span className="text-slate-500">
                  {sub.status === "AC"
                    ? "Đã chấm AC — chờ TA duyệt ràng buộc trước khi Publish (FAQ-12)"
                    : `${(sub.codeByteLength / 1024).toFixed(2)} KB`}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
