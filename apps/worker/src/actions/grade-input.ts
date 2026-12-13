import { z } from 'zod';
import { GRADE_OPTIONS } from '../domain/grade';

const ASSIGNABLE_GRADE_VALUES = GRADE_OPTIONS.map((option) => Number(option.value));

export const assignableGradeInput = z.preprocess(
	(value) => (typeof value === 'string' ? Number(value) : value),
	z.literal(ASSIGNABLE_GRADE_VALUES, { message: '学年は 1〜6 と 10 から選んでください' }),
);

export const storedGradeInput = z.coerce.number().int().min(1).max(99);
