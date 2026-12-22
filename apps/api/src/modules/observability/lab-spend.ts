/**
 * Last spend/cap seen per lab, updated whenever a checker result is stored; read by the
 * `leetkob.lab.spend_usd` / `leetkob.lab.cap_usd` observable gauges.
 * shortcut: empty after an API restart until the lab's next checker result; read the DB at startup to upgrade.
 */
export const labSpend = new Map<string, { spentUsd: number; maxUsd: number }>();
