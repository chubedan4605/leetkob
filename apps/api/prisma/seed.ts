import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/modules/auth/auth.crypto.js";
import { DEMO_ACCOUNTS, DEMO_CLASSES } from "../src/modules/auth/test-accounts.js";

/**
 * Idempotent PA#3 seed script: creates 2 classes and 5 synthetic test accounts ONLY.
 * Intentionally does NOT create any labs so Criterion 1 creates `sort-merge` via UI/API.
 */
async function main(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    for (const cls of Object.values(DEMO_CLASSES)) {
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

    for (const acc of DEMO_ACCOUNTS) {
      const passwordHash = hashPassword(acc.password);
      await prisma.user.upsert({
        where: { email: acc.email },
        update: {
          fullName: acc.fullName,
          globalRole: acc.globalRole,
          studentCode: acc.studentCode,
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
      `[leetkob-seed] Seeded ${Object.keys(DEMO_CLASSES).length} classes and ${DEMO_ACCOUNTS.length} test accounts (no labs seeded).`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

void main();
