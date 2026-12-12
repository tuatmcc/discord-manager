type Migration = {
	journal: {
		entries: { idx: number; when: number; tag: string; breakpoints: boolean }[];
	};
	migrations: Record<string, string>;
};

declare const migrations: Migration;

export default migrations;
