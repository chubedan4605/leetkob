import type { VersionResponse } from "@leetkob/contracts";

export interface AuthClassSummary {
  id: string;
  code: string;
  name: string;
  role: "ADMIN" | "TA" | "STUDENT";
}

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  studentCode: string | null;
  globalRole: "ADMIN" | "USER";
  role: "ADMIN" | "TA" | "STUDENT";
  classes: AuthClassSummary[];
}

export interface ProblemDetailsErrorBody {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  code?: string;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

const TOKEN_STORAGE_KEY = "leetkob_access_token";

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted contexts
  }
}

export function getApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL as string | undefined;
  return (configured && configured.trim().length > 0 ? configured : "/api/v1").replace(/\/$/, "");
}

export async function apiRequest<T>(
  path: string,
  opts: {
    method?: string;
    body?: unknown;
    token?: string | null;
    headers?: Record<string, string>;
  } = {},
): Promise<T> {
  const token = opts.token !== undefined ? opts.token : getStoredToken();
  const headers: Record<string, string> = {
    ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...opts.headers,
  };

  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    method: opts.method ?? "GET",
    headers,
    ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
  });

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    let code: string | undefined;
    try {
      const problem = (await res.json()) as ProblemDetailsErrorBody;
      detail = problem.detail ?? problem.title ?? detail;
      code = problem.code;
    } catch {
      // Non-JSON error body
    }
    throw new ApiError(res.status, detail, code);
  }

  return (await res.json()) as T;
}

export async function loginApi(
  email: string,
  password: string,
): Promise<{ accessToken: string; user: AuthUser }> {
  return apiRequest<{ accessToken: string; user: AuthUser }>("/auth/login", {
    method: "POST",
    body: { email, password },
    token: null,
  });
}

export async function fetchMeApi(token: string): Promise<{ user: AuthUser }> {
  return apiRequest<{ user: AuthUser }>("/auth/me", { token });
}

export interface LabTestCaseDto {
  testCaseId?: string;
  orderIndex?: number;
  input: string;
  expectedOutput: string;
  isSample: boolean;
}

export interface LabConstraintDto {
  id?: string;
  code: string;
  type?: "FORBIDDEN_LIST" | "SEMANTIC";
  description: string;
  deduction: number;
}

export interface LabDto {
  id: string;
  classId: string;
  title: string;
  statementMd: string;
  opensAt: string;
  dueAt: string;
  publishedAt: string | null;
  cpuTimeLimitSeconds: number;
  memoryLimitMb: number;
  maxCostUsd: number;
  spentCostUsd: number;
  totalTestCases: number;
  testCases: LabTestCaseDto[];
  constraints: LabConstraintDto[];
}

export interface CreateLabRequest {
  classId: string;
  title: string;
  statementMd: string;
  opensAt?: string;
  dueAt: string;
  cpuTimeLimitSeconds: number;
  memoryLimitMb: number;
  /** Per-lab model cost cap in USD (G4); omitted -> API default 1.0. */
  maxCostUsd?: number;
  testCases: Array<{ input: string; expectedOutput: string; isSample: boolean }>;
  constraints: Array<{ code: string; description: string; deduction: number }>;
}

/** GET /api/v1/classes: classes the caller may access (all classes for ADMIN). No member list. */
export async function listClassesApi(): Promise<{ classes: AuthClassSummary[] }> {
  return apiRequest<{ classes: AuthClassSummary[] }>("/classes");
}

export async function listLabsApi(): Promise<{ labs: LabDto[] }> {
  return apiRequest<{ labs: LabDto[] }>("/labs");
}

export async function createLabApi(payload: CreateLabRequest): Promise<{ lab: LabDto }> {
  return apiRequest<{ lab: LabDto }>("/labs", { method: "POST", body: payload });
}

export async function closeLabApi(labId: string): Promise<{ lab: LabDto }> {
  return apiRequest<{ lab: LabDto }>(`/labs/${labId}/close`, { method: "POST" });
}

export async function fetchVersionApi(): Promise<VersionResponse | null> {
  try {
    const res = await fetch(`${getApiBaseUrl()}/version`, { method: "GET" });
    if (!res.ok) return null;
    return (await res.json()) as VersionResponse;
  } catch {
    return null;
  }
}

export interface SubmissionTestResultDto {
  orderIndex: number;
  verdict: "AC" | "WA" | "TLE" | "MLE" | "RE" | "CE";
  cpuTimeMs: number;
  memoryKb: number;
}

export interface AppealDto {
  id: string;
  findingId: string;
  labId?: string;
  submissionId?: string;
  studentId?: string;
  studentEmail?: string | null;
  studentName?: string | null;
  constraintCode: string;
  constraintText?: string;
  deduction?: number;
  evidence?: Array<{ line: number; text: string }>;
  studentReason: string;
  status: "PENDING" | "ACCEPTED" | "REJECTED";
  taResponse: string | null;
  resolvedById: string | null;
  resolvedByName: string | null;
  createdAt: string;
  resolvedAt: string | null;
  currentFinalScore?: number | null;
}

export interface PublishedDeductionDto {
  findingId: string;
  constraintCode: string;
  constraintText: string;
  deduction: number;
  evidence: Array<{ line: number; text: string }>;
  appeal: AppealDto | null;
}

export interface GradeAuditEntryDto {
  id: string;
  action: string;
  actorId: string;
  actorName: string | null;
  reason: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  createdAt: string;
}

export interface StudentSubmissionDto {
  submissionId: string;
  labId: string;
  studentId: string;
  status: "PENDING" | "RUNNING" | "AC" | "WA" | "TLE" | "MLE" | "RE" | "CE";
  compileMessage: string | null;
  isCounted: boolean;
  codeByteLength: number;
  receivedAt: string;
  judgedAt: string | null;
  passedTests: number;
  totalTests: number;
  testResults?: SubmissionTestResultDto[];
  finalScore?: number;
  totalDeduction?: number;
  isManualOverride?: boolean;
  overrideReason?: string | null;
  publishedDeductions?: PublishedDeductionDto[];
  appeals?: AppealDto[];
  gradeAuditHistory?: GradeAuditEntryDto[];
}

export interface SubmissionVerdictEventDto {
  submissionId: string;
  overallVerdict: StudentSubmissionDto["status"];
  compileMessage: string | null;
  passedTests: number;
  totalTests: number;
  judgedAt: string | null;
  testResults: SubmissionTestResultDto[];
}

/**
 * Streams real-time judge verdict updates using fetch() + Authorization Bearer header
 * (NEVER passes JWT in URL query params — PA5-T05 & Log Hygiene).
 */
export async function subscribeSubmissionVerdictStream(
  submissionId: string,
  onEvent: (event: SubmissionVerdictEventDto) => void,
  signal: AbortSignal,
): Promise<void> {
  const token = getStoredToken();
  const res = await fetch(`${getApiBaseUrl()}/submissions/${submissionId}/events`, {
    method: "GET",
    headers: {
      Accept: "text/event-stream",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    signal,
  });

  if (!res.ok || !res.body) {
    return;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split("\n\n");
      buffer = frames.pop() ?? "";

      for (const frame of frames) {
        const lines = frame.split("\n");
        let eventName = "";
        let dataStr = "";
        for (const line of lines) {
          if (line.startsWith("event:")) {
            eventName = line.slice("event:".length).trim();
          } else if (line.startsWith("data:")) {
            dataStr += line.slice("data:".length).trim();
          }
        }
        if (eventName === "verdict" && dataStr) {
          try {
            onEvent(JSON.parse(dataStr) as SubmissionVerdictEventDto);
          } catch {
            // Ignore malformed SSE frame
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

export async function listLabSubmissionsApi(
  labId: string,
): Promise<{ labId: string; published: boolean; submissions: StudentSubmissionDto[] }> {
  return apiRequest<{ labId: string; published: boolean; submissions: StudentSubmissionDto[] }>(
    `/labs/${labId}/submissions`,
  );
}

export async function submitSolutionApi(
  labId: string,
  sourceCode: string,
  idempotencyKey: string,
): Promise<{ submissionId: string; status: string; idempotentReplay: boolean }> {
  return apiRequest<{ submissionId: string; status: string; idempotentReplay: boolean }>(
    `/labs/${labId}/submissions`,
    {
      method: "POST",
      headers: { "Idempotency-Key": idempotencyKey },
      body: { sourceCode, language: "cpp17" },
    },
  );
}

export interface ReviewQueueFindingDto {
  id: string;
  labId: string;
  submissionId: string;
  studentId: string;
  constraintId: string;
  constraintCode?: string;
  constraintText?: string;
  deduction?: number;
  sourceCode?: string;
  source: "HARD_RULE" | "LLM";
  verdict: "pass" | "violation" | "unsure";
  unsureReason?:
    | "MODEL_RETURNED_UNSURE"
    | "INVALID_SCHEMA"
    | "EVIDENCE_LINE_MISMATCH"
    | "TIMEOUT"
    | "COST_BUDGET_EXCEEDED"
    | "MODEL_OFF"
    | "PROVIDER_ERROR";
  evidence: Array<{ line: number; text: string }>;
  reason: string;
  model: string;
  promptVersion: string;
  isSampledPass: boolean;
  taDecision: "PENDING" | "APPROVED_VIOLATION" | "APPROVED_PASS" | "REJECTED";
  createdAt: string;
}

export async function getReviewQueueApi(labId: string): Promise<{
  labId: string;
  total: number;
  pendingCount: number;
  items: ReviewQueueFindingDto[];
}> {
  return apiRequest(`/labs/${labId}/review-queue`);
}

export async function decideFindingApi(
  findingId: string,
  payload: {
    decision: "APPROVED_VIOLATION" | "APPROVED_PASS" | "REJECTED";
    evidenceLine?: number;
  },
): Promise<{ finding: ReviewQueueFindingDto }> {
  return apiRequest(`/findings/${findingId}/decision`, {
    method: "POST",
    body: payload,
  });
}

export async function publishLabApi(labId: string): Promise<{
  labId: string;
  publishedAt: string;
  gradedCount?: number;
  idempotentReplay: boolean;
}> {
  return apiRequest(`/labs/${labId}/publish`, { method: "POST" });
}

export async function createAppealApi(
  submissionId: string,
  payload: { constraintCode: string; reason: string },
): Promise<{ appeal: AppealDto }> {
  return apiRequest(`/submissions/${submissionId}/appeals`, {
    method: "POST",
    body: payload,
  });
}

export async function listLabAppealsApi(labId: string): Promise<{
  labId: string;
  total: number;
  pendingCount: number;
  appeals: AppealDto[];
}> {
  return apiRequest(`/labs/${labId}/appeals`);
}

export async function resolveAppealApi(
  appealId: string,
  payload: { decision: "ACCEPTED" | "REJECTED"; reason: string },
): Promise<{
  appeal: AppealDto;
  grade: {
    submissionId: string;
    finalScore: number;
    isManualOverride: boolean;
    overrideReason: string | null;
    updatedAt: string;
  } | null;
  oldScore: number | null;
  newScore: number | null;
}> {
  return apiRequest(`/appeals/${appealId}/resolve`, {
    method: "POST",
    body: payload,
  });
}

export async function overrideSubmissionGradeApi(
  labId: string,
  submissionId: string,
  payload: { finalScore: number; reason: string },
): Promise<{
  grade: {
    submissionId: string;
    finalScore: number;
    isManualOverride: boolean;
    overrideReason: string | null;
    updatedAt: string;
  };
  oldScore: number | null;
}> {
  return apiRequest(`/labs/${labId}/submissions/${submissionId}/grade-override`, {
    method: "POST",
    body: payload,
  });
}
