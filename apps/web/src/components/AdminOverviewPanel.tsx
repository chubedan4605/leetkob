import { useEffect, useState } from "react";
import { ApiError, listClassesApi, type AuthClassSummary, type LabDto } from "../lib/api.js";
import { groupLabsByClass } from "../role-screens.js";

interface AdminOverviewPanelProps {
  labs: LabDto[];
  onOpenLab: (labId: string) => void;
}

function labStatus(lab: LabDto): string {
  if (lab.publishedAt) return "Đã công bố";
  return Date.now() > new Date(lab.dueAt).getTime() ? "Hết hạn nộp" : "Đang mở";
}

/**
 * Read-only ADMIN screen (FAQ-01): every class from GET /api/v1/classes and its labs from
 * GET /api/v1/labs. Class members are not listed: no API endpoint returns them yet.
 */
export function AdminOverviewPanel({ labs, onOpenLab }: AdminOverviewPanelProps) {
  const [classes, setClasses] = useState<AuthClassSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    listClassesApi()
      .then((res) => {
        if (!cancelled) setClasses(res.classes);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof ApiError ? err.message : "Không tải được danh sách lớp.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold tracking-tight">Quản trị: lớp học và bài lab</h1>
        <p className="mt-1 text-xs text-[var(--text-secondary)]">
          Màn hình chỉ đọc của ADMIN. Duyệt đề xuất và Publish điểm là việc của TA phụ trách lớp.
        </p>
      </div>

      <div className="rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
        Danh sách thành viên lớp (TA, sinh viên) chưa hiển thị được: API hiện chưa có endpoint đọc
        thành viên lớp; tài khoản và thành viên được tạo từ seed.
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-[var(--radius-sm)] border border-[var(--verdict-wa)] bg-[var(--verdict-wa-bg)] px-3.5 py-2.5 text-xs text-[var(--verdict-wa)]"
        >
          {error}
        </div>
      )}

      {classes === null && !error && (
        <p className="text-xs text-[var(--text-secondary)]">Đang tải danh sách lớp...</p>
      )}

      {classes !== null && classes.length === 0 && (
        <p className="text-xs text-[var(--text-secondary)]">Chưa có lớp nào.</p>
      )}

      {classes !== null &&
        groupLabsByClass(classes, labs).map(({ cls, labs: classLabs }) => (
          <section key={cls.id} className="oj-panel overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-inset)] px-4 py-3">
              <h2 className="text-sm font-semibold">
                <span className="font-mono-code">{cls.code}</span> — {cls.name}
              </h2>
              <span className="font-mono-code text-[11px] text-[var(--text-secondary)] tabular-nums">
                {classLabs.length} lab
              </span>
            </div>
            {classLabs.length === 0 ? (
              <p className="px-4 py-4 text-xs text-[var(--text-secondary)]">Lớp chưa có bài lab.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                      <th className="px-4 py-2.5 font-medium">Bài lab</th>
                      <th className="px-4 py-2.5 font-medium">Hạn nộp</th>
                      <th className="px-4 py-2.5 font-medium">Trạng thái</th>
                      <th className="px-4 py-2.5 font-medium">Test / Ràng buộc</th>
                      <th className="px-4 py-2.5 font-medium">Chi phí mô hình (USD)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {classLabs.map((lab) => (
                      <tr key={lab.id}>
                        <td className="px-4 py-2.5">
                          <button
                            type="button"
                            onClick={() => onOpenLab(lab.id)}
                            className="text-left font-semibold text-[var(--text-primary)] hover:text-[var(--accent)]"
                          >
                            {lab.title}
                          </button>
                        </td>
                        <td className="font-mono-code px-4 py-2.5 tabular-nums">
                          {new Date(lab.dueAt).toLocaleString("vi-VN")}
                        </td>
                        <td className="px-4 py-2.5">{labStatus(lab)}</td>
                        <td className="font-mono-code px-4 py-2.5 tabular-nums">
                          {lab.totalTestCases} / {lab.constraints.length}
                        </td>
                        <td className="font-mono-code px-4 py-2.5 tabular-nums">
                          {lab.spentCostUsd.toFixed(4)} / {lab.maxCostUsd.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ))}
    </div>
  );
}

/** Read-only lab details for ADMIN, shown instead of the TA review queue / Publish panel. */
export function AdminLabReadOnly({ lab }: { lab: LabDto }) {
  return (
    <div className="oj-panel space-y-4 p-5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold tracking-tight">{lab.title}</h2>
        <span className="text-[var(--text-secondary)]">{labStatus(lab)}</span>
      </div>
      <p className="text-[var(--text-secondary)]">
        ADMIN chỉ xem cấu hình lab. Hàng chờ duyệt và Publish thuộc TA phụ trách lớp.
      </p>
      <dl className="font-mono-code grid grid-cols-2 gap-2 tabular-nums sm:grid-cols-4">
        <div>
          <dt className="text-[var(--text-muted)]">Hạn nộp</dt>
          <dd>{new Date(lab.dueAt).toLocaleString("vi-VN")}</dd>
        </div>
        <div>
          <dt className="text-[var(--text-muted)]">Giới hạn</dt>
          <dd>
            {lab.cpuTimeLimitSeconds}s / {lab.memoryLimitMb} MB
          </dd>
        </div>
        <div>
          <dt className="text-[var(--text-muted)]">Số test</dt>
          <dd>{lab.totalTestCases}</dd>
        </div>
        <div>
          <dt className="text-[var(--text-muted)]">Chi phí mô hình (USD)</dt>
          <dd>
            {lab.spentCostUsd.toFixed(4)} / {lab.maxCostUsd.toFixed(2)}
          </dd>
        </div>
      </dl>
      <ul className="divide-y divide-[var(--border-subtle)] rounded-[var(--radius-sm)] border border-[var(--border-subtle)]">
        {lab.constraints.map((c) => (
          <li key={c.code} className="flex items-start justify-between gap-3 px-3 py-2">
            <span>
              <strong className="font-mono-code">{c.code}</strong> {c.description}
            </span>
            <span className="font-mono-code shrink-0 tabular-nums">-{c.deduction}đ</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
