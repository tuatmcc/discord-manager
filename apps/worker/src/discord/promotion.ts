import { ButtonStyle } from 'discord-api-types/v10';
import type { PromotionCampaign, PromotionTarget } from '../agent/types';
import { formatJst, promotionOptions } from '../agent/promotion';
import { gradeLabel } from '../agent/grade';
import { encodeComponentId } from '../interactions/resolve';
import { actionRow, container, text, textButton, v2Message, type Component, type ContainerChild } from './components';

/** 進級確認の DM。回答はボタン、その他はモーダル。 */
export function promotionDmComponents(
	campaign: PromotionCampaign,
	target: PromotionTarget,
	options: { reminder?: boolean } = {},
): Component[] {
	const grade = target.gradeFrom === null ? null : gradeLabel(target.gradeFrom);
	const header = options.reminder ? '**MCC 進級の確認（リマインド）**' : `**MCC 進級の確認（${campaign.fiscalYear}年度）**`;
	const body = [
		header,
		`今年度の学年を教えてくれ。現在: ${grade ?? '学年不明'}`,
		`回答期限: ${formatJst(campaign.deadlineAt)}（JST）`,
		...(options.reminder ? ['まだ回答が無い。期限を過ぎると据え置きになる。'] : []),
	].join('\n');

	const buttons = promotionOptions(target.gradeFrom ?? 0).map((option) =>
		option.choice === 'other'
			? textButton(encodeComponentId('promotion.other', String(campaign.fiscalYear)), option.label, ButtonStyle.Secondary)
			: textButton(
					encodeComponentId('promotion.answer', `${campaign.fiscalYear}:${option.choice}`),
					option.label,
					option.choice === 'stay' ? ButtonStyle.Secondary : ButtonStyle.Primary,
				),
	);

	const rows: ContainerChild[] = [];
	for (let index = 0; index < buttons.length && index < 5; index += 5) rows.push(actionRow(buttons.slice(index, index + 5)));
	return [container([text(body), ...rows])];
}

/** DM 送信用のメッセージ本体。 */
export function promotionDmMessage(campaign: PromotionCampaign, target: PromotionTarget, options: { reminder?: boolean } = {}) {
	return v2Message(promotionDmComponents(campaign, target, options));
}
