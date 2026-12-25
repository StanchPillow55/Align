import type { RawPlanOption } from "./schemas";
import type {
  PlanBlock,
  PlanOption,
  PlanResponse,
  UserConstraints,
  UserGoals,
} from "./types";

// ---------------------------------------------------------------------------
// Scoring weights — sum = 1.0
// deadline_safety carries the most weight: missing a hard commitment is worst.
// ---------------------------------------------------------------------------
export const SCORE_WEIGHTS = {
  goal_alignment: 0.25,
  deadline_safety: 0.30,
  commute_burden: 0.15,
  downtime_protection: 0.15,
  flexibility: 0.15,
} as const;

/** Compute final weighted score from a score_breakdown object. */
export function computeScore(bd: PlanOption["score_breakdown"]): number {
  return (
    bd.goal_alignment * SCORE_WEIGHTS.goal_alignment +
    bd.deadline_safety * SCORE_WEIGHTS.deadline_safety +
    bd.commute_burden * SCORE_WEIGHTS.commute_burden +
    bd.downtime_protection * SCORE_WEIGHTS.downtime_protection +
    bd.flexibility * SCORE_WEIGHTS.flexibility
  );
}

// ---------------------------------------------------------------------------
// Warning detection — rules-based, applied after normalization
// ---------------------------------------------------------------------------
function durationMin(b: PlanBlock): number {
  const s = new Date(b.start).getTime();
  const e = new Date(b.end).getTime();
  return isNaN(s) || isNaN(e) ? 0 : Math.max(0, (e - s) / 60_000);
}

export function deriveWarnings(
  blocks: PlanBlock[],
  goals: UserGoals,
  constraints: UserConstraints
): string[] {
  const warnings: string[] = [];

  // 1. Overload — non-rest active blocks exceed 9 h
  const activeMin = blocks
    .filter((b) => b.type !== "downtime" && b.type !== "buffer")
    .reduce((sum, b) => sum + durationMin(b), 0);
  if (activeMin > 9 * 60) {
    warnings.push(
      `Schedule overloaded: ${(activeMin / 60).toFixed(1)}h of active blocks (recommended limit ~9h).`
    );
  }

  // 2. Context switching — 3+ consecutive different non-buffer block types
  let switchRun = 0;
  for (let i = 1; i < blocks.length; i++) {
    const prev = blocks[i - 1];
    const cur = blocks[i];
    if (
      prev.type !== "buffer" &&
      cur.type !== "buffer" &&
      prev.type !== cur.type
    ) {
      switchRun++;
      if (switchRun >= 3) {
        warnings.push(
          "High context switching: 3+ consecutive block type changes without buffer blocks."
        );
        break;
      }
    } else {
      switchRun = 0;
    }
  }

  // 3. Downtime goal — scheduled < 50 % of target
  const downtimeMin = blocks
    .filter((b) => b.type === "downtime")
    .reduce((sum, b) => sum + durationMin(b), 0);
  if (goals.downtimeMinutes > 0 && downtimeMin < goals.downtimeMinutes * 0.5) {
    warnings.push(
      `Downtime goal at risk: ${Math.round(downtimeMin)}min scheduled vs ${goals.downtimeMinutes}min goal.`
    );
  }

  // 4. Deep work goal — scheduled < 50 % of target
  const deepMin = blocks
    .filter((b) => b.type === "deep_work")
    .reduce((sum, b) => sum + durationMin(b), 0);
  const deepGoalMin = goals.deepWorkHours * 60;
  if (deepGoalMin > 0 && deepMin < deepGoalMin * 0.5) {
    warnings.push(
      `Deep work goal at risk: ${Math.round(deepMin)}min scheduled vs ${deepGoalMin}min goal.`
    );
  }

  // 5. Commute exceeds user limit
  const commuteMin = blocks
    .filter((b) => b.type === "commute")
    .reduce((sum, b) => sum + durationMin(b), 0);
  if (commuteMin > constraints.maxCommuteMinutes) {
    warnings.push(
      `Commute burden: ${Math.round(commuteMin)}min total commute exceeds ${constraints.maxCommuteMinutes}min limit.`
    );
  }

  return warnings;
}

// ---------------------------------------------------------------------------
// Final ranking — score, drop impossible blocks, merge warnings, sort
// ---------------------------------------------------------------------------
export function rankAndFinalize(
  rawOptions: RawPlanOption[],
  goals: UserGoals,
  constraints: UserConstraints
): PlanResponse {
  const options = rawOptions.map((raw, i): PlanOption => {
    const blocks = raw.blocks
      .filter((b) => durationMin(b) > 0)
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    const dropped = raw.blocks.length - blocks.length;
    return {
      ...raw,
      // Our own ids: the model may repeat them
      id: `option-${i + 1}`,
      // Our own arithmetic: the model only rates each dimension
      score: Math.round(computeScore(raw.score_breakdown) * 100) / 100,
      blocks,
      warnings: [
        ...new Set([
          ...raw.warnings,
          ...deriveWarnings(blocks, goals, constraints),
          ...(dropped ? [`${dropped} block(s) had impossible times and were left out.`] : []),
        ]),
      ],
    };
  });
  options.sort((a, b) => b.score - a.score);
  return { bestOptionId: options[0]?.id ?? "", options };
}
