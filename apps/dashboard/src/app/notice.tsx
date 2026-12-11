import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export type Notice = { content: ReactNode; isError: boolean };

type NoticeContextValue = {
	notice: Notice;
	showNotice: (content: ReactNode, isError?: boolean) => void;
};

const NoticeContext = createContext<NoticeContextValue | null>(null);

export function NoticeProvider({ children }: { children: ReactNode }) {
	const [notice, setNotice] = useState<Notice>({ content: '', isError: false });
	const showNotice = useCallback((content: ReactNode, isError = false) => setNotice({ content, isError }), []);
	const value = useMemo(() => ({ notice, showNotice }), [notice, showNotice]);
	return <NoticeContext.Provider value={value}>{children}</NoticeContext.Provider>;
}

export function useNotice(): NoticeContextValue {
	const value = useContext(NoticeContext);
	if (value === null) throw new Error('NoticeProvider の外で useNotice を呼んだ');
	return value;
}

export function NoticeText({ notice }: { notice: Notice }) {
	return (
		<p id="notice" className={notice.isError ? 'note error' : 'note'}>
			{notice.content}
		</p>
	);
}
