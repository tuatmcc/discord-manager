import { z } from 'zod';
import { jsonSchemaSignature } from '../domain/schema-signature';

export const promotionUnreachableInput = z.object({
	fiscal_year: z.coerce.number().int().describe('対象年度'),
	discord_ids: z.array(z.string()).optional().describe('DM を送れなかった人の Discord ユーザー ID 一覧'),
});

export const promotionUnreachableInputSignature = jsonSchemaSignature(
	z.toJSONSchema(promotionUnreachableInput, { io: 'input', unrepresentable: 'any' }),
);
