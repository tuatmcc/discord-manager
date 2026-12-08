import { z } from 'zod';
import { defineAction } from './registry';
import { container, text } from '../discord/components';
import type { Reply } from './types';

function reply(body: string): Reply {
	return { kind: 'reply', components: [container([text(body)])] };
}

export const yearSnapshot = defineAction({
	id: 'year.snapshot',
	description: '今年度の学年を履歴に記録する',
	permission: 'admin',
	input: z.object({ fiscal_year: z.coerce.number().int().min(2000).max(2100).optional() }),
	async run(ctx, input) {
		const result = await ctx.ledger.snapshotYear(input.fiscal_year);
		return reply(`**${result.fiscalYear}年度**のスナップショットを記録した（${result.count} 件）。`);
	},
});
