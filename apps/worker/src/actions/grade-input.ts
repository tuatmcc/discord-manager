import { z } from 'zod';
import { GRADE_OPTIONS } from '../domain/grade';

const KNOWN_GRADE_VALUES = GRADE_OPTIONS.map((option) => Number(option.value));

export const knownGradeInput = z.preprocess(
	(value) => (typeof value === 'string' ? Number(value) : value),
	z.literal(KNOWN_GRADE_VALUES, { message: '学年は 1〜6 と 10 から選んでください' }),
);
