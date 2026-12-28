import type { AuthClassSummary, AuthUser, LabDto } from "./lib/api.js";

type Role = AuthUser["role"];

/**
 * Which screens a role gets (FAQ-01, "each role sees only its own screens").
 * The review queue and Publish are class-TA only on the API (403 for ADMIN), so ADMIN never gets them.
 */
export function roleScreens(role: Role): {
  adminOverview: boolean;
  reviewQueue: boolean;
  createLab: boolean;
  studentWorkspace: boolean;
} {
  return {
    adminOverview: role === "ADMIN",
    reviewQueue: role === "TA",
    createLab: role === "TA" || role === "ADMIN",
    studentWorkspace: role === "STUDENT",
  };
}

export function initialViewForRole(role: Role): "admin" | "problems" {
  return role === "ADMIN" ? "admin" : "problems";
}

export interface ClassWithLabs {
  cls: AuthClassSummary;
  labs: LabDto[];
}

/** Labs grouped under their class, classes in the given order; labs of an unknown class are dropped. */
export function groupLabsByClass(classes: AuthClassSummary[], labs: LabDto[]): ClassWithLabs[] {
  return classes.map((cls) => ({
    cls,
    labs: labs
      .filter((lab) => lab.classId === cls.id)
      .sort((a, b) => a.dueAt.localeCompare(b.dueAt)),
  }));
}
