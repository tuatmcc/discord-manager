import type { PromotionCampaign, PromotionTarget } from '../domain/types';
import { formatJst, promotionUpdateUrl } from '../domain/promotion';
import { storedGradeLabel } from '../domain/grade';
import { actionRow, container, linkButton, text, v2Message, type Component } from './components';

export function promotionDmComponents(campaign: PromotionCampaign, target: PromotionTarget): Component[] {
	const updateUrl = promotionUpdateUrl(campaign);
	const lines = [`**MCC 学年更新（${campaign.fiscalYear}年度）**`];
	if (target.gradeFrom !== null && target.gradeTo !== null) {
		lines.push(`${storedGradeLabel(target.gradeFrom)}から${storedGradeLabel(target.gradeTo)}に更新しました。`);
	} else {
		lines.push('学年を更新しました。');
	}
	lines.push(
		updateUrl === null
			? '留年・院進・転科・退学などで登録内容と異なる場合は、管理者に伝えてください。'
			: '留年・院進・転科・退学などで登録内容と異なる場合は、次のリンクから登録情報を更新してください。',
	);
	if (updateUrl !== null) lines.push(`更新: ${updateUrl}`);
	lines.push(`更新期限: ${formatJst(campaign.deadlineAt)}（JST）`);

	return [container([text(lines.join('\n')), ...(updateUrl === null ? [] : [actionRow([linkButton(updateUrl, '登録情報を更新する')])])])];
}

export function promotionDmMessage(campaign: PromotionCampaign, target: PromotionTarget) {
	return v2Message(promotionDmComponents(campaign, target));
}
