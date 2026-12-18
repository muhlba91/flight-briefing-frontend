import { Dexie, type EntityTable } from "dexie";

import type { Plan } from "@/lib/plan";

export type SavedPlan = Plan & { id: number; savedAt: Date };

export const db = new Dexie("flight-briefing") as Dexie & {
  plans: EntityTable<SavedPlan, "id">;
};

db.version(1).stores({ plans: "++id, savedAt" });
