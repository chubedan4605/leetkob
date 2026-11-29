import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { SANDBOX_DEFAULTS } from "@leetkob/contracts";
import { Check, Clock, Copy, FileCode2, RefreshCw, RotateCcw, Send, Upload } from "lucide-react";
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

const DEFAULT_CPP = `#include <iostream>
#include <vector>

int main() {
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);

    return 0;
}
`;

function verdictPillStyle(verdict: StudentSubmissionDto["status"]): string {
  switch (verdict) {
    case "AC":
      return "bg-[var(--verdict-ac-bg)] text-[var(--verdict-ac)]";
    case "PENDING":
    case "RUNNING":
      return "bg-[var(--verdict-info-bg)] text-[var(--verdict-info)]";
    case "TLE":
    case "MLE":
      return "bg-[var(--verdict-tle-bg)] text-[var(--verdict-tle)]";
    default:
      return "bg-[var(--verdict-wa-bg)] text-[var(--verdict-wa)]";
  }
}

function isHardRuleDescription(desc: string): boolean {
  return /^\s*Do not (?:use|call)\b/i.test(desc);
}

export function StudentLabWorkspace({ lab }: StudentLabWorkspaceProps) {
  const [leftTab, setLeftTab] = useState<"statement" | "submissions">("statement");
  const [sourceCode, setSourceCode] = useState(DEFAULT_CPP);
  const [submissions, setSubmissions] = useState<StudentSubmissionDto[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const gutterRef = useRef<HTMLDivElement>(null);

  const codeBytes = new TextEncoder().encode(sourceCode).length;
  const exceedsSize = codeBytes > SANDBOX_DEFAULTS.MAX_SOURCE_BYTES;
  const sizePercent = Math.min(100, (codeBytes / SANDBOX_DEFAULTS.MAX_SOURCE_BYTES) * 100);
  const lineCount = Math.max(1, sourceCode.split("\n").length);

  async function refreshSubmissions(): Promise<void> {
    try {
      const res = await listLabSubmissionsApi(lab.id);
      setSubmissions(res.submissions);
    } catch {
      // Ignore transient polling errors
    }
  }

  useEffect(() => {
    void refreshSubmissions();
  }, [lab.id]);

  // Auto-poll while any submission is queued or running inside sandbox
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

  function handleEditorKeyDown(e: KeyboardEvent<HTMLTextAreaElement>): void {
    if (e.key === "Tab") {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const updated = sourceCode.slice(0, start) + "    " + sourceCode.slice(end);
      setSourceCode(updated);
      requestAnimationFrame(() => {
        target.selectionStart = target.selectionEnd = start + 4;
      });
    }
  }

  function handleCopy(key: string, text: string): void {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1200);
    });
  }

  async function handleSubmit(): Promise<void> {
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const idemKey = crypto.randomUUID();
      const res = await submitSolutionApi(lab.id, sourceCode, idemKey);
      setSuccessMsg(
        `Đã đưa bài nộp #${res.submissionId.slice(0, 8)} vào hàng đợi chấm (${res.status}).`,
      );
      setLeftTab("submissions");
      await refreshSubmissions();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Nộp bài thất bại.");
    } finally {
      setSubmitting(false);
    }
  }

  const latestSubmission = submissions[0] ?? null;

  return (
    <div className="oj-panel grid overflow-hidden lg:min-h-[calc(100vh-9.5rem)] lg:grid-cols-12">
      {/* LEFT PANE: Problem Statement, Constraints & Submission History (OJ Split-Pane) */}
      <section className="flex flex-col border-b border-[var(--border-subtle)] lg:col-span-5 lg:border-b-0 lg:border-r">
        {/* Pane Tabs */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2">
          <div className="flex items-center">
            <button
              type="button"
              onClick={() => setLeftTab("statement")}
              className={`oj-interactive relative px-3 py-2.5 text-xs font-medium ${
                leftTab === "statement"
                  ? "text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              Đề bài & Ràng buộc
              {leftTab === "statement" && (
                <span className="absolute inset-x-2 bottom-0 h-0.5 bg-[var(--accent)]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setLeftTab("submissions")}
              className={`oj-interactive relative flex items-center gap-1.5 px-3 py-2.5 text-xs font-medium ${
                leftTab === "submissions"
                  ? "text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span>Lịch sử nộp bài</span>
              <span className="font-mono-code rounded bg-[var(--bg-hover)] px-1.5 py-0.5 text-[11px] tabular-nums">
                {submissions.length}
              </span>
              {leftTab === "submissions" && (
                <span className="absolute inset-x-2 bottom-0 h-0.5 bg-[var(--accent)]" />
              )}
            </button>
          </div>

          {leftTab === "submissions" && (
            <button
              type="button"
              onClick={() => void refreshSubmissions()}
              className="oj-interactive inline-flex items-center gap-1 rounded px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
            >
              <RefreshCw className="h-3 w-3" />
              <span>Làm mới</span>
            </button>
          )}
        </div>

        {/* Pane Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {leftTab === "statement" ? (
            <div className="space-y-6">
              {/* Problem title & structured limits bar (zero middle dots) */}
              <div className="space-y-3">
                <h2 className="text-xl font-bold tracking-tight break-words">{lab.title}</h2>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono-code rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-0.5 text-[var(--text-secondary)] tabular-nums">
                    CPU {lab.cpuTimeLimitSeconds}s
                  </span>
                  <span className="font-mono-code rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-0.5 text-[var(--text-secondary)] tabular-nums">
                    RAM {lab.memoryLimitMb} MB
                  </span>
                  <span className="font-mono-code rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2 py-0.5 text-[var(--text-secondary)] tabular-nums">
                    Hạn {new Date(lab.dueAt).toLocaleString("vi-VN")}
                  </span>
                </div>
              </div>

              {/* Statement prose */}
              <div className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--text-primary)]">
                {lab.statementMd}
              </div>

              {/* Sample I/O */}
              {lab.testCases.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold text-[var(--text-secondary)]">
                      Ví dụ mẫu ({lab.testCases.length} / {lab.totalTestCases} bộ test)
                    </h3>
                  </div>

                  <div className="space-y-3">
                    {lab.testCases.map((tc, idx) => (
                      <div
                        key={tc.testCaseId ?? idx}
                        className="overflow-hidden rounded-[var(--radius-sm)] border border-[var(--border-subtle)]"
                      >
                        <div className="grid divide-y divide-[var(--border-subtle)] sm:grid-cols-2 sm:divide-x sm:divide-y-0">
                          <div className="bg-[var(--bg-inset)] p-3">
                            <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                              <span>Input #{idx + 1}</span>
                              <button
                                type="button"
                                onClick={() => handleCopy(`in-${idx}`, tc.input)}
                                className="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
                              >
                                {copiedKey === `in-${idx}` ? (
                                  <Check className="h-3 w-3 text-[var(--verdict-ac)]" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                              </button>
                            </div>
                            <pre className="font-mono-code overflow-x-auto text-xs text-[var(--text-primary)]">
                              {tc.input}
                            </pre>
                          </div>

                          <div className="bg-[var(--bg-inset)] p-3">
                            <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                              <span>Output #{idx + 1}</span>
                              <button
                                type="button"
                                onClick={() => handleCopy(`out-${idx}`, tc.expectedOutput)}
                                className="inline-flex items-center gap-1 hover:text-[var(--text-primary)]"
                              >
                                {copiedKey === `out-${idx}` ? (
                                  <Check className="h-3 w-3 text-[var(--verdict-ac)]" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                              </button>
                            </div>
                            <pre className="font-mono-code overflow-x-auto text-xs text-[var(--text-primary)]">
                              {tc.expectedOutput}
                            </pre>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Constraints & Deductions Table (FAQ-06) */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold text-[var(--text-secondary)]">
                  Ràng buộc đề bài & Mức trừ (FAQ-06)
                </h3>
                <div className="overflow-hidden rounded-[var(--radius-sm)] border border-[var(--border-subtle)]">
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-muted)]">
                        <th className="w-16 px-3 py-2 font-medium">Mã</th>
                        <th className="px-3 py-2 font-medium">Yêu cầu</th>
                        <th className="w-20 px-3 py-2 text-right font-medium">Mức trừ</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {lab.constraints.map((c) => {
                        const hard = isHardRuleDescription(c.description);
                        return (
                          <tr key={c.code}>
                            <td className="px-3 py-2.5 align-top">
                              <span className="font-mono-code font-semibold text-[var(--text-primary)]">
                                {c.code}
                              </span>
                              <div className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                                {hard ? "Luật AST" : "Ngữ nghĩa"}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 align-top leading-relaxed text-[var(--text-secondary)]">
                              {c.description}
                            </td>
                            <td className="font-mono-code px-3 py-2.5 text-right align-top font-semibold text-[var(--verdict-wa)] tabular-nums">
                              -{c.deduction}đ
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Calm AI Review Disclosure Strip (FAQ-06, FAQ-08, FAQ-12) */}
              <div className="border-l-2 border-[var(--accent)] bg-[var(--bg-inset)] px-4 py-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                <p className="font-semibold text-[var(--text-primary)]">
                  Quy định chấm & soát ràng buộc (FAQ-02, FAQ-06, FAQ-08)
                </p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4">
                  <li>Bài nộp cuối cùng trước hạn là bài được tính điểm.</li>
                  <li>
                    Code đạt Accepted được soát bằng luật AST và mô hình (đã xóa comment, tên,
                    MSSV).
                  </li>
                  <li>
                    Mô hình không quyết mức trừ; kết quả soát chỉ hiện sau khi TA duyệt và Publish.
                  </li>
                </ul>
              </div>
            </div>
          ) : (
            /* Submission History Tab */
            <div className="space-y-3">
              {submissions.length === 0 ? (
                <div className="py-12 text-center text-xs text-[var(--text-muted)]">
                  <Clock className="mx-auto mb-2 h-5 w-5 opacity-60" />
                  Chưa có bài nộp nào cho lab này.
                </div>
              ) : (
                <div className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-sm)] border border-[var(--border-subtle)]">
                  {submissions.map((sub) => (
                    <div key={sub.submissionId} className="space-y-2 p-3.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="font-mono-code font-semibold text-[var(--text-primary)]">
                            #{sub.submissionId.slice(0, 8)}
                          </span>
                          <span
                            className={`font-mono-code rounded px-2 py-0.5 font-semibold ${verdictPillStyle(sub.status)}`}
                          >
                            {sub.status === "PENDING"
                              ? "QUEUED"
                              : sub.status === "RUNNING"
                                ? "JUDGING"
                                : sub.status}
                          </span>
                          {sub.isCounted && (
                            <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)]">
                              Bài được tính
                            </span>
                          )}
                        </div>
                        <span className="font-mono-code text-[11px] text-[var(--text-muted)] tabular-nums">
                          {(sub.codeByteLength / 1024).toFixed(2)} KB
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                        <span className="font-mono-code tabular-nums">
                          {new Date(sub.receivedAt).toLocaleString("vi-VN")}
                        </span>
                        <span className="font-mono-code tabular-nums">
                          {sub.judgedAt
                            ? `Qua ${sub.passedTests}/${sub.totalTests} tests`
                            : "Đang chạy trong sandbox..."}
                        </span>
                      </div>

                      {sub.status === "AC" && (
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Đã đạt Accepted — chờ TA duyệt ràng buộc trước khi Publish (FAQ-08,
                          FAQ-12).
                        </p>
                      )}

                      {sub.compileMessage && (
                        <pre className="font-mono-code max-h-32 overflow-auto rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-2.5 text-[11px] text-[var(--verdict-wa)]">
                          {sub.compileMessage}
                        </pre>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* RIGHT PANE: Line-Numbered C++17 Code Editor */}
      <section className="flex flex-col lg:col-span-7">
        {/* Editor Header Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-inset)] px-4 py-2">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <FileCode2 className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span className="font-mono-code">main.cpp</span>
            </span>
            <span className="font-mono-code rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
              g++ -std=c++17 -O2
            </span>
          </div>

          <div className="flex items-center gap-2">
            <label className="oj-btn-secondary inline-flex cursor-pointer items-center gap-1.5 px-2.5 py-1 text-xs">
              <Upload className="h-3 w-3" />
              <span>Tải .cpp</span>
              <input
                type="file"
                accept=".cpp,.cc,.cxx,.h,.hpp,.txt"
                onChange={handleFileUpload}
                className="hidden"
              />
            </label>
            <button
              type="button"
              onClick={() => setSourceCode(DEFAULT_CPP)}
              className="oj-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs"
              title="Khôi phục khung C++17 mặc định"
            >
              <RotateCcw className="h-3 w-3" />
              <span className="hidden sm:inline">Mẫu</span>
            </button>
          </div>
        </div>

        {/* Line-numbered Code Surface */}
        <div className="relative flex flex-1 bg-[var(--bg-inset)]">
          <div
            ref={gutterRef}
            aria-hidden="true"
            className="font-mono-code w-12 shrink-0 select-none overflow-hidden border-r border-[var(--border-subtle)] py-4 pr-2.5 text-right text-xs leading-6 text-[var(--text-muted)] tabular-nums"
          >
            {Array.from({ length: lineCount }, (_, idx) => (
              <div key={idx}>{idx + 1}</div>
            ))}
          </div>
          <textarea
            id="cpp-editor"
            aria-label="Trình soạn thảo mã nguồn C++17"
            spellCheck={false}
            value={sourceCode}
            onChange={(e) => setSourceCode(e.target.value)}
            onKeyDown={handleEditorKeyDown}
            onScroll={(e) => {
              if (gutterRef.current) {
                gutterRef.current.scrollTop = e.currentTarget.scrollTop;
              }
            }}
            rows={20}
            className="font-mono-code w-full flex-1 resize-none bg-transparent p-4 text-xs leading-6 text-[var(--text-primary)] focus:outline-none"
          />
        </div>

        {/* Status Feedback + Submit Footer */}
        <div className="space-y-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
          {error && (
            <div
              role="alert"
              className="rounded-[var(--radius-sm)] border border-[var(--verdict-wa)] bg-[var(--verdict-wa-bg)] px-3 py-2 text-xs text-[var(--verdict-wa)]"
            >
              {error}
            </div>
          )}
          {successMsg && (
            <div className="rounded-[var(--radius-sm)] border border-[var(--verdict-ac)] bg-[var(--verdict-ac-bg)] px-3 py-2 text-xs text-[var(--verdict-ac)]">
              {successMsg}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 text-xs">
              <div className="flex items-center gap-2">
                <span
                  className={`font-mono-code tabular-nums ${
                    exceedsSize
                      ? "font-semibold text-[var(--verdict-wa)]"
                      : "text-[var(--text-secondary)]"
                  }`}
                >
                  {(codeBytes / 1024).toFixed(2)} / 64.00 KB
                </span>
                <div className="h-1.5 w-16 overflow-hidden rounded-sm bg-[var(--bg-hover)]">
                  <div
                    className="h-full"
                    style={{
                      width: `${sizePercent}%`,
                      backgroundColor: exceedsSize ? "var(--verdict-wa)" : "var(--accent)",
                    }}
                  />
                </div>
              </div>

              {latestSubmission && (
                <span className="hidden items-center gap-1.5 border-l border-[var(--border-subtle)] pl-3 text-[11px] text-[var(--text-muted)] sm:inline-flex">
                  <span>Gần nhất:</span>
                  <span
                    className={`font-mono-code rounded px-1.5 py-0.5 font-semibold ${verdictPillStyle(latestSubmission.status)}`}
                  >
                    {latestSubmission.status}
                  </span>
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={submitting || exceedsSize || codeBytes === 0}
              onClick={() => void handleSubmit()}
              className="oj-btn-primary inline-flex items-center gap-2 px-5 py-2 text-xs"
            >
              <Send className="h-3.5 w-3.5" />
              <span>{submitting ? "Đang gửi bài..." : "Nộp bài chấm ngay"}</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
