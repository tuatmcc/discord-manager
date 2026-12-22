export function toggleMemberSelection(selected: ReadonlySet<string>, discordId: string): Set<string> {
	const next = new Set(selected);
	if (next.has(discordId)) next.delete(discordId);
	else next.add(discordId);
	return next;
}

export type VisibleMemberSelection = {
	count: number;
	all: boolean;
	some: boolean;
};

export function visibleMemberSelection(selected: ReadonlySet<string>, visibleIds: readonly string[]): VisibleMemberSelection {
	let count = 0;
	for (const id of visibleIds) if (selected.has(id)) count += 1;
	return { count, all: visibleIds.length > 0 && count === visibleIds.length, some: count > 0 };
}

export function toggleVisibleMemberSelection(selected: ReadonlySet<string>, visibleIds: readonly string[]): Set<string> {
	const next = new Set(selected);
	const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selected.has(id));
	for (const id of visibleIds) {
		if (allSelected) next.delete(id);
		else next.add(id);
	}
	return next;
}

export function retainMemberSelection(selected: ReadonlySet<string>, memberIds: readonly string[]): ReadonlySet<string> {
	const available = new Set(memberIds);
	const next = new Set([...selected].filter((id) => available.has(id)));
	return next.size === selected.size ? selected : next;
}
