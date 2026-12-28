import { useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { ApiError, createLabApi, type AuthClassSummary, type LabDto } from "../lib/api.js";
import {
  LAB_DEFAULT_MAX_COST_USD,
  LAB_MAX_COST_USD_LIMIT,
  parseMaxCostUsdInput,
} from "../lab-cost-cap.js";

interface CreateLabFormProps {
  classes: AuthClassSummary[];
  onCreated: (lab: LabDto) => void;
  onCancel: () => void;
}

interface DraftTestCase {
  input: string;
  expectedOutput: string;
  isSample: boolean;
}

interface DraftConstraint {
  code: string;
  description: string;
  deduction: number;
}

function defaultDueAtIso(): string {
  const d = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  d.setMinutes(0, 0, 0);
  return d.toISOString().slice(0, 16);
}

function isAstBanList(desc: string): boolean {
  return /^\s*Do not (?:use|call)\b/i.test(desc);
}

export function CreateLabForm({ classes, onCreated, onCancel }: CreateLabFormProps) {
  const taClasses = classes.filter((c) => c.role === "TA" || c.role === "ADMIN");
  const [classId, setClassId] = useState<string>(taClasses[0]?.id ?? "");
  const [title, setTitle] = useState("sort-merge");
  const [statementMd, setStatementMd] = useState(
    "# Sort Merge\n\nGiven an array of n integers, output the elements in non-decreasing order using merge sort.",
  );
  const [dueAtLocal, setDueAtLocal] = useState(defaultDueAtIso());
  const [cpuTimeLimitSeconds, setCpuTimeLimitSeconds] = useState(1);
  const [memoryLimitMb, setMemoryLimitMb] = useState(256);
  const [maxCostUsdInput, setMaxCostUsdInput] = useState("");
  const [testCases, setTestCases] = useState<DraftTestCase[]>([
    { input: "5\n5 3 1 4 2\n", expectedOutput: "1 2 3 4 5\n", isSample: true },
    { input: "4\n10 -2 0 7\n", expectedOutput: "-2 0 7 10\n", isSample: false },
  ]);
  const [constraints, setConstraints] = useState<DraftConstraint[]>([
    {
      code: "C1",
      description:
        "Do not call a library sort function: `std::sort`, `std::stable_sort`, `std::partial_sort`, `qsort`.",
      deduction: 3,
    },
    {
      code: "C2",
      description: "Sort with a merge sort you wrote yourself.",
      deduction: 4,
    },
  ]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const totalDeduction = constraints.reduce((acc, c) => acc + c.deduction, 0);

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
    const maxCost = parseMaxCostUsdInput(maxCostUsdInput);
    if (!maxCost.ok) {
      setError(maxCost.error);
      return;
    }
    setSubmitting(true);
    try {
      const dueDate = new Date(dueAtLocal);
      const opensDate = new Date(Date.now() - 60 * 1000);
      const { lab } = await createLabApi({
        classId,
        title: title.trim(),
        statementMd: statementMd.trim(),
        opensAt: opensDate.toISOString(),
        dueAt: dueDate.toISOString(),
        cpuTimeLimitSeconds,
        memoryLimitMb,
        ...(maxCost.value !== undefined ? { maxCostUsd: maxCost.value } : {}),
        testCases,
        constraints,
      });
      onCreated(lab);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Không thể tạo lab.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="oj-panel overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-subtle)] bg-[var(--bg-inset)] px-6 py-4">
        <div>
          <h2 className="text-base font-bold tracking-tight">Tạo bài Lab C++17 mới (FAQ-06)</h2>
          <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
            Ràng buộc bắt đầu bằng <code className="font-mono-code">Do not use</code> hoặc{" "}
            <code className="font-mono-code">Do not call</code> (tên cấm trong backticks) sẽ chạy
            luật cứng AST trước mà không tốn lượt gọi LLM.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="oj-btn-secondary px-3.5 py-1.5 text-xs"
          >
            Hủy
          </button>
          <button
            type="submit"
            disabled={submitting || !classId}
            className="oj-btn-primary px-4 py-1.5 text-xs"
          >
            {submitting ? "Đang lưu..." : "Lưu & Mở Lab"}
          </button>
        </div>
      </div>

      {/* Two-Column Authoring Grid */}
      <div className="grid divide-y divide-[var(--border-subtle)] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
        {/* Left: Metadata, Limits & Statement */}
        <div className="space-y-5 p-6 lg:col-span-5">
          <div className="space-y-1.5">
            <label
              htmlFor="lab-class"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Lớp phụ trách
            </label>
            <select
              id="lab-class"
              value={classId}
              onChange={(e) => setClassId(e.target.value)}
              required
              className="oj-input w-full px-3 py-2 text-sm"
            >
              {taClasses.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.code} — {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="lab-title"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Tên bài Lab
            </label>
            <input
              id="lab-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              className="oj-input w-full px-3 py-2 text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="lab-due"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Hạn nộp (giờ server — FAQ-03)
            </label>
            <input
              id="lab-due"
              type="datetime-local"
              value={dueAtLocal}
              onChange={(e) => setDueAtLocal(e.target.value)}
              required
              className="oj-input font-mono-code w-full px-3 py-2 text-xs tabular-nums"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label
                htmlFor="lab-cpu"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                CPU Limit (1–5s)
              </label>
              <input
                id="lab-cpu"
                type="number"
                min={1}
                max={5}
                step={0.5}
                value={cpuTimeLimitSeconds}
                onChange={(e) => setCpuTimeLimitSeconds(Number(e.target.value))}
                className="oj-input font-mono-code w-full px-3 py-2 text-xs tabular-nums"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor="lab-mem"
                className="block text-xs font-medium text-[var(--text-secondary)]"
              >
                Memory Limit (64–512 MB)
              </label>
              <input
                id="lab-mem"
                type="number"
                min={64}
                max={512}
                step={64}
                value={memoryLimitMb}
                onChange={(e) => setMemoryLimitMb(Number(e.target.value))}
                className="oj-input font-mono-code w-full px-3 py-2 text-xs tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="lab-max-cost"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Trần chi phí mô hình (USD)
            </label>
            <input
              id="lab-max-cost"
              type="number"
              min={0.001}
              max={LAB_MAX_COST_USD_LIMIT}
              step="any"
              inputMode="decimal"
              placeholder={`${LAB_DEFAULT_MAX_COST_USD.toFixed(2)} (mặc định)`}
              value={maxCostUsdInput}
              onChange={(e) => setMaxCostUsdInput(e.target.value)}
              aria-describedby="lab-max-cost-hint"
              className="oj-input font-mono-code w-full px-3 py-2 text-xs tabular-nums"
            />
            <p id="lab-max-cost-hint" className="text-[11px] text-[var(--text-muted)]">
              Không bắt buộc, tối đa {LAB_MAX_COST_USD_LIMIT} USD. Khi lab đã tiêu hết trần, các
              ràng buộc ngữ nghĩa chuyển <code className="font-mono-code">unsure</code> (
              COST_BUDGET_EXCEEDED) để TA xem tay.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="lab-statement"
              className="block text-xs font-medium text-[var(--text-secondary)]"
            >
              Đề bài (Markdown)
            </label>
            <textarea
              id="lab-statement"
              rows={8}
              value={statementMd}
              onChange={(e) => setStatementMd(e.target.value)}
              required
              className="oj-input font-mono-code w-full p-3 text-xs leading-relaxed"
            />
          </div>
        </div>

        {/* Right: Test Cases & Constraints */}
        <div className="space-y-6 p-6 lg:col-span-7">
          {/* Test Cases Section */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Bộ Test Cases ({testCases.length})</h3>
              <button
                type="button"
                onClick={() =>
                  setTestCases((prev) => [
                    ...prev,
                    { input: "", expectedOutput: "", isSample: false },
                  ])
                }
                className="oj-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Thêm test</span>
              </button>
            </div>

            <div className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-sm)] border border-[var(--border-subtle)]">
              {testCases.map((tc, idx) => (
                <div key={idx} className="space-y-2 p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-mono-code font-semibold text-[var(--text-primary)]">
                      Test #{idx + 1}
                    </span>
                    <div className="flex items-center gap-3">
                      <label className="flex cursor-pointer items-center gap-1.5 text-[var(--text-secondary)]">
                        <input
                          type="checkbox"
                          checked={tc.isSample}
                          onChange={(e) =>
                            setTestCases((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, isSample: e.target.checked } : item,
                              ),
                            )
                          }
                        />
                        <span>Hiện mẫu cho SV</span>
                      </label>
                      {testCases.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setTestCases((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-[var(--verdict-wa)] hover:opacity-80"
                          aria-label={`Xóa test #${idx + 1}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <textarea
                      rows={2}
                      placeholder="stdin"
                      value={tc.input}
                      onChange={(e) =>
                        setTestCases((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, input: e.target.value } : item,
                          ),
                        )
                      }
                      className="oj-input font-mono-code p-2 text-xs"
                    />
                    <textarea
                      rows={2}
                      placeholder="expected stdout"
                      value={tc.expectedOutput}
                      onChange={(e) =>
                        setTestCases((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, expectedOutput: e.target.value } : item,
                          ),
                        )
                      }
                      className="oj-input font-mono-code p-2 text-xs"
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Constraints Section */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <h3 className="text-sm font-semibold">
                  Ràng buộc & Mức trừ ({constraints.length})
                </h3>
                <span className="font-mono-code rounded bg-[var(--bg-inset)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)] tabular-nums">
                  Tổng trừ tối đa: -{totalDeduction.toFixed(1)}đ
                </span>
              </div>
              <button
                type="button"
                onClick={() =>
                  setConstraints((prev) => [
                    ...prev,
                    { code: `C${prev.length + 1}`, description: "", deduction: 2 },
                  ])
                }
                className="oj-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Thêm ràng buộc</span>
              </button>
            </div>

            <div className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-sm)] border border-[var(--border-subtle)]">
              {constraints.map((c, idx) => {
                const ast = isAstBanList(c.description);
                return (
                  <div key={idx} className="space-y-2 p-3 text-xs">
                    <div className="grid gap-2 sm:grid-cols-12">
                      <input
                        type="text"
                        placeholder="C1"
                        value={c.code}
                        required
                        onChange={(e) =>
                          setConstraints((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, code: e.target.value } : item,
                            ),
                          )
                        }
                        className="oj-input font-mono-code px-2.5 py-1.5 font-semibold sm:col-span-2"
                      />
                      <input
                        type="text"
                        placeholder="Mô tả ràng buộc (tên cấm đặt trong `backticks`)"
                        value={c.description}
                        required
                        onChange={(e) =>
                          setConstraints((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, description: e.target.value } : item,
                            ),
                          )
                        }
                        className="oj-input px-2.5 py-1.5 sm:col-span-7"
                      />
                      <input
                        type="number"
                        min={0}
                        max={10}
                        step={0.5}
                        value={c.deduction}
                        required
                        onChange={(e) =>
                          setConstraints((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, deduction: Number(e.target.value) } : item,
                            ),
                          )
                        }
                        className="oj-input font-mono-code px-2.5 py-1.5 text-right tabular-nums sm:col-span-2"
                      />
                      <button
                        type="button"
                        onClick={() => setConstraints((prev) => prev.filter((_, i) => i !== idx))}
                        className="oj-btn-secondary flex items-center justify-center py-1.5 text-[var(--verdict-wa)] sm:col-span-1"
                        aria-label={`Xóa ràng buộc ${c.code}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                      <span>
                        Chế độ soát:{" "}
                        <strong
                          className={
                            ast ? "text-[var(--verdict-ac)]" : "text-[var(--verdict-info)]"
                          }
                        >
                          {ast ? "Luật cứng AST (tree-sitter-cpp)" : "Mô hình ngôn ngữ (LLM)"}
                        </strong>
                      </span>
                      <span className="font-mono-code tabular-nums">-{c.deduction} điểm</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-[var(--radius-sm)] border border-[var(--verdict-wa)] bg-[var(--verdict-wa-bg)] px-3.5 py-2.5 text-xs text-[var(--verdict-wa)]"
            >
              {error}
            </div>
          )}
        </div>
      </div>
    </form>
  );
}
