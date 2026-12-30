export const GRADES = ['S', 'A', 'B', 'C'] as const;
export type Grade = typeof GRADES[number];
export const GRADE_ALGORITHM = 'grade-gap-v1' as const;
/** Independent matchup table, not Elo ratings. Change the algorithm version if this table changes. */
export const GRADE_GAP_PROBABILITIES = [0.5, 0.65, 0.8, 0.9] as const;
export function validateGrade(value: unknown): asserts value is Grade {
  if (!GRADES.includes(value as Grade)) throw new Error('等级必须为 S、A、B 或 C。');
}
export function gradeProbability(a: Grade, b: Grade): number {
  validateGrade(a); validateGrade(b);
  const difference = GRADES.indexOf(b) - GRADES.indexOf(a);
  const stronger = GRADE_GAP_PROBABILITIES[Math.abs(difference)]!;
  return difference >= 0 ? stronger : 1 - stronger;
}
