import { ButtonStyle } from 'discord-api-types/v10';
import type { PromotionCampaign, PromotionTarget } from '../agent/types';
import { formatJst, promotionOptions, promotionPrompt } from '../agent/promotion';
import { encodeComponentId } from '../interactions/resolve';
import { actionRow, container, text, textButton, v2Message, type Component, type ContainerChild } from './components';

/** 進級確認の DM。回答はボタン、その他はモーダル。 */
export function promotionDmComponents(
	campaign: PromotionCampaign,
	target: PromotionTarget,
	options: { reminder?: boolean } = {},
): Component[] {
	const grade = target.gradeFrom;
	const header = options.reminder ? '**MCC 進級の確認（リマインド）**' : `**MCC 進級の確認（${campaign.fiscalYear}年度）**`;
	const body = [
		header,
		grade === null ? '今年度の学年を教えてくれ。' : promotionPrompt(grade, options),
		`回答期限: ${formatJst(campaign.deadlineAt)}（JST）`,
	].join('\n');

	const styles = { primary: ButtonStyle.Primary, secondary: ButtonStyle.Secondary, danger: ButtonStyle.Danger } as const;
	const buttons = promotionOptions(grade ?? 0).map((option) =>
		option.choice === 'correct'
			? textButton(encodeComponentId('promotion.correct', String(campaign.fiscalYear)), option.label, styles[option.style])
			: textButton(encodeComponentId('promotion.answer', `${campaign.fiscalYear}:${option.choice}`), option.label, styles[option.style]),
	);

	const rows: ContainerChild[] = [];
	for (let index = 0; index < buttons.length && index < 5; index += 5) rows.push(actionRow(buttons.slice(index, index + 5)));
	return [container([text(body), ...rows])];
}

/** DM 送信用のメッセージ本体。 */
export function promotionDmMessage(campaign: PromotionCampaign, target: PromotionTarget, options: { reminder?: boolean } = {}) {
	return v2Message(promotionDmComponents(campaign, target, options));
}
