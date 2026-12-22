import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/modules/auth/auth.crypto.js";
import {
  buildLoadTestAccounts,
  DEFAULT_LOAD_SEED_PASSWORD,
  DEMO_ACCOUNTS,
  DEMO_CLASSES,
  LOAD_TEST_CLASS,
  resolveSeedPassword,
  type SeedAccountSpec,
} from "../src/modules/auth/test-accounts.js";

/**
 * Idempotent PA#5 seed script:
 * - Preserves the 2 walkthrough classes (`CS101-A`, `CS101-B`) and 5 demo accounts.
 * - Upserts `CS101-LOAD` with 1 TA (`ta-load@leetkob.test`) and 80 distinct student accounts
 *   (`loadstudent01..loadstudent80@leetkob.test`) for PA#5 Criterion 4 load testing.
 * - Reads `MARKING_SEED_PASSWORD` when set so marking deployments use non-default passwords
 *   matching `ACCESS.md` (with safe dev fallbacks).
 * - Intentionally does NOT seed any labs.
 */
async function main(): Promise<void> {
  const prisma = new PrismaClient();
  const hasMarkingOverride = Boolean(process.env.MARKING_SEED_PASSWORD?.trim());

  try {
    const allClasses = [...Object.values(DEMO_CLASSES), LOAD_TEST_CLASS];
    for (const cls of allClasses) {
      await prisma.class.upsert({
        where: { id: cls.id },
        update: { code: cls.code, name: cls.name, inviteCode: cls.inviteCode },
        create: {
          id: cls.id,
          code: cls.code,
          name: cls.name,
          inviteCode: cls.inviteCode,
        },
      });
    }

    const demoSpecs: SeedAccountSpec[] = DEMO_ACCOUNTS.map((acc) => ({
      id: acc.id,
      email: acc.email,
      password: resolveSeedPassword(acc.password),
      fullName: acc.fullName,
      studentCode: acc.studentCode,
      globalRole: acc.globalRole,
      memberships: acc.memberships.map((m) => ({ classId: m.classId, role: m.role })),
    }));
    const loadSpecs = buildLoadTestAccounts(resolveSeedPassword(DEFAULT_LOAD_SEED_PASSWORD));
    const allAccounts = [...demoSpecs, ...loadSpecs];

    // Precompute shared hash once if all load accounts share the exact same password
    const hashCache = new Map<string, string>();
    const getHash = (pw: string): string => {
      let cached = hashCache.get(pw);
      if (!cached) {
        cached = hashPassword(pw);
        hashCache.set(pw, cached);
      }
      return cached;
    };

    for (const acc of allAccounts) {
      const passwordHash = getHash(acc.password);
      await prisma.user.upsert({
        where: { email: acc.email },
        update: {
          fullName: acc.fullName,
          globalRole: acc.globalRole,
          studentCode: acc.studentCode,
          ...(hasMarkingOverride ? { passwordHash } : {}),
        },
        create: {
          id: acc.id,
          email: acc.email,
          passwordHash,
          fullName: acc.fullName,
          studentCode: acc.studentCode,
          globalRole: acc.globalRole,
        },
      });

      for (const m of acc.memberships) {
        await prisma.classMember.upsert({
          where: { classId_userId: { classId: m.classId, userId: acc.id } },
          update: { role: m.role },
          create: {
            classId: m.classId,
            userId: acc.id,
            role: m.role,
          },
        });
      }
    }

    console.log(
      `[leetkob-seed] Seeded ${allClasses.length} classes and ${allAccounts.length} accounts (5 demo + 1 load TA + 80 load students; no labs seeded).`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

void main();
