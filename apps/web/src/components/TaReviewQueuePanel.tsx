import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Code2, RefreshCw, ShieldAlert } from "lucide-react";
import {
  ApiError,
  decideFindingApi,
  getReviewQueueApi,
  publishLabApi,
  type LabDto,
  type ReviewQueueFindingDto,
} from "../lib/api.js";
import {
  canPublishLab,
  computeLlmRejectionRate,
  groupReviewQueue,
  type ReviewQueueItem,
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
    studentAnonLabel: `Bài nộp #${dto.submissionId.slice(0, 8)} (Accepted)`,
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

function SourceCodePreview({
  sourceCode,
  highlightLines,
}: {
  sourceCode: string;
  highlightLines: number[];
}) {
  const highlighted = new Set(highlightLines);
  const lines = sourceCode.split(/\r?\n/);
  return (
    <pre className="mt-2 max-h-60 overflow-auto rounded-lg border border-slate-800 bg-slate-900 p-3 font-mono text-[11px] leading-relaxed">
      {lines.map((lineText, idx) => {
        const lineNum = idx + 1;
        const isHit = highlighted.has(lineNum);
        return (
          <div
            key={lineNum}
            className={`flex gap-3 px-1.5 ${
              isHit ? "rounded bg-amber-500/20 text-amber-200 font-semibold" : "text-slate-300"
            }`}
          >
            <span className="w-8 select-none text-right text-slate-500">{lineNum}</span>
            <span className="whitespace-pre">{lineText}</span>
          </div>
        );
      })}
    </pre>
  );
}

export function TaReviewQueuePanel({ lab, onLabPublished }: TaReviewQueuePanelProps) {
  const [rawItems, setRawItems] = useState<ReviewQueueFindingDto[]>([]);
  const [viewMode, setViewMode] = useState<"grouped" | "all">("grouped");
  const [expandedCodeId, setExpandedCodeId] = useState<string | null>(null);
  const [unsureLineInput, setUnsureLineInput] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [publishNotice, setPublishNotice] = useState<string | null>(null);

  async function refreshQueue(): Promise<void> {
    setLoading(true);
    setError(null);
    try {
      const res = await getReviewQueueApi(lab.id);
      setRawItems(res.items);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể tải hàng chờ duyệt TA.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshQueue();
  }, [lab.id]);

  const queueItems = rawItems.map((dto) => toQueueItem(dto, lab));
  const rawById = new Map(rawItems.map((r) => [r.id, r]));
  const grouped = groupReviewQueue(queueItems);
  const publishState = canPublishLab({
    now: new Date(),
    dueAt: new Date(lab.dueAt),
    queueItems,
  });
  const rejectionRate = computeLlmRejectionRate(queueItems);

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

  async function handlePublish(): Promise<void> {
    setError(null);
    setPublishNotice(null);
    try {
      const res = await publishLabApi(lab.id);
      setPublishNotice(`Đã công bố điểm lab lúc ${new Date(res.publishedAt).toLocaleString()}.`);
      onLabPublished();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể Publish điểm.");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900 p-5">
        <div>
          <h2 className="text-lg font-semibold">
            Hàng chờ duyệt TA — {lab.title} ({rawItems.length} kết quả)
          </h2>
          <p className="text-xs text-slate-400">
            Tỉ lệ TA bác đề xuất LLM:{" "}
            <strong>
              {rejectionRate === null ? "Chưa có mẫu" : `${(rejectionRate * 100).toFixed(0)}%`}
            </strong>{" "}
            · Còn <strong>{publishState.pendingCount}</strong> mục chưa duyệt · Chi phí LLM lab:{" "}
            <strong>
              ${lab.spentCostUsd.toFixed(4)} / ${lab.maxCostUsd.toFixed(2)}
            </strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg bg-slate-800 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode("grouped")}
              className={`rounded-md px-3 py-1.5 font-medium ${
                viewMode === "grouped" ? "bg-emerald-500 text-slate-950" : "text-slate-300"
              }`}
            >
              4 Nhóm duyệt
            </button>
            <button
              type="button"
              onClick={() => setViewMode("all")}
              className={`rounded-md px-3 py-1.5 font-medium ${
                viewMode === "all" ? "bg-emerald-500 text-slate-950" : "text-slate-300"
              }`}
            >
              Tất cả ({rawItems.length})
            </button>
          </div>

          <button
            type="button"
            onClick={() => void refreshQueue()}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-lg bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Làm mới
          </button>

          <button
            type="button"
            disabled={!publishState.allowed || lab.publishedAt !== null}
            title={
              publishState.pendingCount > 0
                ? "Bị khóa khi còn verdict chưa duyệt (FAQ-12 & Syllabus Rule)"
                : !publishState.deadlinePassed
                  ? "Chỉ Publish sau hạn nộp (FAQ-12)"
                  : "Publish điểm cả lab"
            }
            onClick={() => void handlePublish()}
            className="flex items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
          >
            <CheckCircle2 className="h-4 w-4" />
            {lab.publishedAt ? "Đã Publish" : "Publish điểm (FAQ-12)"}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
          {error}
        </div>
      )}
      {publishNotice && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-300">
          {publishNotice}
        </div>
      )}

      {rawItems.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900 p-8 text-center text-sm text-slate-400">
          Chưa có bài nộp Accepted nào được kiểm tra ràng buộc cho lab này.
        </div>
      ) : viewMode === "all" ? (
        /* Full Submission x Constraint matrix (Criterion 1 verification) */
        <section className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900 p-5">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="pb-2 pr-4">Bài nộp</th>
                <th className="pb-2 pr-4">Ràng buộc</th>
                <th className="pb-2 pr-4">Nguồn</th>
                <th className="pb-2 pr-4">Verdict</th>
                <th className="pb-2 pr-4">Bằng chứng (Evidence lines)</th>
                <th className="pb-2 pr-4">Mức trừ TA chọn</th>
                <th className="pb-2">Quyết định TA</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {queueItems.map((item) => {
                const raw = rawById.get(item.id);
                return (
                  <tr key={item.id} className="align-top">
                    <td className="py-3 pr-4 font-mono text-slate-200">{item.studentAnonLabel}</td>
                    <td className="py-3 pr-4">
                      <div className="font-semibold text-slate-200">{item.constraintCode}</div>
                      <div className="text-slate-400">{item.constraintText}</div>
                    </td>
                    <td className="py-3 pr-4">{item.source}</td>
                    <td className="py-3 pr-4">
                      <span
                        className={`rounded px-2 py-0.5 font-semibold ${
                          item.verdict === "violation"
                            ? "bg-rose-500/20 text-rose-300"
                            : item.verdict === "unsure"
                              ? "bg-amber-500/20 text-amber-300"
                              : "bg-emerald-500/20 text-emerald-300"
                        }`}
                      >
                        {item.verdict}
                      </span>
                    </td>
                    <td className="py-3 pr-4 font-mono text-[11px] text-amber-200">
                      {item.evidence.length === 0 ? (
                        <span className="text-slate-500">—</span>
                      ) : (
                        item.evidence.map((ev) => (
                          <div key={ev.line}>
                            L{ev.line}: {ev.text}
                          </div>
                        ))
                      )}
                      {raw?.sourceCode && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedCodeId(expandedCodeId === item.id ? null : item.id)
                          }
                          className="mt-1 inline-flex items-center gap-1 text-sky-400 hover:underline"
                        >
                          <Code2 className="h-3 w-3" /> Xem code
                        </button>
                      )}
                      {expandedCodeId === item.id && raw?.sourceCode && (
                        <SourceCodePreview
                          sourceCode={raw.sourceCode}
                          highlightLines={item.evidence.map((e) => e.line)}
                        />
                      )}
                    </td>
                    <td className="py-3 pr-4 font-semibold text-rose-300">-{item.deduction}đ</td>
                    <td className="py-3 text-slate-300">{item.taDecision}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      ) : (
        <div className="space-y-6">
          {/* Group 1: Hard Rule Violations (Batch Approve Allowed) */}
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-rose-300">
                1. Luật cứng AST: Vi phạm danh sách cấm ({grouped.hardRuleViolations.length})
              </h3>
              {grouped.hardRuleViolations.some((i) => i.taDecision === "PENDING") && (
                <button
                  type="button"
                  onClick={() => void batchApproveHardRules()}
                  className="rounded bg-slate-800 px-3 py-1 text-xs font-medium text-emerald-300 hover:bg-slate-700"
                >
                  Duyệt cả nhóm luật cứng
                </button>
              )}
            </div>
            <div className="space-y-2">
              {grouped.hardRuleViolations.map((item) => {
                const raw = rawById.get(item.id);
                return (
                  <div
                    key={item.id}
                    className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold">{item.studentAnonLabel}</span> ·{" "}
                        <span className="text-rose-400">
                          {item.constraintCode} (-{item.deduction}đ)
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-slate-400">{item.taDecision}</span>
                        {item.taDecision === "PENDING" && (
                          <>
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => void submitDecision(item.id, "APPROVED_VIOLATION")}
                              className="rounded bg-rose-500/20 px-2.5 py-1 font-medium text-rose-300 hover:bg-rose-500/30"
                            >
                              Xác nhận trừ
                            </button>
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => void submitDecision(item.id, "REJECTED")}
                              className="rounded bg-slate-800 px-2.5 py-1 font-medium text-slate-200 hover:bg-slate-700"
                            >
                              Bác (Pass)
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                    {item.evidence.map((ev) => (
                      <pre
                        key={ev.line}
                        className="rounded bg-slate-900 px-2 py-1 font-mono text-amber-200"
                      >
                        Dòng {ev.line}: {ev.text}
                      </pre>
                    ))}
                    {raw?.sourceCode && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedCodeId(expandedCodeId === item.id ? null : item.id)
                        }
                        className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                      >
                        <Code2 className="h-3.5 w-3.5" />
                        {expandedCodeId === item.id ? "Ẩn mã nguồn" : "Xem mã nguồn đối chiếu"}
                      </button>
                    )}
                    {expandedCodeId === item.id && raw?.sourceCode && (
                      <SourceCodePreview
                        sourceCode={raw.sourceCode}
                        highlightLines={item.evidence.map((e) => e.line)}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Group 2: LLM Semantic Violations (STRICTLY NO Approve All button!) */}
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-amber-300">
                2. Mô hình LLM: Đề xuất vi phạm ngữ nghĩa ({grouped.llmViolations.length})
              </h3>
              <span className="flex items-center gap-1 text-xs text-slate-400">
                <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                Không có &ldquo;Duyệt tất cả&rdquo; — bắt buộc xem từng bằng chứng
              </span>
            </div>
            <div className="space-y-3">
              {grouped.llmViolations.map((item) => {
                const raw = rawById.get(item.id);
                return (
                  <div
                    key={item.id}
                    className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold">{item.studentAnonLabel}</span> ·{" "}
                        <span className="text-amber-400">
                          {item.constraintCode} (-{item.deduction}đ)
                        </span>{" "}
                        · <span className="text-slate-400">{item.taDecision}</span>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => void submitDecision(item.id, "APPROVED_VIOLATION")}
                          className="rounded bg-rose-500/20 px-3 py-1 font-medium text-rose-300 hover:bg-rose-500/30"
                        >
                          Xác nhận trừ
                        </button>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => void submitDecision(item.id, "REJECTED")}
                          className="rounded bg-slate-800 px-3 py-1 font-medium text-slate-200 hover:bg-slate-700"
                        >
                          Bác đề xuất (Pass)
                        </button>
                      </div>
                    </div>
                    <p className="text-slate-300">{item.reason}</p>
                    {item.evidence.map((ev) => (
                      <pre
                        key={ev.line}
                        className="rounded bg-slate-900 px-2 py-1 font-mono text-amber-200"
                      >
                        Dòng {ev.line}: {ev.text}
                      </pre>
                    ))}
                    {raw?.sourceCode && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedCodeId(expandedCodeId === item.id ? null : item.id)
                        }
                        className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                      >
                        <Code2 className="h-3.5 w-3.5" />
                        {expandedCodeId === item.id ? "Ẩn mã nguồn" : "Xem mã nguồn đối chiếu"}
                      </button>
                    )}
                    {expandedCodeId === item.id && raw?.sourceCode && (
                      <SourceCodePreview
                        sourceCode={raw.sourceCode}
                        highlightLines={item.evidence.map((e) => e.line)}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Group 3: Unsure Items (Mandatory explicit Pass or Violation + line, FAQ-09) */}
          <section className="rounded-xl border border-amber-500/30 bg-slate-900 p-5">
            <div className="mb-3 flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-amber-200">
                3. Cần TA quyết định thủ công — Unsure ({grouped.unsureItems.length}) (FAQ-09)
              </h3>
            </div>
            <div className="space-y-3">
              {grouped.unsureItems.map((item) => {
                const raw = rawById.get(item.id);
                const lineVal = unsureLineInput[item.id] ?? "";
                return (
                  <div
                    key={item.id}
                    className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold">{item.studentAnonLabel}</span> ·{" "}
                        <span className="text-amber-300">
                          {item.constraintCode} (-{item.deduction}đ)
                        </span>{" "}
                        ·{" "}
                        <span className="rounded bg-amber-500/20 px-2 py-0.5 text-amber-300">
                          {item.unsureReason ?? "MODEL_RETURNED_UNSURE"}
                        </span>{" "}
                        · <span className="text-slate-400">{item.taDecision}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={1}
                          placeholder="Số dòng bằng chứng..."
                          value={lineVal}
                          onChange={(e) =>
                            setUnsureLineInput((p) => ({ ...p, [item.id]: e.target.value }))
                          }
                          className="w-40 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
                        />
                        <button
                          type="button"
                          disabled={!lineVal || busyId === item.id}
                          onClick={() =>
                            void submitDecision(item.id, "APPROVED_VIOLATION", Number(lineVal))
                          }
                          className="rounded bg-rose-500/20 px-3 py-1 font-medium text-rose-300 disabled:opacity-40"
                        >
                          Kết luận Vi phạm
                        </button>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => void submitDecision(item.id, "APPROVED_PASS")}
                          className="rounded bg-emerald-500/20 px-3 py-1 font-medium text-emerald-300"
                        >
                          Kết luận Đạt (Pass)
                        </button>
                      </div>
                    </div>
                    <p className="text-slate-300">{item.reason}</p>
                    {raw?.sourceCode && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedCodeId(expandedCodeId === item.id ? null : item.id)
                        }
                        className="inline-flex items-center gap-1 text-sky-400 hover:underline"
                      >
                        <Code2 className="h-3.5 w-3.5" />
                        {expandedCodeId === item.id ? "Ẩn mã nguồn" : "Xem mã nguồn đối chiếu"}
                      </button>
                    )}
                    {expandedCodeId === item.id && raw?.sourceCode && (
                      <SourceCodePreview
                        sourceCode={raw.sourceCode}
                        highlightLines={item.evidence.map((e) => e.line)}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Group 4: 10% Random Pass Sample (FAQ-10) */}
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
            <h3 className="mb-3 text-sm font-semibold text-emerald-300">
              4. Mẫu kiểm toán 10% bài Pass ({grouped.sampledPasses.length}) (FAQ-10)
            </h3>
            <div className="space-y-2">
              {grouped.sampledPasses.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs"
                >
                  <div>
                    <span className="font-semibold">{item.studentAnonLabel}</span> ·{" "}
                    <span>{item.constraintCode}</span> — {item.reason}
                  </div>
                  <button
                    type="button"
                    disabled={busyId === item.id}
                    onClick={() => void submitDecision(item.id, "APPROVED_PASS")}
                    className="rounded bg-emerald-500/20 px-3 py-1 font-medium text-emerald-300"
                  >
                    Xác nhận Pass ({item.taDecision})
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
