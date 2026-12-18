export const MemberStatus = {
	Pending: 'pending',
	Active: 'active',
	Left: 'left',
} as const;

export type MemberStatus = (typeof MemberStatus)[keyof typeof MemberStatus];

/**
 * サーバーの登録情報の本体。Discord に紐づく最小限の情報だけを持つ。
 *
 * 本名や学籍番号などの個人情報はここに入れない（`member_profile_fields` に項目名 + 値で置く）。
 */
export type Member = {
	discordId: string;
	displayName: string;
	/** Discord のユーザー名。サーバー表示名とは別に保存する。 */
	username?: string | null;
	/** Discord のアバター画像のハッシュ。未取得なら null。 */
	avatar?: string | null;
	/** Discord の在籍が正。これはその写しで、日次の在籍同期で更新する。 */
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

export type ProfileField = {
	key: string;
	value: string | null;
	updatedAt: number;
};

export type ProfileFields = Record<string, string | null>;

export type MemberDetail = {
	member: Member;
	profile: ProfileFields;
	history: YearRecord[];
};

/**
 * サーバーの設定。すべて owned（このシステムが正）で、Discord から観測した値では更新しない。
 * Discord 側のロールが消えても対応表は残し、ずれとして報告する（`staleGradeRoles`）。
 */
export type Settings = {
	fiscalStartMonth: number;
	/** 学年→ロールの対応。1つのロールは1つの学年にだけ割り当てる。 */
	gradeRoleIds: Record<number, string>;
	/** 承認待ちを送るチャンネル。null なら送らない。 */
	approvalChannelId: string | null;
	/** 年度開始月に、日次処理で一括進級の承認待ちを自動作成するかどうか。進級自体は承認時のみ。 */
	autoRollover: boolean;
};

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
	username?: string | null;
	avatar?: string | null;
	status?: MemberStatus;
	/** 学年。undefined なら変更せず、null なら不明にする。 */
	grade?: number | null;
	joinedAt?: number | null;
	consentAt?: number | null;
	source?: string | null;
	profile?: ProfileFields;
};

/** 全員同期の起点。日次の自動同期か、画面やコマンドからの手動同期か。 */
export type SyncSource = 'auto' | 'manual';

/** 最後に全員同期が成功した時刻と起点。まだ一度も成功していなければ両方 null。 */
export type SyncStateView = {
	lastSyncedAt: number | null;
	lastSyncSource: SyncSource | null;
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
	emphasis?: boolean;
};

export type PendingActionView = {
	id: string;
	actionId: string;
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

export type PendingAction = PendingActionView & {
	input: Record<string, unknown>;
	/** 作成時の action 入力スキーマの指紋。導入前の申請は null。 */
	inputSignature: string | null;
};

export const PromotionChoice = {
	/** 一括進級で機械的に反映した。 */
	Auto: 'auto',
	Confirm: 'confirm',
	Stay: 'stay',
	Graduate: 'graduate',
	Correct: 'correct',
	Other: 'other',
	Unanswered: 'unanswered',
} as const;

export type PromotionChoice = (typeof PromotionChoice)[keyof typeof PromotionChoice];

export type PromotionCampaign = {
	fiscalYear: number;
	startedAt: number;
	deadlineAt: number;
	closedAt: number | null;
	/** DM に載せる登録情報更新フォームの origin。古いキャンペーンでは null。 */
	origin: string | null;
};

export type PromotionTarget = {
	fiscalYear: number;
	discordId: string;
	gradeFrom: number | null;
	dmState: 'pending' | 'sent' | 'failed';
	dmError: string | null;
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
