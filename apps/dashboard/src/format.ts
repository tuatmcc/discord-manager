const GRADE_LABELS: Record<number, string> = {
	1: '学部1年',
	2: '学部2年',
	3: '学部3年',
	4: '学部4年',
	5: '修士1年',
	6: '修士2年',
	10: 'OB・OG',
};

export function departmentCode(department: string | null): string {
	if (!department) return '学科未登録';
	return department.match(/[（(]([A-Za-z]+)科[）)]$/)?.[1] ?? department;
}

export function gradeText(grade: number | null): string {
	if (grade === null) return '学年不明';
	return GRADE_LABELS[grade] ?? `${grade}年`;
}

const PROFILE_LABELS: Record<string, string> = {
	full_name: '本名',
	furigana: 'ふりがな',
	gender: '性別',
	department: '学科',
	student_id: '学籍番号',
	email: 'メール',
	emergency_phone: '緊急連絡先',
	insurance: '保険',
	note: 'その他',
};

export function profileLabel(key: string): string {
	return PROFILE_LABELS[key] ?? key;
}

const STATUS_LABELS: Record<string, string> = {
	pending: '承認待ち',
	active: '在籍',
	left: '脱退',
};

export function statusText(status: string): string {
	return STATUS_LABELS[status] ?? status;
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/** worker の `fiscalYearOf` と同じ規則（JST・開始月の前は前年度）。 */
export function fiscalYearOf(nowMs: number, startMonth: number): number {
	const jst = new Date(nowMs + JST_OFFSET_MS);
	const year = jst.getUTCFullYear();
	return jst.getUTCMonth() + 1 >= startMonth ? year : year - 1;
}

/** worker の `promotionFiscalYearOf` と同じ規則（開始月の前は翌年度）。 */
export function promotionFiscalYearOf(nowMs: number, startMonth: number): number {
	const jst = new Date(nowMs + JST_OFFSET_MS);
	const fiscalYear = fiscalYearOf(nowMs, startMonth);
	return jst.getUTCMonth() + 1 >= startMonth ? fiscalYear : fiscalYear + 1;
}

export function formatJst(ms: number): string {
	const date = new Date(ms + 9 * 60 * 60 * 1000);
	const pad = (value: number) => String(value).padStart(2, '0');
	return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

/** いまとの差（正 = 未来）を短い相対表記にする。 */
export function compactTime(deltaMs: number): string {
	const future = deltaMs > 0;
	const abs = Math.abs(deltaMs);
	if (abs < MINUTE_MS) return future ? 'まもなく' : 'たった今';
	const [size, unit] =
		abs < HOUR_MS
			? [Math.floor(abs / MINUTE_MS), '分']
			: abs < DAY_MS
				? [Math.floor(abs / HOUR_MS), '時間']
				: [Math.floor(abs / DAY_MS), '日'];
	return future ? `あと${size}${unit}` : `${size}${unit}前`;
}

/** 過去の出来事からの経過時間を短い相対表記にする。未来に見える場合は「たった今」に丸める。 */
export function compactTimeAgo(elapsedMs: number): string {
	return compactTime(-Math.max(0, elapsedMs));
}
