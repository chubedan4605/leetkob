import type { PrismaClient } from "@prisma/client";
import type { UserRole } from "@leetkob/contracts";

export interface UserClassMembershipRecord {
  classId: string;
  classCode: string;
  className: string;
  role: "TA" | "STUDENT";
}

export interface UserAccountRecord {
  id: string;
  email: string;
  passwordHash: string;
  fullName: string;
  studentCode: string | null;
  globalRole: "ADMIN" | "USER";
  memberships: UserClassMembershipRecord[];
}

export interface ClassSummaryRecord {
  id: string;
  code: string;
  name: string;
  role: UserRole;
}

export interface AuthRepository {
  findUserByEmail(email: string): Promise<UserAccountRecord | null>;
  findUserById(userId: string): Promise<UserAccountRecord | null>;
  listClassesForUser(userId: string, globalRole: "ADMIN" | "USER"): Promise<ClassSummaryRecord[]>;
}

export function derivePrimaryUserRole(user: UserAccountRecord): UserRole {
  if (user.globalRole === "ADMIN") {
    return "ADMIN";
  }
  if (user.memberships.some((m) => m.role === "TA")) {
    return "TA";
  }
  return "STUDENT";
}

export class InMemoryAuthRepository implements AuthRepository {
  public readonly users = new Map<string, UserAccountRecord>();
  public readonly classes = new Map<string, { id: string; code: string; name: string }>();

  seedClass(cls: { id: string; code: string; name: string }): void {
    this.classes.set(cls.id, cls);
  }

  seedUser(user: UserAccountRecord): void {
    this.users.set(user.id, user);
  }

  async findUserByEmail(email: string): Promise<UserAccountRecord | null> {
    const normalized = email.trim().toLowerCase();
    for (const user of this.users.values()) {
      if (user.email.toLowerCase() === normalized) {
        return user;
      }
    }
    return null;
  }

  async findUserById(userId: string): Promise<UserAccountRecord | null> {
    return this.users.get(userId) ?? null;
  }

  async listClassesForUser(
    userId: string,
    globalRole: "ADMIN" | "USER",
  ): Promise<ClassSummaryRecord[]> {
    if (globalRole === "ADMIN") {
      return [...this.classes.values()].map((cls) => ({
        id: cls.id,
        code: cls.code,
        name: cls.name,
        role: "ADMIN" as const,
      }));
    }
    const user = this.users.get(userId);
    if (!user) {
      return [];
    }
    return user.memberships.map((m) => ({
      id: m.classId,
      code: m.classCode,
      name: m.className,
      role: m.role,
    }));
  }
}

export class PrismaAuthRepository implements AuthRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findUserByEmail(email: string): Promise<UserAccountRecord | null> {
    const user = await this.prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      include: {
        memberships: {
          include: { classroom: true },
        },
      },
    });
    if (!user) return null;
    return {
      id: user.id,
      email: user.email,
      passwordHash: user.passwordHash,
      fullName: user.fullName,
      studentCode: user.studentCode,
      globalRole: user.globalRole,
      memberships: user.memberships.map((m) => ({
        classId: m.classId,
        classCode: m.classroom.code,
        className: m.classroom.name,
        role: m.role,
      })),
    };
  }

  async findUserById(userId: string): Promise<UserAccountRecord | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        memberships: {
          include: { classroom: true },
        },
      },
    });
    if (!user) return null;
    return {
      id: user.id,
      email: user.email,
      passwordHash: user.passwordHash,
      fullName: user.fullName,
      studentCode: user.studentCode,
      globalRole: user.globalRole,
      memberships: user.memberships.map((m) => ({
        classId: m.classId,
        classCode: m.classroom.code,
        className: m.classroom.name,
        role: m.role,
      })),
    };
  }

  async listClassesForUser(
    userId: string,
    globalRole: "ADMIN" | "USER",
  ): Promise<ClassSummaryRecord[]> {
    if (globalRole === "ADMIN") {
      const all = await this.prisma.class.findMany({ orderBy: { code: "asc" } });
      return all.map((c) => ({ id: c.id, code: c.code, name: c.name, role: "ADMIN" as const }));
    }
    const memberships = await this.prisma.classMember.findMany({
      where: { userId },
      include: { classroom: true },
      orderBy: { classroom: { code: "asc" } },
    });
    return memberships.map((m) => ({
      id: m.classId,
      code: m.classroom.code,
      name: m.classroom.name,
      role: m.role,
    }));
  }
}
