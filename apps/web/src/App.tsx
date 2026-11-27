import { useState } from "react";
import { SANDBOX_DEFAULTS } from "@leetkob/contracts";
import { AlertTriangle, CheckCircle2, FileCode2, ShieldAlert } from "lucide-react";
import {
  canPublishLab,
  computeLlmRejectionRate,
  groupReviewQueue,
  type ReviewQueueItem,
} from "./queue-logic.js";

const INITIAL_QUEUE: ReviewQueueItem[] = [
  {
    id: "f-1",
    studentAnonLabel: "Bài nộp #s01 (Accepted)",
    constraintCode: "C1",
    constraintText:
      "Do not call a library sort function: `std::sort`, `std::stable_sort`, `qsort`.",
    deduction: 3,
    source: "HARD_RULE",
    verdict: "violation",
    evidence: [{ line: 11, text: "std::sort(a.begin(), a.end());" }],
    reason: "Phát hiện lời gọi trực tiếp std::sort trong AST.",
    isSampledPass: false,
    taDecision: "PENDING",
  },
  {
    id: "f-2",
    studentAnonLabel: "Bài nộp #s02 (Accepted)",
    constraintCode: "C2",
    constraintText: "Sort with a merge sort you wrote yourself.",
    deduction: 4,
    source: "LLM",
    verdict: "violation",
    evidence: [{ line: 9, text: "for (int j = 0; j + 1 < n - i; j++) {" }],
    reason: "Hai vòng lặp lồng nhau hoán đổi phần tử kề nhau: bubble sort, không phải merge sort.",
    isSampledPass: false,
    taDecision: "PENDING",
  },
  {
    id: "f-3",
    studentAnonLabel: "Bài nộp #s05 (Accepted)",
    constraintCode: "C2",
    constraintText: "Sort with a merge sort you wrote yourself.",
    deduction: 4,
    source: "LLM",
    verdict: "unsure",
    unsureReason: "MODEL_RETURNED_UNSURE",
    evidence: [{ line: 18, text: "natural_runs_merge(buf, n);" }],
    reason:
      "Cài đặt biến thể Timsort/natural merge, cần TA xác nhận có tính là tự cài merge sort không.",
    isSampledPass: false,
    taDecision: "PENDING",
  },
  {
    id: "f-4",
    studentAnonLabel: "Bài nộp #s03 (Accepted)",
    constraintCode: "C2",
    constraintText: "Sort with a merge sort you wrote yourself.",
    deduction: 4,
    source: "LLM",
    verdict: "pass",
    evidence: [],
    reason: "Chia đôi đệ quy và trộn hai mảng con đúng chuẩn merge sort.",
    isSampledPass: true,
    taDecision: "PENDING",
  },
];

export function App() {
  const [activeTab, setActiveTab] = useState<"student" | "ta">("student");
  const [sourceCode, setSourceCode] = useState<string>(
    "#include <iostream>\n#include <vector>\n\nint main() {\n    return 0;\n}\n",
  );
  const [queue, setQueue] = useState<ReviewQueueItem[]>(INITIAL_QUEUE);
  const [unsureLineInput, setUnsureLineInput] = useState<Record<string, string>>({});
  const [published, setPublished] = useState(false);

  const codeBytes = new TextEncoder().encode(sourceCode).length;
  const exceedsSize = codeBytes > SANDBOX_DEFAULTS.MAX_SOURCE_BYTES;

  const grouped = groupReviewQueue(queue);
  const publishState = canPublishLab({
    now: new Date("2026-11-26T08:00:00Z"),
    dueAt: new Date("2026-11-25T15:00:00Z"),
    queueItems: queue,
  });
  const rejectionRate = computeLlmRejectionRate(queue);

  function decideItem(id: string, decision: ReviewQueueItem["taDecision"]): void {
    setQueue((prev) =>
      prev.map((item) => (item.id === id ? { ...item, taDecision: decision } : item)),
    );
  }

  function batchApproveHardRules(): void {
    setQueue((prev) =>
      prev.map((item) =>
        item.source === "HARD_RULE" && item.verdict === "violation"
          ? { ...item, taDecision: "APPROVED_VIOLATION" }
          : item,
      ),
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-900/80 px-6 py-4">
        <div className="mx-auto flex max-w-6xl items-center justify-between">
          <div className="flex items-center gap-3">
            <FileCode2 className="h-6 w-6 text-emerald-400" />
            <div>
              <h1 className="text-lg font-bold tracking-tight">LeeTKOB</h1>
              <p className="text-xs text-slate-400">
                Chấm bài C++17 & Soát ràng buộc đề có TA duyệt (CSC13114 AWAD)
              </p>
            </div>
          </div>

          <div className="flex gap-2 rounded-lg bg-slate-800 p-1 text-sm">
            <button
              type="button"
              onClick={() => setActiveTab("student")}
              className={`rounded-md px-3 py-1.5 font-medium transition ${
                activeTab === "student" ? "bg-emerald-500 text-slate-950" : "text-slate-300"
              }`}
            >
              Giao diện Sinh viên
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("ta")}
              className={`rounded-md px-3 py-1.5 font-medium transition ${
                activeTab === "ta" ? "bg-emerald-500 text-slate-950" : "text-slate-300"
              }`}
            >
              Hàng chờ duyệt TA ({publishState.pendingCount} chờ)
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-8">
        {activeTab === "student" ? (
          <div className="grid gap-6 lg:grid-cols-12">
            <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-6 lg:col-span-5">
              <div className="flex items-center justify-between">
                <span className="rounded bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-400">
                  Đang mở nhận bài
                </span>
                <span className="text-xs text-slate-400">Giới hạn: C++17 · 1.0s · 256 MB</span>
              </div>
              <h2 className="text-xl font-semibold">Lab 01 — Sắp xếp mảng (Merge Sort)</h2>
              <p className="text-sm text-slate-300">
                Cho mảng gồm n số nguyên, hãy sắp xếp mảng theo thứ tự không giảm. Bài nộp cuối cùng
                trước hạn sẽ là <strong>bài được tính điểm</strong> (FAQ-02).
              </p>

              <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-4">
                <h3 className="text-sm font-semibold text-amber-300">
                  Ràng buộc bắt buộc & Mức trừ (FAQ-06)
                </h3>
                <ul className="space-y-1.5 text-xs text-slate-200">
                  <li>
                    <strong>C1 (-3.0 điểm):</strong> Do not call a library sort function:{" "}
                    <code>std::sort</code>, <code>std::stable_sort</code>, <code>qsort</code>.
                  </li>
                  <li>
                    <strong>C2 (-4.0 điểm):</strong> Sort with a merge sort you wrote yourself.
                  </li>
                </ul>
              </div>

              <div className="rounded-lg border border-sky-500/30 bg-sky-500/5 p-4 text-xs text-slate-300">
                <p className="font-semibold text-sky-300">Thông báo soát tự động (FAQ-06):</p>
                <ul className="mt-1 list-disc space-y-1 pl-4">
                  <li>Code Accepted sẽ được soát bằng luật cứng AST và mô hình ngôn ngữ.</li>
                  <li>Mô hình chỉ nhận đề, ràng buộc và code đã xóa comment, họ tên, MSSV.</li>
                  <li>Mô hình không quyết mức điểm; trợ giảng (TA) duyệt trước khi công bố.</li>
                </ul>
              </div>
            </section>

            <section className="space-y-4 rounded-xl border border-slate-800 bg-slate-900 p-6 lg:col-span-7">
              <div className="flex items-center justify-between">
                <label htmlFor="cpp-editor" className="text-sm font-semibold">
                  Mã nguồn C++17 (<code>g++ -std=c++17 -O2</code>)
                </label>
                <span
                  className={`text-xs font-mono ${
                    exceedsSize ? "text-rose-400 font-bold" : "text-slate-400"
                  }`}
                >
                  {(codeBytes / 1024).toFixed(2)} / 64.00 KB
                </span>
              </div>

              <textarea
                id="cpp-editor"
                value={sourceCode}
                onChange={(e) => setSourceCode(e.target.value)}
                rows={14}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-4 font-mono text-sm text-slate-100 focus:border-emerald-500 focus:outline-none"
              />

              <div className="flex items-center justify-between">
                <span className="text-xs text-slate-400">
                  Kèm tự động <code>Idempotency-Key</code> chống nộp đúp (D1)
                </span>
                <button
                  type="button"
                  disabled={exceedsSize || codeBytes === 0}
                  className="rounded-lg bg-emerald-500 px-5 py-2 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Nộp bài chấm ngay
                </button>
              </div>
            </section>
          </div>
        ) : (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900 p-5">
              <div>
                <h2 className="text-lg font-semibold">Hàng chờ duyệt theo nhóm (Mục 2.5)</h2>
                <p className="text-xs text-slate-400">
                  Tỉ lệ TA bác đề xuất mô hình:{" "}
                  <strong>
                    {rejectionRate === null
                      ? "Chưa có mẫu"
                      : `${(rejectionRate * 100).toFixed(0)}%`}
                  </strong>{" "}
                  · Còn <strong>{publishState.pendingCount}</strong> mục cần quyết trước khi
                  Publish.
                </p>
              </div>

              <button
                type="button"
                disabled={!publishState.allowed}
                onClick={() => setPublished(true)}
                className="flex items-center gap-2 rounded-lg bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
              >
                <CheckCircle2 className="h-4 w-4" />
                {published ? "Đã công bố điểm (Idempotent)" : "Publish điểm cả Lab (FAQ-12)"}
              </button>
            </div>

            {/* Group 1: Hard Rule Violations (Batch Approve Allowed) */}
            <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-rose-300">
                  1. Luật cứng AST: Vi phạm danh sách cấm ({grouped.hardRuleViolations.length})
                </h3>
                <button
                  type="button"
                  onClick={batchApproveHardRules}
                  className="rounded bg-slate-800 px-3 py-1 text-xs font-medium text-emerald-300 hover:bg-slate-700"
                >
                  Duyệt cả nhóm luật cứng
                </button>
              </div>
              {grouped.hardRuleViolations.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950 p-3 text-xs"
                >
                  <div>
                    <span className="font-semibold">{item.studentAnonLabel}</span> ·{" "}
                    <span className="text-rose-400">
                      {item.constraintCode} (-{item.deduction}đ)
                    </span>
                    <pre className="mt-1 rounded bg-slate-900 px-2 py-1 font-mono text-amber-200">
                      Dòng {item.evidence[0]?.line}: {item.evidence[0]?.text}
                    </pre>
                  </div>
                  <span className="text-slate-400">Trạng thái: {item.taDecision}</span>
                </div>
              ))}
            </section>

            {/* Group 2: LLM Semantic Violations (NO Approve All button!) */}
            <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <div className="mb-3 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-amber-300">
                  2. Mô hình LLM: Đề xuất vi phạm ngữ nghĩa ({grouped.llmViolations.length})
                </h3>
                <span className="flex items-center gap-1 text-xs text-slate-400">
                  <ShieldAlert className="h-3.5 w-3.5 text-amber-400" />
                  Không có &ldquo;Duyệt tất cả&rdquo; — bắt buộc xem từng bằng chứng
                </span>
              </div>
              {grouped.llmViolations.map((item) => (
                <div
                  key={item.id}
                  className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-4 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="font-semibold">{item.studentAnonLabel}</span> ·{" "}
                      <span className="text-amber-400">
                        {item.constraintCode} (-{item.deduction}đ)
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => decideItem(item.id, "APPROVED_VIOLATION")}
                        className="rounded bg-rose-500/20 px-3 py-1 font-medium text-rose-300 hover:bg-rose-500/30"
                      >
                        Xác nhận trừ
                      </button>
                      <button
                        type="button"
                        onClick={() => decideItem(item.id, "REJECTED")}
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
                </div>
              ))}
            </section>

            {/* Group 3: Unsure Items (Mandatory explicit Pass or Violation + line) */}
            <section className="rounded-xl border border-amber-500/30 bg-slate-900 p-5">
              <div className="mb-3 flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-400" />
                <h3 className="text-sm font-semibold text-amber-200">
                  3. Cần TA quyết định thủ công — Unsure ({grouped.unsureItems.length}) (FAQ-09)
                </h3>
              </div>
              {grouped.unsureItems.map((item) => {
                const lineVal = unsureLineInput[item.id] ?? "";
                return (
                  <div
                    key={item.id}
                    className="space-y-2 rounded-lg border border-slate-800 bg-slate-950 p-4 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold">{item.studentAnonLabel}</span> ·{" "}
                        <span className="rounded bg-amber-500/20 px-2 py-0.5 text-amber-300">
                          Nguyên nhân: {item.unsureReason}
                        </span>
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
                          disabled={!lineVal}
                          onClick={() => decideItem(item.id, "APPROVED_VIOLATION")}
                          className="rounded bg-rose-500/20 px-3 py-1 font-medium text-rose-300 disabled:opacity-40"
                        >
                          Kết luận Vi phạm
                        </button>
                        <button
                          type="button"
                          onClick={() => decideItem(item.id, "APPROVED_PASS")}
                          className="rounded bg-emerald-500/20 px-3 py-1 font-medium text-emerald-300"
                        >
                          Kết luận Đạt (Pass)
                        </button>
                      </div>
                    </div>
                    <p className="text-slate-300">{item.reason}</p>
                  </div>
                );
              })}
            </section>

            {/* Group 4: 10% Random Pass Sample */}
            <section className="rounded-xl border border-slate-800 bg-slate-900 p-5">
              <h3 className="mb-3 text-sm font-semibold text-emerald-300">
                4. Mẫu kiểm toán 10% bài Pass ({grouped.sampledPasses.length}) (FAQ-10)
              </h3>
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
                    onClick={() => decideItem(item.id, "APPROVED_PASS")}
                    className="rounded bg-emerald-500/20 px-3 py-1 font-medium text-emerald-300"
                  >
                    Xác nhận Pass ({item.taDecision})
                  </button>
                </div>
              ))}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
