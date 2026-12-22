import { useEffect, useState } from "react";
import { startLiveRefresh } from "../lib/live-refresh.js";
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Code2,
  Lock,
  MessageSquareWarning,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import {
  ApiError,
  closeLabApi,
  decideFindingApi,
  getReviewQueueApi,
  listLabAppealsApi,
  listLabSubmissionsApi,
  overrideSubmissionGradeApi,
  publishLabApi,
  resolveAppealApi,
  type AppealDto,
  type LabDto,
  type ReviewQueueFindingDto,
  type StudentSubmissionDto,
} from "../lib/api.js";
import {
  canPublishLab,
  computeLlmRejectionRate,
  groupReviewQueue,
  type ReviewQueueItem,
  unsureReasonLabel,
} from "../queue-logic.js";

interface TaReviewQueuePanelProps {
  lab: LabDto;
  onLabPublished: () => void;
}

function toQueueItem(dto: ReviewQueueFindingDto, lab: LabDto): ReviewQueueItem {
  const matchedConstraint = lab.constraints.find(
    (c) => c.code === (dto.constraintCode ?? dto.constraintId) || c.id === dto.constraintId,
  );
  return {
    id: dto.id,
    studentAnonLabel: `Bài nộp #${dto.submissionId.slice(0, 8)}`,
    constraintCode: dto.constraintCode ?? matchedConstraint?.code ?? dto.constraintId,
    constraintText: dto.constraintText ?? matchedConstraint?.description ?? "",
    deduction: dto.deduction ?? matchedConstraint?.deduction ?? 0,
    source: dto.source,
    verdict: dto.verdict,
    unsureReason: dto.unsureReason,
    evidence: dto.evidence,
    reason: dto.reason,
    isSampledPass: dto.isSampledPass,
    taDecision: dto.taDecision,
  };
}

function decisionBadge(decision: ReviewQueueItem["taDecision"]): { label: string; cls: string } {
  switch (decision) {
    case "APPROVED_VIOLATION":
      return {
        label: "Đã xác nhận trừ",
        cls: "bg-[var(--verdict-wa-bg)] text-[var(--verdict-wa)]",
      };
    case "APPROVED_PASS":
      return {
        label: "Đã duyệt Pass",
        cls: "bg-[var(--verdict-ac-bg)] text-[var(--verdict-ac)]",
      };
    case "REJECTED":
      return {
        label: "Đã bác (Pass)",
        cls: "bg-[var(--verdict-info-bg)] text-[var(--verdict-info)]",
      };
    default:
      return {
        label: "Chờ TA duyệt",
        cls: "bg-[var(--verdict-tle-bg)] text-[var(--verdict-tle)]",
      };
  }
}

function SourceCodeDiffViewer({
  sourceCode,
  highlightLines,
}: {
  sourceCode: string;
  highlightLines: number[];
}) {
  const highlighted = new Set(highlightLines);
  const lines = sourceCode.split(/\r?\n/);
  return (
    <div className="mt-3 overflow-hidden rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-inset)]">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-1.5 text-[11px] text-[var(--text-muted)]">
        <span className="font-mono-code">submission.cpp</span>
        <span className="font-mono-code tabular-nums">{lines.length} dòng</span>
      </div>
      <div className="font-mono-code max-h-64 overflow-auto py-1.5 text-[11px] leading-5">
        {lines.map((lineText, idx) => {
          const lineNum = idx + 1;
          const isHit = highlighted.has(lineNum);
          return (
            <div
              key={lineNum}
              className={`flex px-3 ${
                isHit
                  ? "border-l-2 border-[var(--verdict-wa)] bg-[var(--verdict-wa-bg)] font-medium text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)]"
              }`}
            >
              <span
                className={`w-8 shrink-0 select-none pr-3 text-right tabular-nums ${
                  isHit ? "font-semibold text-[var(--verdict-wa)]" : "text-[var(--text-muted)]"
                }`}
              >
                {lineNum}
              </span>
              <span className="whitespace-pre">{lineText}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function TaReviewQueuePanel({ lab, onLabPublished }: TaReviewQueuePanelProps) {
  const [rawItems, setRawItems] = useState<ReviewQueueFindingDto[]>([]);
  const [appeals, setAppeals] = useState<AppealDto[]>([]);
  const [labSubmissions, setLabSubmissions] = useState<StudentSubmissionDto[]>([]);
  const [viewMode, setViewMode] = useState<"grouped" | "all" | "appeals">("grouped");
  const [expandedCodeId, setExpandedCodeId] = useState<string | null>(null);
  const [unsureLineInput, setUnsureLineInput] = useState<Record<string, string>>({});
  const [resolveReasons, setResolveReasons] = useState<Record<string, string>>({});
  const [overrideScoreInput, setOverrideScoreInput] = useState<Record<string, string>>({});
  const [overrideReasonInput, setOverrideReasonInput] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [closingDeadline, setClosingDeadline] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [publishNotice, setPublishNotice] = useState<string | null>(null);

  async function refreshQueue(silent = false): Promise<void> {
    if (!silent) {
      setLoading(true);
      setError(null);
    }
    try {
      const [queueRes, appealsRes, subsRes] = await Promise.all([
        getReviewQueueApi(lab.id),
        listLabAppealsApi(lab.id),
        listLabSubmissionsApi(lab.id),
      ]);
      setRawItems(queueRes.items);
      setAppeals(appealsRes.appeals);
      setLabSubmissions(subsRes.submissions);
    } catch (err) {
      if (!silent) {
        setError(err instanceof ApiError ? err.message : "Không thể tải hàng chờ duyệt TA.");
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }

  useEffect(() => {
    void refreshQueue();
  }, [lab.id, lab.publishedAt]);

  // New appeals / findings from students appear without a reload.
  useEffect(() => startLiveRefresh(() => refreshQueue(true)), [lab.id]);

  const queueItems = rawItems.map((dto) => toQueueItem(dto, lab));
  const rawById = new Map(rawItems.map((r) => [r.id, r]));
  const grouped = groupReviewQueue(queueItems);
  const publishState = canPublishLab({
    now: new Date(),
    dueAt: new Date(lab.dueAt),
    queueItems,
  });
  const rejectionRate = computeLlmRejectionRate(queueItems);
  const pendingAppealsCount = appeals.filter((a) => a.status === "PENDING").length;
  const countedSubmissions = labSubmissions.filter((s) => s.isCounted);

  async function submitDecision(
    findingId: string,
    decision: "APPROVED_VIOLATION" | "APPROVED_PASS" | "REJECTED",
    evidenceLine?: number,
  ): Promise<void> {
    setBusyId(findingId);
    setError(null);
    try {
      await decideFindingApi(findingId, {
        decision,
        ...(evidenceLine !== undefined ? { evidenceLine } : {}),
      });
      await refreshQueue();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể lưu quyết định TA.");
    } finally {
      setBusyId(null);
    }
  }

  async function batchApproveHardRules(): Promise<void> {
    const pendingHardRules = grouped.hardRuleViolations.filter((i) => i.taDecision === "PENDING");
    for (const item of pendingHardRules) {
      await submitDecision(item.id, "APPROVED_VIOLATION");
    }
  }

  async function handleCloseLabEarly(): Promise<void> {
    setClosingDeadline(true);
    setError(null);
    setPublishNotice(null);
    try {
      await closeLabApi(lab.id);
      setPublishNotice("Đã chốt hạn nộp bài sớm. Bạn có thể bấm Publish khi hàng chờ trống.");
      onLabPublished();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể chốt hạn nộp sớm.");
    } finally {
      setClosingDeadline(false);
    }
  }

  async function handlePublish(): Promise<void> {
    setError(null);
    setPublishNotice(null);
    try {
      const res = await publishLabApi(lab.id);
      setPublishNotice(
        `Đã công bố điểm lab lúc ${new Date(res.publishedAt).toLocaleString("vi-VN")}${
          typeof res.gradedCount === "number" ? ` (${res.gradedCount} bài được chốt điểm)` : ""
        }.`,
      );
      onLabPublished();
      await refreshQueue();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể Publish điểm.");
    }
  }

  async function handleResolveAppeal(
    appealId: string,
    decision: "ACCEPTED" | "REJECTED",
  ): Promise<void> {
    const reason = (resolveReasons[appealId] ?? "").trim();
    if (reason.length < 5) {
      setError("Vui lòng nhập lý do xử lý khiếu nại tối thiểu 5 ký tự (FAQ-13).");
      return;
    }
    setBusyId(appealId);
    setError(null);
    setPublishNotice(null);
    try {
      const res = await resolveAppealApi(appealId, { decision, reason });
      setResolveReasons((prev) => ({ ...prev, [appealId]: "" }));
      setPublishNotice(
        decision === "ACCEPTED"
          ? `Đã chấp nhận khiếu nại (${res.oldScore ?? "?"} -> ${res.newScore ?? "?"} điểm).`
          : "Đã bác khiếu nại kèm lý do cho sinh viên (FAQ-13, FAQ-14).",
      );
      await refreshQueue();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể xử lý khiếu nại.");
    } finally {
      setBusyId(null);
    }
  }

  async function handleGradeOverride(submissionId: string): Promise<void> {
    const rawScore = overrideScoreInput[submissionId] ?? "";
    const parsedScore = Number(rawScore);
    const reason = (overrideReasonInput[submissionId] ?? "").trim();
    if (
      rawScore.trim() === "" ||
      Number.isNaN(parsedScore) ||
      parsedScore < 0 ||
      parsedScore > 10
    ) {
      setError("Điểm chỉnh tay phải nằm trong khoảng 0 đến 10 (FAQ-04, FAQ-12).");
      return;
    }
    if (reason.length < 5) {
      setError("Vui lòng nhập lý do chỉnh điểm tối thiểu 5 ký tự (FAQ-12).");
      return;
    }
    setBusyId(submissionId);
    setError(null);
    setPublishNotice(null);
    try {
      const res = await overrideSubmissionGradeApi(lab.id, submissionId, {
        finalScore: parsedScore,
        reason,
      });
      setOverrideReasonInput((prev) => ({ ...prev, [submissionId]: "" }));
      setPublishNotice(
        `Đã đính chính điểm bài #${submissionId.slice(0, 8)} (${res.oldScore ?? "?"} -> ${res.grade.finalScore}).`,
      );
      await refreshQueue();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể đính chính điểm.");
    } finally {
      setBusyId(null);
    }
  }

  const publishDisabledReason = lab.publishedAt
    ? "Lab đã được công bố điểm"
    : publishState.pendingCount > 0
      ? `Đang khóa: còn ${publishState.pendingCount} mục chưa duyệt (FAQ-12)`
      : !publishState.deadlinePassed
        ? "Đang khóa: chỉ được Publish sau hạn nộp (FAQ-12)"
        : "Sẵn sàng Publish điểm cả lab";

  return (
    <div className="space-y-5">
      {/* Top Workbench Control Bar + Tabular Metrics Strip */}
      <div className="oj-panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="space-y-0.5">
            <h2 className="text-lg font-bold tracking-tight">Hàng chờ duyệt TA — {lab.title}</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Mọi verdict từ luật AST và LLM chỉ dừng ở hàng chờ này và tuyệt đối không tự đẩy ra
              điểm sinh viên trước khi Publish (FAQ-09, FAQ-12).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setViewMode("grouped")}
                className={`oj-interactive rounded px-3 py-1 font-medium ${
                  viewMode === "grouped"
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                4 Nhóm duyệt
              </button>
              <button
                type="button"
                onClick={() => setViewMode("all")}
                className={`oj-interactive rounded px-3 py-1 font-medium ${
                  viewMode === "all"
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                Bảng ma trận ({rawItems.length})
              </button>
              <button
                type="button"
                onClick={() => setViewMode("appeals")}
                className={`oj-interactive inline-flex items-center gap-1.5 rounded px-3 py-1 font-medium ${
                  viewMode === "appeals"
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                <MessageSquareWarning className="h-3.5 w-3.5" />
                <span>Khiếu nại ({appeals.length})</span>
                {pendingAppealsCount > 0 && (
                  <span className="font-mono-code rounded bg-[var(--verdict-tle-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--verdict-tle)] tabular-nums">
                    {pendingAppealsCount}
                  </span>
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={() => void refreshQueue()}
              disabled={loading}
              className="oj-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Làm mới</span>
            </button>

            {!lab.publishedAt && !publishState.deadlinePassed && (
              <button
                type="button"
                disabled={closingDeadline}
                onClick={() => void handleCloseLabEarly()}
                className="oj-btn-secondary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs"
                title="Đóng hạn nộp ngay lập tức để mở khóa Publish (FAQ-12)"
              >
                <Clock className="h-3.5 w-3.5" />
                <span>{closingDeadline ? "Đang chốt hạn..." : "Chốt hạn nộp ngay"}</span>
              </button>
            )}

            <button
              type="button"
              disabled={!publishState.allowed || lab.publishedAt !== null}
              title={publishDisabledReason}
              onClick={() => void handlePublish()}
              className="oj-btn-primary inline-flex items-center gap-1.5 px-4 py-1.5 text-xs"
            >
              {publishState.allowed || lab.publishedAt ? (
                <CheckCircle2 className="h-3.5 w-3.5" />
              ) : (
                <Lock className="h-3.5 w-3.5" />
              )}
              <span>{lab.publishedAt ? "Đã Publish" : "Publish điểm (FAQ-12)"}</span>
            </button>
          </div>
        </div>

        {/* Clean 4-cell Tabular Stats Row */}
        <div className="grid grid-cols-2 divide-y divide-[var(--border-subtle)] bg-[var(--bg-inset)] text-xs sm:grid-cols-4 sm:divide-x sm:divide-y-0">
          <div className="px-5 py-3">
            <div className="text-[11px] text-[var(--text-muted)]">Tổng cặp kiểm tra</div>
            <div className="font-mono-code mt-0.5 text-base font-semibold tabular-nums">
              {rawItems.length}
            </div>
          </div>
          <div className="px-5 py-3">
            <div className="text-[11px] text-[var(--text-muted)]">Đang chờ TA quyết</div>
            <div
              className={`font-mono-code mt-0.5 text-base font-semibold tabular-nums ${
                publishState.pendingCount > 0
                  ? "text-[var(--verdict-tle)]"
                  : "text-[var(--verdict-ac)]"
              }`}
            >
              {publishState.pendingCount}
            </div>
          </div>
          <div className="px-5 py-3">
            <div className="text-[11px] text-[var(--text-muted)]">Tỉ lệ TA bác đề xuất LLM</div>
            <div className="font-mono-code mt-0.5 text-base font-semibold tabular-nums">
              {rejectionRate === null ? "Chưa có mẫu" : `${(rejectionRate * 100).toFixed(0)}%`}
            </div>
          </div>
          <div className="px-5 py-3">
            <div className="text-[11px] text-[var(--text-muted)]">Chi phí LLM của lab</div>
            <div className="font-mono-code mt-0.5 text-base font-semibold tabular-nums">
              ${lab.spentCostUsd.toFixed(4)} / ${lab.maxCostUsd.toFixed(2)}
            </div>
          </div>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-[var(--radius-sm)] border border-[var(--verdict-wa)] bg-[var(--verdict-wa-bg)] px-4 py-3 text-xs text-[var(--verdict-wa)]"
        >
          {error}
        </div>
      )}
      {publishNotice && (
        <div className="rounded-[var(--radius-sm)] border border-[var(--verdict-ac)] bg-[var(--verdict-ac-bg)] px-4 py-3 text-xs text-[var(--verdict-ac)]">
          {publishNotice}
        </div>
      )}

      {viewMode === "appeals" ? (
        /* Appeals & Post-Publish Manual Grade Override Tab (PA5-T07, FAQ-12..14) */
        <div className="space-y-5">
          <section className="oj-panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-inset)] px-5 py-3">
              <div className="flex items-center gap-2">
                <MessageSquareWarning className="h-4 w-4 text-[var(--accent)]" />
                <h3 className="text-sm font-semibold">
                  Hàng chờ xử lý khiếu nại ({appeals.length}) (FAQ-13, FAQ-14)
                </h3>
              </div>
              <span className="text-xs text-[var(--text-muted)]">
                Chấp nhận hay bác khiếu nại đều bắt buộc ghi lý do và lưu nhật ký who/when/why
              </span>
            </div>

            {appeals.length === 0 ? (
              <p className="px-5 py-8 text-center text-xs text-[var(--text-muted)]">
                Chưa có khiếu nại nào cho lab này.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {appeals.map((appeal) => (
                  <div key={appeal.id} className="space-y-3 px-5 py-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[var(--text-primary)]">
                          {appeal.studentName ?? "Sinh viên"}
                        </span>
                        {appeal.studentEmail && (
                          <span className="font-mono-code text-[11px] text-[var(--text-muted)]">
                            ({appeal.studentEmail})
                          </span>
                        )}
                        <span className="font-mono-code rounded bg-[var(--bg-inset)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                          #{appeal.submissionId?.slice(0, 8)}
                        </span>
                        <span className="font-mono-code rounded bg-[var(--verdict-wa-bg)] px-2 py-0.5 font-semibold text-[var(--verdict-wa)] tabular-nums">
                          {appeal.constraintCode} (-{appeal.deduction ?? 0}đ)
                        </span>
                        {typeof appeal.currentFinalScore === "number" && (
                          <span className="font-mono-code rounded bg-[var(--accent-soft)] px-2 py-0.5 font-semibold text-[var(--accent)] tabular-nums">
                            Điểm hiện tại: {appeal.currentFinalScore}/10
                          </span>
                        )}
                      </div>

                      <span
                        className={`rounded px-2 py-0.5 font-medium ${
                          appeal.status === "ACCEPTED"
                            ? "bg-[var(--verdict-ac-bg)] text-[var(--verdict-ac)]"
                            : appeal.status === "REJECTED"
                              ? "bg-[var(--verdict-wa-bg)] text-[var(--verdict-wa)]"
                              : "bg-[var(--verdict-tle-bg)] text-[var(--verdict-tle)]"
                        }`}
                      >
                        {appeal.status === "PENDING"
                          ? "Chờ TA duyệt"
                          : appeal.status === "ACCEPTED"
                            ? "Đã chấp nhận"
                            : "Đã bác"}
                      </span>
                    </div>

                    <div className="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3">
                      <div className="text-[11px] font-semibold text-[var(--text-secondary)]">
                        Giải thích của sinh viên (gửi lúc{" "}
                        {new Date(appeal.createdAt).toLocaleString("vi-VN")}):
                      </div>
                      <p className="mt-1 leading-relaxed text-[var(--text-primary)]">
                        {appeal.studentReason}
                      </p>
                    </div>

                    {appeal.evidence && appeal.evidence.length > 0 && (
                      <div className="space-y-1">
                        {appeal.evidence.map((ev) => (
                          <div
                            key={ev.line}
                            className="font-mono-code border-l-2 border-[var(--verdict-wa)] bg-[var(--bg-inset)] px-3 py-1 text-[11px]"
                          >
                            <span className="mr-2 text-[var(--verdict-wa)]">Dòng {ev.line}:</span>
                            {ev.text}
                          </div>
                        ))}
                      </div>
                    )}

                    {appeal.status === "PENDING" ? (
                      <div className="space-y-2 pt-1">
                        <label
                          htmlFor={`resolve-reason-${appeal.id}`}
                          className="block text-[11px] font-medium text-[var(--text-secondary)]"
                        >
                          Lý do quyết định của TA (bắt buộc hiển thị cho sinh viên, FAQ-13):
                        </label>
                        <textarea
                          id={`resolve-reason-${appeal.id}`}
                          rows={2}
                          value={resolveReasons[appeal.id] ?? ""}
                          onChange={(e) =>
                            setResolveReasons((prev) => ({
                              ...prev,
                              [appeal.id]: e.target.value,
                            }))
                          }
                          placeholder="Nhập lý do chấp nhận hoặc bác khiếu nại..."
                          className="oj-input w-full px-3 py-2 text-xs"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={busyId === appeal.id}
                            onClick={() => void handleResolveAppeal(appeal.id, "ACCEPTED")}
                            className="oj-interactive rounded-[var(--radius-sm)] border border-[var(--verdict-ac)] bg-[var(--verdict-ac-bg)] px-3 py-1.5 font-medium text-[var(--verdict-ac)] disabled:opacity-40"
                          >
                            Chấp nhận & cộng lại điểm
                          </button>
                          <button
                            type="button"
                            disabled={busyId === appeal.id}
                            onClick={() => void handleResolveAppeal(appeal.id, "REJECTED")}
                            className="oj-interactive rounded-[var(--radius-sm)] border border-[var(--verdict-wa)] bg-[var(--verdict-wa-bg)] px-3 py-1.5 font-medium text-[var(--verdict-wa)] disabled:opacity-40"
                          >
                            Bác khiếu nại
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3 text-[11px]">
                        <p className="font-medium text-[var(--text-primary)]">
                          Phản hồi TA: {appeal.taResponse}
                        </p>
                        <p className="mt-1 text-[10px] text-[var(--text-muted)]">
                          Người quyết: {appeal.resolvedByName ?? appeal.resolvedById ?? "TA"} · Lúc:{" "}
                          {appeal.resolvedAt
                            ? new Date(appeal.resolvedAt).toLocaleString("vi-VN")
                            : ""}
                        </p>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Post-Publish Manual Grade Override (FAQ-12 & FAQ-14 part 2) */}
          <section className="oj-panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-inset)] px-5 py-3">
              <h3 className="text-sm font-semibold">
                Đính chính điểm sau Publish (FAQ-12 & FAQ-14)
              </h3>
              <span className="text-xs text-[var(--text-muted)]">
                TA có thể chỉnh điểm bài đã Publish (kể cả sau khi bác khiếu nại) kèm lý do
              </span>
            </div>

            {!lab.publishedAt ? (
              <p className="px-5 py-6 text-xs text-[var(--text-muted)]">
                Chức năng đính chính điểm sau Publish sẽ mở sau khi lab được Publish.
              </p>
            ) : countedSubmissions.length === 0 ? (
              <p className="px-5 py-6 text-xs text-[var(--text-muted)]">
                Chưa có bài nộp được tính điểm trong lab này.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {countedSubmissions.map((sub) => (
                  <div key={sub.submissionId} className="space-y-2.5 px-5 py-4 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-code font-semibold text-[var(--text-primary)]">
                          Bài #{sub.submissionId.slice(0, 8)}
                        </span>
                        <span className="font-mono-code rounded bg-[var(--bg-inset)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]">
                          Verdict: {sub.status}
                        </span>
                        <span className="font-mono-code rounded bg-[var(--accent-soft)] px-2 py-0.5 font-semibold text-[var(--accent)] tabular-nums">
                          Điểm hiện tại:{" "}
                          {typeof sub.finalScore === "number" ? `${sub.finalScore}/10` : "—"}
                        </span>
                        {sub.isManualOverride && (
                          <span className="rounded bg-[var(--verdict-info-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--verdict-info)]">
                            Đã đính chính tay
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-end gap-2">
                      <div>
                        <label
                          htmlFor={`override-score-${sub.submissionId}`}
                          className="mb-1 block text-[11px] text-[var(--text-secondary)]"
                        >
                          Điểm mới (0..10)
                        </label>
                        <input
                          id={`override-score-${sub.submissionId}`}
                          type="number"
                          min={0}
                          max={10}
                          step={0.25}
                          placeholder={String(sub.finalScore ?? 0)}
                          value={overrideScoreInput[sub.submissionId] ?? ""}
                          onChange={(e) =>
                            setOverrideScoreInput((prev) => ({
                              ...prev,
                              [sub.submissionId]: e.target.value,
                            }))
                          }
                          className="oj-input font-mono-code w-28 px-2.5 py-1.5 text-xs tabular-nums"
                        />
                      </div>
                      <div className="min-w-56 flex-1">
                        <label
                          htmlFor={`override-reason-${sub.submissionId}`}
                          className="mb-1 block text-[11px] text-[var(--text-secondary)]"
                        >
                          Lý do đính chính (bắt buộc)
                        </label>
                        <input
                          id={`override-reason-${sub.submissionId}`}
                          type="text"
                          placeholder="Ghi rõ lý do sửa điểm theo FAQ-12..."
                          value={overrideReasonInput[sub.submissionId] ?? ""}
                          onChange={(e) =>
                            setOverrideReasonInput((prev) => ({
                              ...prev,
                              [sub.submissionId]: e.target.value,
                            }))
                          }
                          className="oj-input w-full px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={busyId === sub.submissionId}
                        onClick={() => void handleGradeOverride(sub.submissionId)}
                        className="oj-btn-secondary px-3 py-1.5 text-xs"
                      >
                        Lưu đính chính
                      </button>
                    </div>

                    {sub.gradeAuditHistory && sub.gradeAuditHistory.length > 0 && (
                      <div className="space-y-0.5 rounded bg-[var(--bg-inset)] px-3 py-2 text-[10px] text-[var(--text-muted)]">
                        {sub.gradeAuditHistory.map((log) => (
                          <div key={log.id}>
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
                ))}
              </div>
            )}
          </section>
        </div>
      ) : rawItems.length === 0 ? (
        <div className="oj-panel px-6 py-14 text-center text-sm text-[var(--text-secondary)]">
          Chưa có bài nộp Accepted nào được đưa vào hàng chờ duyệt cho lab này.
        </div>
      ) : viewMode === "all" ? (
        /* Matrix Table View (Submission x Constraint) */
        <section className="oj-panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-inset)] text-[var(--text-secondary)]">
                  <th className="px-4 py-3 font-medium">Bài nộp</th>
                  <th className="px-4 py-3 font-medium">Ràng buộc</th>
                  <th className="px-4 py-3 font-medium">Nguồn</th>
                  <th className="px-4 py-3 font-medium">Verdict</th>
                  <th className="px-4 py-3 font-medium">Bằng chứng</th>
                  <th className="px-4 py-3 text-right font-medium">Mức trừ</th>
                  <th className="px-4 py-3 font-medium">Quyết định TA</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {queueItems.map((item) => {
                  const raw = rawById.get(item.id);
                  const dec = decisionBadge(item.taDecision);
                  return (
                    <tr key={item.id} className="align-top">
                      <td className="font-mono-code px-4 py-3 font-medium text-[var(--text-primary)]">
                        {item.studentAnonLabel}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-mono-code font-semibold text-[var(--text-primary)]">
                          {item.constraintCode}
                        </div>
                        <div className="mt-0.5 max-w-xs text-[var(--text-secondary)]">
                          {item.constraintText}
                        </div>
                      </td>
                      <td className="font-mono-code px-4 py-3 text-[var(--text-secondary)]">
                        {item.source}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`font-mono-code rounded px-2 py-0.5 font-semibold ${
                            item.verdict === "violation"
                              ? "bg-[var(--verdict-wa-bg)] text-[var(--verdict-wa)]"
                              : item.verdict === "unsure"
                                ? "bg-[var(--verdict-tle-bg)] text-[var(--verdict-tle)]"
                                : "bg-[var(--verdict-ac-bg)] text-[var(--verdict-ac)]"
                          }`}
                        >
                          {item.verdict}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {item.evidence.length === 0 ? (
                          <span className="text-[var(--text-muted)]">—</span>
                        ) : (
                          <div className="font-mono-code space-y-1 text-[11px] text-[var(--text-primary)]">
                            {item.evidence.map((ev) => (
                              <div
                                key={ev.line}
                                className="rounded bg-[var(--bg-inset)] px-2 py-0.5"
                              >
                                <span className="text-[var(--verdict-wa)]">L{ev.line}:</span>{" "}
                                {ev.text}
                              </div>
                            ))}
                          </div>
                        )}
                        {raw?.sourceCode && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCodeId(expandedCodeId === item.id ? null : item.id)
                            }
                            className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--verdict-info)] hover:underline"
                          >
                            <Code2 className="h-3 w-3" />
                            <span>
                              {expandedCodeId === item.id ? "Ẩn mã nguồn" : "Xem mã nguồn"}
                            </span>
                          </button>
                        )}
                        {expandedCodeId === item.id && raw?.sourceCode && (
                          <SourceCodeDiffViewer
                            sourceCode={raw.sourceCode}
                            highlightLines={item.evidence.map((e) => e.line)}
                          />
                        )}
                      </td>
                      <td className="font-mono-code px-4 py-3 text-right font-semibold text-[var(--verdict-wa)] tabular-nums">
                        -{item.deduction}đ
                      </td>
                      <td className="px-4 py-3">
                        <span className={`rounded px-2 py-0.5 font-medium ${dec.cls}`}>
                          {dec.label}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : (
        /* 4 Anti-Rubber-Stamping Review Groups (Proposal Section 2.5) */
        <div className="space-y-5">
          {/* Group 1: Hard Rule AST Violations (Batch approve allowed) */}
          <section className="oj-panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-inset)] px-5 py-3">
              <div className="flex items-center gap-2">
                <span className="font-mono-code rounded bg-[var(--verdict-wa-bg)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--verdict-wa)]">
                  Nhóm 1
                </span>
                <h3 className="text-sm font-semibold">
                  Luật cứng AST: Vi phạm danh sách cấm ({grouped.hardRuleViolations.length})
                </h3>
              </div>
              {grouped.hardRuleViolations.some((i) => i.taDecision === "PENDING") && (
                <button
                  type="button"
                  onClick={() => void batchApproveHardRules()}
                  className="oj-btn-secondary px-3 py-1 text-xs"
                >
                  Duyệt cả nhóm luật cứng
                </button>
              )}
            </div>

            {grouped.hardRuleViolations.length === 0 ? (
              <p className="px-5 py-4 text-xs text-[var(--text-muted)]">
                Không có vi phạm luật cứng AST nào.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {grouped.hardRuleViolations.map((item) => {
                  const raw = rawById.get(item.id);
                  const dec = decisionBadge(item.taDecision);
                  return (
                    <div key={item.id} className="space-y-2.5 px-5 py-4 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="font-mono-code font-semibold text-[var(--text-primary)]">
                            {item.studentAnonLabel}
                          </span>
                          <span className="font-mono-code rounded bg-[var(--verdict-wa-bg)] px-2 py-0.5 font-semibold text-[var(--verdict-wa)] tabular-nums">
                            {item.constraintCode} (-{item.deduction}đ)
                          </span>
                          <span className={`rounded px-2 py-0.5 font-medium ${dec.cls}`}>
                            {dec.label}
                          </span>
                        </div>

                        {item.taDecision === "PENDING" && (
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => void submitDecision(item.id, "APPROVED_VIOLATION")}
                              className="oj-interactive rounded-[var(--radius-sm)] border border-[var(--verdict-wa)] bg-[var(--verdict-wa-bg)] px-3 py-1 font-medium text-[var(--verdict-wa)] hover:opacity-90 disabled:opacity-40"
                            >
                              Xác nhận trừ
                            </button>
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => void submitDecision(item.id, "REJECTED")}
                              className="oj-btn-secondary px-3 py-1 text-xs"
                            >
                              Bác (Pass)
                            </button>
                          </div>
                        )}
                      </div>

                      {item.evidence.map((ev) => (
                        <div
                          key={ev.line}
                          className="font-mono-code border-l-2 border-[var(--verdict-wa)] bg-[var(--bg-inset)] px-3 py-1.5 text-[11px] text-[var(--text-primary)]"
                        >
                          <span className="mr-2 text-[var(--verdict-wa)]">Dòng {ev.line}:</span>
                          {ev.text}
                        </div>
                      ))}

                      {raw?.sourceCode && (
                        <div>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCodeId(expandedCodeId === item.id ? null : item.id)
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--verdict-info)] hover:underline"
                          >
                            <Code2 className="h-3.5 w-3.5" />
                            <span>
                              {expandedCodeId === item.id
                                ? "Ẩn mã nguồn"
                                : "Xem mã nguồn đối chiếu"}
                            </span>
                          </button>
                          {expandedCodeId === item.id && (
                            <SourceCodeDiffViewer
                              sourceCode={raw.sourceCode}
                              highlightLines={item.evidence.map((e) => e.line)}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Group 2: LLM Semantic Violations — STRICTLY NO Approve All button! */}
          <section className="oj-panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-inset)] px-5 py-3">
              <div className="flex items-center gap-2">
                <span className="font-mono-code rounded bg-[var(--verdict-tle-bg)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--verdict-tle)]">
                  Nhóm 2
                </span>
                <h3 className="text-sm font-semibold">
                  Mô hình LLM: Đề xuất vi phạm ngữ nghĩa ({grouped.llmViolations.length})
                </h3>
              </div>
              <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                <ShieldAlert className="h-3.5 w-3.5 text-[var(--accent)]" />
                <span>Không có nút Duyệt tất cả — đối chiếu từng bằng chứng</span>
              </span>
            </div>

            {grouped.llmViolations.length === 0 ? (
              <p className="px-5 py-4 text-xs text-[var(--text-muted)]">
                Không có đề xuất vi phạm ngữ nghĩa nào từ LLM.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {grouped.llmViolations.map((item) => {
                  const raw = rawById.get(item.id);
                  const dec = decisionBadge(item.taDecision);
                  return (
                    <div key={item.id} className="space-y-2.5 px-5 py-4 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <span className="font-mono-code font-semibold text-[var(--text-primary)]">
                            {item.studentAnonLabel}
                          </span>
                          <span className="font-mono-code rounded bg-[var(--verdict-tle-bg)] px-2 py-0.5 font-semibold text-[var(--verdict-tle)] tabular-nums">
                            {item.constraintCode} (-{item.deduction}đ)
                          </span>
                          <span className={`rounded px-2 py-0.5 font-medium ${dec.cls}`}>
                            {dec.label}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => void submitDecision(item.id, "APPROVED_VIOLATION")}
                            className="oj-interactive rounded-[var(--radius-sm)] border border-[var(--verdict-wa)] bg-[var(--verdict-wa-bg)] px-3 py-1 font-medium text-[var(--verdict-wa)] hover:opacity-90 disabled:opacity-40"
                          >
                            Xác nhận trừ
                          </button>
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => void submitDecision(item.id, "REJECTED")}
                            className="oj-btn-secondary px-3 py-1 text-xs"
                          >
                            Bác đề xuất (Pass)
                          </button>
                        </div>
                      </div>

                      <p className="leading-relaxed text-[var(--text-secondary)]">{item.reason}</p>

                      {item.evidence.map((ev) => (
                        <div
                          key={ev.line}
                          className="font-mono-code border-l-2 border-[var(--accent)] bg-[var(--bg-inset)] px-3 py-1.5 text-[11px] text-[var(--text-primary)]"
                        >
                          <span className="mr-2 text-[var(--accent)]">Dòng {ev.line}:</span>
                          {ev.text}
                        </div>
                      ))}

                      {raw?.sourceCode && (
                        <div>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCodeId(expandedCodeId === item.id ? null : item.id)
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--verdict-info)] hover:underline"
                          >
                            <Code2 className="h-3.5 w-3.5" />
                            <span>
                              {expandedCodeId === item.id
                                ? "Ẩn mã nguồn"
                                : "Xem mã nguồn đối chiếu"}
                            </span>
                          </button>
                          {expandedCodeId === item.id && (
                            <SourceCodeDiffViewer
                              sourceCode={raw.sourceCode}
                              highlightLines={item.evidence.map((e) => e.line)}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Group 3: Unsure Items (Mandatory explicit Pass or Violation + line — FAQ-09) */}
          <section className="oj-panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-inset)] px-5 py-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-[var(--verdict-tle)]" />
                <h3 className="text-sm font-semibold">
                  Nhóm 3: Cần TA quyết định thủ công — Unsure ({grouped.unsureItems.length})
                  (FAQ-09)
                </h3>
              </div>
              <span className="text-xs text-[var(--text-muted)]">
                Unsure không bao giờ tự thành khoản trừ
              </span>
            </div>

            {grouped.unsureItems.length === 0 ? (
              <p className="px-5 py-4 text-xs text-[var(--text-muted)]">
                Không có mục unsure nào cần xử lý.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {grouped.unsureItems.map((item) => {
                  const raw = rawById.get(item.id);
                  const lineVal = unsureLineInput[item.id] ?? "";
                  const dec = decisionBadge(item.taDecision);
                  return (
                    <div key={item.id} className="space-y-2.5 px-5 py-4 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-code font-semibold text-[var(--text-primary)]">
                            {item.studentAnonLabel}
                          </span>
                          <span className="font-mono-code rounded bg-[var(--bg-hover)] px-2 py-0.5 font-semibold tabular-nums">
                            {item.constraintCode} (-{item.deduction}đ)
                          </span>
                          <span className="font-mono-code rounded bg-[var(--verdict-tle-bg)] px-2 py-0.5 text-[11px] text-[var(--verdict-tle)]">
                            {unsureReasonLabel(item.unsureReason)}
                          </span>
                          <span className={`rounded px-2 py-0.5 font-medium ${dec.cls}`}>
                            {dec.label}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="number"
                            min={1}
                            placeholder="Dòng bằng chứng..."
                            value={lineVal}
                            onChange={(e) =>
                              setUnsureLineInput((p) => ({ ...p, [item.id]: e.target.value }))
                            }
                            className="oj-input font-mono-code w-36 px-2.5 py-1 text-xs tabular-nums"
                          />
                          <button
                            type="button"
                            disabled={!lineVal || busyId === item.id}
                            onClick={() =>
                              void submitDecision(item.id, "APPROVED_VIOLATION", Number(lineVal))
                            }
                            className="oj-interactive rounded-[var(--radius-sm)] border border-[var(--verdict-wa)] bg-[var(--verdict-wa-bg)] px-3 py-1 font-medium text-[var(--verdict-wa)] disabled:opacity-40"
                          >
                            Kết luận Vi phạm
                          </button>
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => void submitDecision(item.id, "APPROVED_PASS")}
                            className="oj-interactive rounded-[var(--radius-sm)] border border-[var(--verdict-ac)] bg-[var(--verdict-ac-bg)] px-3 py-1 font-medium text-[var(--verdict-ac)] disabled:opacity-40"
                          >
                            Kết luận Đạt (Pass)
                          </button>
                        </div>
                      </div>

                      <p className="leading-relaxed text-[var(--text-secondary)]">{item.reason}</p>

                      {raw?.sourceCode && (
                        <div>
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCodeId(expandedCodeId === item.id ? null : item.id)
                            }
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--verdict-info)] hover:underline"
                          >
                            <Code2 className="h-3.5 w-3.5" />
                            <span>
                              {expandedCodeId === item.id
                                ? "Ẩn mã nguồn"
                                : "Xem mã nguồn để chỉ dòng bằng chứng"}
                            </span>
                          </button>
                          {expandedCodeId === item.id && (
                            <SourceCodeDiffViewer
                              sourceCode={raw.sourceCode}
                              highlightLines={item.evidence.map((e) => e.line)}
                            />
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Group 4: 10% Random Pass Sample (FAQ-10) */}
          <section className="oj-panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-inset)] px-5 py-3">
              <div className="flex items-center gap-2">
                <span className="font-mono-code rounded bg-[var(--verdict-ac-bg)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--verdict-ac)]">
                  Nhóm 4
                </span>
                <h3 className="text-sm font-semibold">
                  Mẫu kiểm toán 10% bài Pass ({grouped.sampledPasses.length}) (FAQ-10)
                </h3>
              </div>
            </div>

            {grouped.sampledPasses.length === 0 ? (
              <p className="px-5 py-4 text-xs text-[var(--text-muted)]">
                Chưa có mẫu kiểm toán 10% bài Pass nào.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border-subtle)]">
                {grouped.sampledPasses.map((item) => {
                  const dec = decisionBadge(item.taDecision);
                  return (
                    <div
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-code font-semibold text-[var(--text-primary)]">
                          {item.studentAnonLabel}
                        </span>
                        <span className="font-mono-code rounded bg-[var(--bg-hover)] px-1.5 py-0.5">
                          {item.constraintCode}
                        </span>
                        <span className="text-[var(--text-secondary)]">{item.reason}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={`rounded px-2 py-0.5 font-medium ${dec.cls}`}>
                          {dec.label}
                        </span>
                        {item.taDecision === "PENDING" && (
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => void submitDecision(item.id, "APPROVED_PASS")}
                            className="oj-interactive rounded-[var(--radius-sm)] border border-[var(--verdict-ac)] bg-[var(--verdict-ac-bg)] px-3 py-1 font-medium text-[var(--verdict-ac)]"
                          >
                            Xác nhận Pass
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
