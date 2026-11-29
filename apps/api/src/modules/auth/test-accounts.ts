import { hashPassword } from "./auth.crypto.js";
import type { InMemoryAuthRepository } from "./auth.repository.js";
import type { InMemorySubmissionsRepository } from "../submissions/submissions.repository.js";

/**
 * Synthetic PA#3 Test Accounts (Rubric "What you hand in" item 4):
 * - 1 Admin
 * - 2 TAs in 2 different classes (CS101-A, CS101-B)
 * - 2 Students in the first TA's class (CS101-A)
 * Holds ZERO real personal data.
 * NOTE: Intentionally does NOT seed any Lab so Criterion 1 creates labs through UI/API!
 */
export const DEMO_CLASSES = {
  CLASS_A: {
    id: "11111111-1111-4111-8111-111111111101",
    code: "CS101-A",
    name: "Intro to C++ — Class A",
    inviteCode: "JOIN-CS101-A",
  },
  CLASS_B: {
    id: "11111111-1111-4111-8111-111111111102",
    code: "CS101-B",
    name: "Intro to C++ — Class B",
    inviteCode: "JOIN-CS101-B",
  },
} as const;

export const DEMO_ACCOUNTS = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    email: "admin@leetkob.test",
    password: "AdminPassword123!",
    fullName: "Demo Admin",
    studentCode: null,
    globalRole: "ADMIN" as const,
    memberships: [] as Array<{ classId: string; role: "TA" | "STUDENT" }>,
  },
  {
    id: "00000000-0000-4000-8000-000000000002",
    email: "ta1@leetkob.test",
    password: "TaOnePassword123!",
    fullName: "Demo TA Class A",
    studentCode: null,
    globalRole: "USER" as const,
    memberships: [{ classId: DEMO_CLASSES.CLASS_A.id, role: "TA" as const }],
  },
  {
    id: "00000000-0000-4000-8000-000000000003",
    email: "ta2@leetkob.test",
    password: "TaTwoPassword123!",
    fullName: "Demo TA Class B",
    studentCode: null,
    globalRole: "USER" as const,
    memberships: [{ classId: DEMO_CLASSES.CLASS_B.id, role: "TA" as const }],
  },
  {
    id: "00000000-0000-4000-8000-000000000004",
    email: "student1@leetkob.test",
    password: "StudentOne123!",
    fullName: "Demo Student One",
    studentCode: "DEMO0001",
    globalRole: "USER" as const,
    memberships: [{ classId: DEMO_CLASSES.CLASS_A.id, role: "STUDENT" as const }],
  },
  {
    id: "00000000-0000-4000-8000-000000000005",
    email: "student2@leetkob.test",
    password: "StudentTwo123!",
    fullName: "Demo Student Two",
    studentCode: "DEMO0002",
    globalRole: "USER" as const,
    memberships: [{ classId: DEMO_CLASSES.CLASS_A.id, role: "STUDENT" as const }],
  },
] as const;

export function seedInMemoryDemoAccounts(
  authRepo: InMemoryAuthRepository,
  subRepo?: InMemorySubmissionsRepository,
): void {
  const classLookup = new Map<string, { code: string; name: string }>();
  for (const cls of Object.values(DEMO_CLASSES)) {
    authRepo.seedClass({ id: cls.id, code: cls.code, name: cls.name });
    classLookup.set(cls.id, { code: cls.code, name: cls.name });
  }

  for (const acc of DEMO_ACCOUNTS) {
    authRepo.seedUser({
      id: acc.id,
      email: acc.email,
      passwordHash: hashPassword(acc.password),
      fullName: acc.fullName,
      studentCode: acc.studentCode,
      globalRole: acc.globalRole,
      memberships: acc.memberships.map((m) => {
        const cls = classLookup.get(m.classId)!;
        return {
          classId: m.classId,
          classCode: cls.code,
          className: cls.name,
          role: m.role,
        };
      }),
    });

    if (subRepo) {
      for (const m of acc.memberships) {
        subRepo.seedMember(m.classId, acc.id, m.role);
      }
    }
  }
}
