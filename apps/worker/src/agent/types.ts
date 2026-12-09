export const MemberStatus = {
	Pending: 'pending',
	Active: 'active',
	Left: 'left',
} as const;

export type MemberStatus = (typeof MemberStatus)[keyof typeof MemberStatus];

/**
 * 台帳の本体。Discord に紐づく最小限の情報だけを持つ。
 *
 * 本名や学籍番号などの個人情報はここに入れない（`member_profile_fields` に項目名 + 値で置く）。
 */
export type Member = {
	discordId: string;
	displayName: string;
	status: MemberStatus;
	/** 学年。これが正（1〜4=学部、5〜6=修士、10=OB・OG）。null は不明。 */
	grade: number | null;
	joinedAt: number | null;
	approvedAt: number | null;
	leftAt: number | null;
	consentAt: number | null;
	source: string | null;
	updatedAt: number;
};

/** 個人情報の1項目。値は文字列で持つ（数値や日付も文字列）。 */
export type ProfileField = {
	key: string;
	value: string | null;
	updatedAt: number;
};

export type ProfileFields = Record<string, string | null>;

export const ApplyDraftStatus = {
	Open: 'open',
	/** 送信済み。二重送信に「すでに送信済み」と答えるため、失効までは残す。 */
	Submitted: 'submitted',
	/** 同じ人が新しい申請を始めたので無効。 */
	Superseded: 'superseded',
	Cancelled: 'cancelled',
} as const;

export type ApplyDraftStatus = (typeof ApplyDraftStatus)[keyof typeof ApplyDraftStatus];

/** 複数ステップの入部申請で、途中までの入力を保持する下書き。 */
export type ApplyDraft = {
	id: string;
	discordId: string;
	data: Record<string, unknown>;
	status: ApplyDraftStatus;
	expiresAt: number;
};

/** 台帳 + 個人情報 + 履歴。個人情報を含むので、返す先は限定する。 */
export type MemberDetail = {
	member: MemberView;
	profile: ProfileFields;
	history: YearRecord[];
};

/** 台帳 + その時点の学年。API と UI はこれを見る（学年は台帳が正）。 */
export type MemberView = Member;

/** ギルドの設定。`guild_settings` に key/value で保存する。 */
export type GuildSettings = {
	fiscalStartMonth: number;
	/** 学年 -> Discord ロール ID */
	gradeRoleIds: Record<number, string>;
};

/** 年度ごとのスナップショット。 */
export type YearRecord = {
	discordId: string;
	fiscalYear: number;
	grade: number | null;
	status: MemberStatus;
	note: string | null;
	recordedAt: number;
};

export type NewMember = {
	discordId: string;
	displayName: string;
	status?: MemberStatus;
	/** 学年。undefined は変更しない、null は不明にする。 */
	grade?: number | null;
	joinedAt?: number | null;
	consentAt?: number | null;
	source?: string | null;
	/** 個人情報はここには入れず、profile に項目名 + 値で渡す。 */
	profile?: ProfileFields;
};

export const PendingState = {
	Open: 'open',
	Approved: 'approved',
	Denied: 'denied',
	Expired: 'expired',
} as const;

export type PendingState = (typeof PendingState)[keyof typeof PendingState];

/** 承認待ちの表示に使う項目。値に個人情報を入れない（項目名だけにする）。 */
export type PendingField = {
	label: string;
	value: string;
	/** 目立たせたい項目（学年の上書きなど）。 */
	emphasis?: boolean;
};

export type PendingAction = {
	id: string;
	actionId: string;
	input: Record<string, unknown>;
	/** 表示用の構造化された項目。空なら summary をそのまま出す。 */
	fields: PendingField[];
	summary: string;
	requestedBy: string;
	requestedAt: number;
	expiresAt: number;
	state: PendingState;
	resolvedBy: string | null;
	resolvedAt: number | null;
};

/** 進級確認の回答。 */
export const PromotionChoice = {
	Confirm: 'confirm',
	Stay: 'stay',
	Graduate: 'graduate',
	Correct: 'correct',
	Leave: 'leave',
	Other: 'other',
	Unanswered: 'unanswered',
} as const;

export type PromotionChoice = (typeof PromotionChoice)[keyof typeof PromotionChoice];

export type PromotionCampaign = {
	fiscalYear: number;
	startedAt: number;
	deadlineAt: number;
	closedAt: number | null;
};

export type PromotionTarget = {
	fiscalYear: number;
	discordId: string;
	gradeFrom: number | null;
	dmState: 'pending' | 'sent' | 'failed';
	dmError: string | null;
	reminders: number;
	answeredAt: number | null;
	choice: PromotionChoice | null;
	note: string | null;
	gradeTo: number | null;
};

export type AuditEntry = {
	actorId: string;
	action: string;
	target?: string | null;
	detail?: Record<string, unknown> | null;
};
