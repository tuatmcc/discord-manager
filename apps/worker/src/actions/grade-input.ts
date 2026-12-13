import { z } from 'zod';
import { GRADE_OPTIONS } from '../domain/grade';

const ASSIGNABLE_GRADE_VALUES = GRADE_OPTIONS.map((option) => Number(option.value));

/** 新しく割り当てる学年。学部1〜4・修士1〜2・OB・OG だけ通す。 */
export const assignableGradeInput = z.preprocess(
	(value) => (typeof value === 'string' ? Number(value) : value),
	z.literal(ASSIGNABLE_GRADE_VALUES, { message: '学年は 1〜6 と 10 から選んでください' }),
);

/** 保存済みの学年。旧データの掃除のため、割り当てられない番号も受け付ける。 */
export const storedGradeInput = z.coerce.number().int().min(1).max(99);
