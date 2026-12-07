import { isSkillsError, type SkillsErrorCode } from '@/shared/contracts/skills';

export type SkillErrorCode = SkillsErrorCode | 'operation-failed';

export function skillErrorCode(error: unknown): SkillErrorCode {
  return isSkillsError(error) ? error.code : 'operation-failed';
}
