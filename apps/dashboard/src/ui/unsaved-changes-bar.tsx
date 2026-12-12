export function UnsavedChangesBar({
	count,
	saving,
	onSave,
	onCancel,
}: {
	count: number;
	saving: boolean;
	onSave: () => void;
	onCancel: () => void;
}) {
	if (count === 0) return null;
	return (
		<div className="unsaved-changes-bar" role="group" aria-label="未保存の変更">
			<span>{count === 1 ? '未保存の変更があります。' : `未保存の変更が ${count} 件あります。`}</span>
			<div className="unsaved-changes-actions">
				<button type="button" className="primary" disabled={saving} onClick={onSave}>
					{saving ? '保存中…' : '保存'}
				</button>
				<button type="button" disabled={saving} onClick={onCancel}>
					キャンセル
				</button>
			</div>
		</div>
	);
}
