import { useState, type FormEvent } from "react";
import { Plus, Trash2 } from "lucide-react";
import { ApiError, createLabApi, type AuthClassSummary, type LabDto } from "../lib/api.js";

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

  async function handleSubmit(e: FormEvent): Promise<void> {
    e.preventDefault();
    setError(null);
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
    <form
      onSubmit={(e) => void handleSubmit(e)}
      className="space-y-6 rounded-xl border border-slate-800 bg-slate-900 p-6"
    >
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold">Tạo Lab mới (FAQ-06)</h2>
          <p className="text-xs text-slate-400">
            Ràng buộc bắt đầu bằng <code>Do not use</code> / <code>Do not call</code> sẽ chạy luật
            cứng AST trước, không gọi LLM.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
        >
          Hủy
        </button>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="space-y-1">
          <label className="text-xs font-medium text-slate-300">Lớp học</label>
          <select
            value={classId}
            onChange={(e) => setClassId(e.target.value)}
            required
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          >
            {taClasses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.code} — {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label className="text-xs font-medium text-slate-300">Tên Lab</label>
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          />
        </div>

        <div className="space-y-1">
          <label className="text-xs font-medium text-slate-300">Hạn nộp (Due At)</label>
          <input
            type="datetime-local"
            value={dueAtLocal}
            onChange={(e) => setDueAtLocal(e.target.value)}
            required
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1">
          <label className="text-xs font-medium text-slate-300">CPU Limit (1–5 giây)</label>
          <input
            type="number"
            min={1}
            max={5}
            step={0.5}
            value={cpuTimeLimitSeconds}
            onChange={(e) => setCpuTimeLimitSeconds(Number(e.target.value))}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          />
        </div>
        <div className="space-y-1">
          <label className="text-xs font-medium text-slate-300">Memory Limit (64–512 MB)</label>
          <input
            type="number"
            min={64}
            max={512}
            step={64}
            value={memoryLimitMb}
            onChange={(e) => setMemoryLimitMb(Number(e.target.value))}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
          />
        </div>
      </div>

      <div className="space-y-1">
        <label className="text-xs font-medium text-slate-300">Đề bài (Markdown)</label>
        <textarea
          rows={5}
          value={statementMd}
          onChange={(e) => setStatementMd(e.target.value)}
          required
          className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs text-slate-100"
        />
      </div>

      {/* Test Cases */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-emerald-300">
            Test Cases ({testCases.length})
          </h3>
          <button
            type="button"
            onClick={() =>
              setTestCases((prev) => [...prev, { input: "", expectedOutput: "", isSample: false }])
            }
            className="flex items-center gap-1 rounded bg-slate-800 px-2.5 py-1 text-xs text-emerald-300 hover:bg-slate-700"
          >
            <Plus className="h-3.5 w-3.5" /> Thêm Test Case
          </button>
        </div>

        {testCases.map((tc, idx) => (
          <div
            key={idx}
            className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-300">Test #{idx + 1}</span>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1.5 text-slate-400">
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
                  Sample (hiện cho SV)
                </label>
                {testCases.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setTestCases((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-rose-400 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
            <div className="grid gap-2 md:grid-cols-2">
              <textarea
                rows={2}
                placeholder="Input (stdin)"
                value={tc.input}
                onChange={(e) =>
                  setTestCases((prev) =>
                    prev.map((item, i) => (i === idx ? { ...item, input: e.target.value } : item)),
                  )
                }
                className="rounded border border-slate-800 bg-slate-900 p-2 font-mono text-slate-100"
              />
              <textarea
                rows={2}
                placeholder="Expected Output (stdout)"
                value={tc.expectedOutput}
                onChange={(e) =>
                  setTestCases((prev) =>
                    prev.map((item, i) =>
                      i === idx ? { ...item, expectedOutput: e.target.value } : item,
                    ),
                  )
                }
                className="rounded border border-slate-800 bg-slate-900 p-2 font-mono text-slate-100"
              />
            </div>
          </div>
        ))}
      </div>

      {/* Constraints */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-amber-300">
            Ràng buộc & Mức trừ điểm ({constraints.length})
          </h3>
          <button
            type="button"
            onClick={() =>
              setConstraints((prev) => [
                ...prev,
                { code: `C${prev.length + 1}`, description: "", deduction: 2 },
              ])
            }
            className="flex items-center gap-1 rounded bg-slate-800 px-2.5 py-1 text-xs text-amber-300 hover:bg-slate-700"
          >
            <Plus className="h-3.5 w-3.5" /> Thêm Ràng buộc
          </button>
        </div>

        {constraints.map((c, idx) => (
          <div
            key={idx}
            className="grid gap-2 rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs md:grid-cols-12"
          >
            <input
              type="text"
              placeholder="C1"
              value={c.code}
              required
              onChange={(e) =>
                setConstraints((prev) =>
                  prev.map((item, i) => (i === idx ? { ...item, code: e.target.value } : item)),
                )
              }
              className="rounded border border-slate-800 bg-slate-900 px-2 py-1.5 font-mono text-slate-100 md:col-span-2"
            />
            <input
              type="text"
              placeholder="Mô tả ràng buộc (tên cấm đặt trong backticks `...`)"
              value={c.description}
              required
              onChange={(e) =>
                setConstraints((prev) =>
                  prev.map((item, i) =>
                    i === idx ? { ...item, description: e.target.value } : item,
                  ),
                )
              }
              className="rounded border border-slate-800 bg-slate-900 px-2 py-1.5 text-slate-100 md:col-span-7"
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
              className="rounded border border-slate-800 bg-slate-900 px-2 py-1.5 text-slate-100 md:col-span-2"
            />
            <button
              type="button"
              onClick={() => setConstraints((prev) => prev.filter((_, i) => i !== idx))}
              className="flex items-center justify-center rounded bg-slate-900 text-rose-400 hover:text-rose-300 md:col-span-1"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      <div className="flex justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg bg-slate-800 px-4 py-2 text-sm text-slate-300 hover:bg-slate-700"
        >
          Hủy
        </button>
        <button
          type="submit"
          disabled={submitting || !classId}
          className="rounded-lg bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          {submitting ? "Đang lưu Lab..." : "Tạo Lab"}
        </button>
      </div>
    </form>
  );
}
