import { useEffect, useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { startLiveRefresh } from "../lib/live-refresh.js";
import { SANDBOX_DEFAULTS } from "@leetkob/contracts";
import {
  Check,
  Clock,
  Copy,
  FileCode2,
  Lock,
  MessageSquareWarning,
  RefreshCw,
  RotateCcw,
  Send,
  Upload,
} from "lucide-react";
import {
  ApiError,
  createAppealApi,
  listLabSubmissionsApi,
  submitSolutionApi,
  subscribeSubmissionVerdictStream,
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
  const [isPublished, setIsPublished] = useState(lab.publishedAt !== null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [appealDrafts, setAppealDrafts] = useState<Record<string, string>>({});
  const [appealBusyKey, setAppealBusyKey] = useState<string | null>(null);
  const [appealFeedback, setAppealFeedback] = useState<
    Record<string, { kind: "error" | "success"; text: string }>
  >({});
  const gutterRef = useRef<HTMLDivElement>(null);

  const codeBytes = new TextEncoder().encode(sourceCode).length;
  const exceedsSize = codeBytes > SANDBOX_DEFAULTS.MAX_SOURCE_BYTES;
  const sizePercent = Math.min(100, (codeBytes / SANDBOX_DEFAULTS.MAX_SOURCE_BYTES) * 100);
  const lineCount = Math.max(1, sourceCode.split("\n").length);

  async function refreshSubmissions(): Promise<void> {
    try {
      const res = await listLabSubmissionsApi(lab.id);
      setSubmissions(res.submissions);
      setIsPublished(res.published);
    } catch {
      // Ignore transient polling errors
    }
  }

  useEffect(() => {
    setIsPublished(lab.publishedAt !== null);
    void refreshSubmissions();
  }, [lab.id, lab.publishedAt]);

  // Slow always-on refresh: publish / appeal resolution by staff shows without a reload, even when
  // no submission is in flight (the SSE + 1.5s poll below only run while one is).
  useEffect(() => startLiveRefresh(refreshSubmissions), [lab.id]);

  // Real-time SSE stream for in-flight submissions (PA5-T05), plus 1.5s fallback poll
  const inFlightIds = submissions
    .filter((s) => s.status === "PENDING" || s.status === "RUNNING")
    .map((s) => s.submissionId);
  const inFlightKey = inFlightIds.join(",");

  useEffect(() => {
    if (!inFlightKey) return;
    const controller = new AbortController();

    for (const subId of inFlightKey.split(",")) {
      void subscribeSubmissionVerdictStream(
        subId,
        (ev) => {
          setSubmissions((prev) =>
            prev.map((item) =>
              item.submissionId === ev.submissionId
                ? {
                    ...item,
                    status: ev.overallVerdict,
                    compileMessage: ev.compileMessage,
                    passedTests: ev.passedTests,
                    totalTests: ev.totalTests,
                    judgedAt: ev.judgedAt,
                    testResults: ev.testResults,
                  }
                : item,
            ),
          );
        },
        controller.signal,
      ).catch(() => {
        // Fallback polling below keeps UI synced if stream aborts or drops
      });
    }

    const fallbackTimer = window.setInterval(() => {
      void refreshSubmissions();
    }, 1500);

    return () => {
      controller.abort();
      window.clearInterval(fallbackTimer);
    };
  }, [inFlightKey, lab.id]);

  async function handleSubmitAppeal(
    submissionId: string,
    constraintCode: string,
    draftKey: string,
    fallbackReason?: string,
  ): Promise<void> {
    const reason = (appealDrafts[draftKey] ?? fallbackReason ?? "").trim();
    if (reason.length < 5) {
      setAppealFeedback((prev) => ({
        ...prev,
        [draftKey]: {
          kind: "error",
          text: "Vui lòng nhập giải thích tối thiểu 5 ký tự (FAQ-13).",
        },
      }));
      return;
    }

    setAppealBusyKey(draftKey);
    setAppealFeedback((prev) => {
      const next = { ...prev };
      delete next[draftKey];
      return next;
    });

    try {
      await createAppealApi(submissionId, { constraintCode, reason });
      setAppealDrafts((prev) => ({ ...prev, [draftKey]: "" }));
      setAppealFeedback((prev) => ({
        ...prev,
        [draftKey]: {
          kind: "success",
          text: `Đã gửi khiếu nại cho ${constraintCode}. Chờ TA xem xét (FAQ-13).`,
        },
      }));
      await refreshSubmissions();
    } catch (err) {
      const message =
        err instanceof ApiError
          ? `${err.code ? `[${err.code}] ` : ""}${err.message}`
          : "Không thể gửi khiếu nại.";
      setAppealFeedback((prev) => ({
        ...prev,
        [draftKey]: { kind: "error", text: message },
      }));
    } finally {
      setAppealBusyKey(null);
    }
  }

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
                            : "Đang chạy trong sandbox (SSE live)..."}
                        </span>
                      </div>

                      {/* Per-test-case verdicts (FAQ-02: hides hidden test I/O) */}
                      {sub.testResults && sub.testResults.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {sub.testResults.map((tr) => (
                            <span
                              key={tr.orderIndex}
                              className={`font-mono-code rounded px-1.5 py-0.5 text-[10px] font-medium tabular-nums ${verdictPillStyle(tr.verdict)}`}
                            >
                              T{tr.orderIndex + 1}: {tr.verdict} ({Math.round(tr.cpuTimeMs)}ms)
                            </span>
                          ))}
                        </div>
                      )}

                      {/* BEFORE PUBLISH: hide findings & allow testing early-appeal guard (FAQ-08, FAQ-13) */}
                      {!isPublished && sub.status === "AC" && (
                        <div className="space-y-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-2.5">
                          <p className="text-[11px] text-[var(--text-muted)]">
                            Đã đạt Accepted. Kết quả soát ràng buộc và điểm chính thức chỉ hiện sau
                            khi TA duyệt và Publish (FAQ-08, FAQ-12).
                          </p>
                          {sub.isCounted && lab.constraints.length > 0 && (
                            <div className="space-y-1.5">
                              <button
                                type="button"
                                disabled={appealBusyKey === `early:${sub.submissionId}`}
                                onClick={() =>
                                  void handleSubmitAppeal(
                                    sub.submissionId,
                                    lab.constraints[0]!.code,
                                    `early:${sub.submissionId}`,
                                    "Kiểm tra quy tắc chặn khiếu nại trước Publish (FAQ-13).",
                                  )
                                }
                                className="oj-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px]"
                              >
                                <Lock className="h-3 w-3" />
                                <span>Khiếu nại (đang khóa trước Publish)</span>
                              </button>
                              {appealFeedback[`early:${sub.submissionId}`] && (
                                <p
                                  role="alert"
                                  className="text-[11px] font-medium text-[var(--verdict-wa)]"
                                >
                                  {appealFeedback[`early:${sub.submissionId}`]!.text}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* AFTER PUBLISH: Published Grade, Confirmed Deductions & Appeals (PA5-T06) */}
                      {isPublished && sub.isCounted && typeof sub.finalScore === "number" && (
                        <div className="space-y-3 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-[11px] font-semibold text-[var(--text-secondary)]">
                                Điểm công bố:
                              </span>
                              <span className="font-mono-code rounded bg-[var(--accent-soft)] px-2 py-0.5 text-sm font-bold text-[var(--accent)] tabular-nums">
                                {sub.finalScore.toFixed(2).replace(/\.00$/, "")} / 10
                              </span>
                            </div>
                            {sub.isManualOverride && (
                              <span className="rounded bg-[var(--verdict-info-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--verdict-info)]">
                                TA đã đính chính (FAQ-12)
                              </span>
                            )}
                          </div>

                          {sub.isManualOverride && sub.overrideReason && (
                            <p className="text-[11px] text-[var(--text-secondary)]">
                              Lý do chỉnh điểm của TA: {sub.overrideReason}
                            </p>
                          )}

                          {/* Confirmed Deductions List + Appeal Controls */}
                          {sub.publishedDeductions && sub.publishedDeductions.length > 0 ? (
                            <div className="space-y-2.5">
                              <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                                Khoản trừ đã xác nhận ({sub.publishedDeductions.length}):
                              </div>
                              {sub.publishedDeductions.map((ded) => {
                                const draftKey = `${sub.submissionId}:${ded.constraintCode}`;
                                const feedback = appealFeedback[draftKey];
                                return (
                                  <div
                                    key={ded.findingId}
                                    className="space-y-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5"
                                  >
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="font-mono-code font-semibold text-[var(--text-primary)]">
                                        {ded.constraintCode}: {ded.constraintText}
                                      </span>
                                      <span className="font-mono-code rounded bg-[var(--verdict-wa-bg)] px-1.5 py-0.5 font-semibold text-[var(--verdict-wa)] tabular-nums">
                                        -{ded.deduction}đ
                                      </span>
                                    </div>

                                    {ded.evidence.map((ev) => (
                                      <div
                                        key={ev.line}
                                        className="font-mono-code border-l-2 border-[var(--verdict-wa)] bg-[var(--bg-inset)] px-2.5 py-1 text-[11px] text-[var(--text-primary)]"
                                      >
                                        <span className="mr-1.5 text-[var(--verdict-wa)]">
                                          Dòng {ev.line}:
                                        </span>
                                        {ev.text}
                                      </div>
                                    ))}

                                    {ded.appeal ? (
                                      <div className="space-y-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-2 text-[11px]">
                                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                                          <span className="font-semibold text-[var(--text-primary)]">
                                            Khiếu nại của bạn:
                                          </span>
                                          <span
                                            className={`rounded px-1.5 py-0.5 font-medium ${
                                              ded.appeal.status === "REJECTED"
                                                ? "bg-[var(--verdict-wa-bg)] text-[var(--verdict-wa)]"
                                                : ded.appeal.status === "ACCEPTED"
                                                  ? "bg-[var(--verdict-ac-bg)] text-[var(--verdict-ac)]"
                                                  : "bg-[var(--verdict-tle-bg)] text-[var(--verdict-tle)]"
                                            }`}
                                          >
                                            {ded.appeal.status === "PENDING"
                                              ? "Chờ TA duyệt"
                                              : ded.appeal.status === "REJECTED"
                                                ? "TA đã bác"
                                                : "Đã chấp nhận"}
                                          </span>
                                        </div>
                                        <p className="text-[var(--text-secondary)]">
                                          Giải thích: {ded.appeal.studentReason}
                                        </p>
                                        {ded.appeal.taResponse && (
                                          <div className="space-y-0.5 border-t border-[var(--border-subtle)] pt-1.5">
                                            <p className="font-medium text-[var(--text-primary)]">
                                              Phản hồi TA: {ded.appeal.taResponse}
                                            </p>
                                            <p className="text-[10px] text-[var(--text-muted)]">
                                              Người duyệt: {ded.appeal.resolvedByName ?? "TA"}
                                              {ded.appeal.resolvedAt
                                                ? ` (${new Date(ded.appeal.resolvedAt).toLocaleString("vi-VN")})`
                                                : ""}
                                            </p>
                                          </div>
                                        )}
                                        {ded.appeal.status === "REJECTED" && (
                                          <p className="inline-flex items-center gap-1 pt-0.5 text-[10px] text-[var(--text-muted)]">
                                            <Lock className="h-3 w-3" />
                                            <span>
                                              Đã khóa mở lại từ phía sinh viên theo FAQ-14.
                                            </span>
                                          </p>
                                        )}
                                      </div>
                                    ) : (
                                      <div className="space-y-1.5 pt-1">
                                        <label
                                          htmlFor={`appeal-${draftKey}`}
                                          className="block text-[11px] font-medium text-[var(--text-secondary)]"
                                        >
                                          Giải thích khiếu nại cho {ded.constraintCode} (trong 7
                                          ngày, FAQ-13):
                                        </label>
                                        <textarea
                                          id={`appeal-${draftKey}`}
                                          rows={2}
                                          value={appealDrafts[draftKey] ?? ""}
                                          onChange={(e) =>
                                            setAppealDrafts((prev) => ({
                                              ...prev,
                                              [draftKey]: e.target.value,
                                            }))
                                          }
                                          placeholder="Giải thích vì sao bài làm tuân thủ ràng buộc..."
                                          className="oj-input w-full px-2.5 py-1.5 text-xs"
                                        />
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <button
                                            type="button"
                                            disabled={appealBusyKey === draftKey}
                                            onClick={() =>
                                              void handleSubmitAppeal(
                                                sub.submissionId,
                                                ded.constraintCode,
                                                draftKey,
                                              )
                                            }
                                            className="oj-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px]"
                                          >
                                            <MessageSquareWarning className="h-3 w-3" />
                                            <span>
                                              {appealBusyKey === draftKey
                                                ? "Đang gửi..."
                                                : `Gửi khiếu nại ${ded.constraintCode}`}
                                            </span>
                                          </button>
                                        </div>
                                        {feedback && (
                                          <p
                                            role="alert"
                                            className={`text-[11px] ${
                                              feedback.kind === "error"
                                                ? "text-[var(--verdict-wa)]"
                                                : "text-[var(--verdict-ac)]"
                                            }`}
                                          >
                                            {feedback.text}
                                          </p>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          ) : (
                            <p className="text-[11px] text-[var(--verdict-ac)]">
                              Không còn khoản trừ ràng buộc nào áp dụng trên bài nộp này.
                            </p>
                          )}

                          {/* Accepted Appeals & Post-Publish Grade Audit History (who/when/why) */}
                          {sub.appeals && sub.appeals.some((a) => a.status === "ACCEPTED") && (
                            <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2">
                              <div className="text-[11px] font-semibold text-[var(--verdict-ac)]">
                                Khiếu nại đã được chấp nhận:
                              </div>
                              {sub.appeals
                                .filter((a) => a.status === "ACCEPTED")
                                .map((a) => (
                                  <div
                                    key={a.id}
                                    className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-[11px]"
                                  >
                                    <div className="font-mono-code font-semibold text-[var(--verdict-ac)]">
                                      {a.constraintCode}: Đã gỡ khoản trừ
                                    </div>
                                    {a.taResponse && (
                                      <p className="mt-0.5 text-[var(--text-primary)]">
                                        Lý do TA: {a.taResponse}
                                      </p>
                                    )}
                                    <p className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                                      Người duyệt: {a.resolvedByName ?? "TA"}
                                      {a.resolvedAt
                                        ? ` (${new Date(a.resolvedAt).toLocaleString("vi-VN")})`
                                        : ""}
                                    </p>
                                  </div>
                                ))}
                            </div>
                          )}

                          {sub.gradeAuditHistory && sub.gradeAuditHistory.length > 0 && (
                            <div className="space-y-1 border-t border-[var(--border-subtle)] pt-2 text-[10px] text-[var(--text-muted)]">
                              <div className="font-semibold text-[var(--text-secondary)]">
                                Nhật ký thay đổi điểm (who / when / why):
                              </div>
                              {sub.gradeAuditHistory.map((log) => (
                                <div key={log.id} className="leading-relaxed">
                                  <span className="font-mono-code font-medium text-[var(--text-primary)]">
                                    {log.action}
                                  </span>{" "}
                                  bởi {log.actorName ?? log.actorId} lúc{" "}
                                  {new Date(log.createdAt).toLocaleString("vi-VN")}
                                  {log.before &&
                                  log.after &&
                                  typeof log.before.finalScore === "number" &&
                                  typeof log.after.finalScore === "number"
                                    ? ` (${log.before.finalScore} -> ${log.after.finalScore})`
                                    : ""}
                                  {log.reason ? `: ${log.reason}` : ""}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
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
