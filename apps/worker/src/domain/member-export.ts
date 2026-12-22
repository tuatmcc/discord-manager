import { gradeLabel, isAssignableGrade } from './grade';
import type { MemberDetail, MemberStatus } from './types';

const STATUS_LABELS: Record<MemberStatus, string> = {
	pending: '承認待ち',
	active: '在籍',
	left: '脱退',
};

const PROFILE_COLUMNS = [
	['full_name', '本名'],
	['furigana', 'ふりがな'],
	['gender', '性別'],
	['department', '学科'],
	['student_id', '学籍番号'],
	['email', 'メール'],
	['emergency_phone', '緊急連絡先'],
	['insurance', '保険'],
	['note', 'その他'],
] as const;

const HEADERS = [
	'Discord ID',
	'表示名',
	'ユーザー名',
	'状態',
	'学年',
	...PROFILE_COLUMNS.map(([, label]) => label),
	'参加日',
	'承認日',
	'脱退日',
];

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

function formatJst(ms: number): string {
	const jst = new Date(ms + JST_OFFSET_MS);
	const pad = (value: number) => String(value).padStart(2, '0');
	return `${jst.getUTCFullYear()}-${pad(jst.getUTCMonth() + 1)}-${pad(jst.getUTCDate())} ${pad(jst.getUTCHours())}:${pad(jst.getUTCMinutes())}`;
}

function formatFileTimestamp(ms: number): string {
	const jst = new Date(ms + JST_OFFSET_MS);
	const pad = (value: number) => String(value).padStart(2, '0');
	return `${jst.getUTCFullYear()}${pad(jst.getUTCMonth() + 1)}${pad(jst.getUTCDate())}-${pad(jst.getUTCHours())}${pad(jst.getUTCMinutes())}${pad(jst.getUTCSeconds())}`;
}

function gradeText(grade: number | null): string {
	if (grade === null) return '学年不明';
	return isAssignableGrade(grade) ? gradeLabel(grade) : `${grade}年`;
}

function csvCell(value: string): string {
	return /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
}

function formatTimestamp(ms: number | null): string {
	return ms === null ? '' : formatJst(ms);
}

export function memberExportFilename(now: number): string {
	return `members-${formatFileTimestamp(now)}.csv`;
}

export function memberDetailsToCsv(details: readonly MemberDetail[]): string {
	const lines = [HEADERS.map(csvCell).join(',')];
	for (const { member, profile } of details) {
		const cells = [
			member.discordId,
			member.displayName,
			member.username ?? '',
			STATUS_LABELS[member.status],
			gradeText(member.grade),
			...PROFILE_COLUMNS.map(([key]) => profile[key] ?? ''),
			formatTimestamp(member.joinedAt),
			formatTimestamp(member.approvedAt),
			formatTimestamp(member.leftAt),
		];
		lines.push(cells.map(csvCell).join(','));
	}
	return `${lines.join('\r\n')}\r\n`;
}
