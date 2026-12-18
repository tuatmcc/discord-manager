export function LoadingView() {
	return (
		<section className="entry-card auth-message" aria-busy="true" aria-live="polite">
			<p className="loading-message">
				<span className="loading-spinner" aria-hidden="true" />
				読み込み中…
			</p>
		</section>
	);
}
