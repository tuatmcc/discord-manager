import { api } from './api';
import type { MemberView } from '@worker/agent/types';

function renderSummary(counts: { grade: number | null; count: number }[], pending: number): void {
	const target = document.querySelector('#summary');
	if (!target) return;
	const total = counts.reduce((sum, row) => sum + row.count, 0);
	target.innerHTML = '';
	const rows: [string, string][] = [
		['部員', String(total)],
		['承認待ち', String(pending)],
		...counts.map((row): [string, string] => [row.grade === null ? '学年未設定' : `${row.grade}年`, String(row.count)]),
	];
	for (const [label, value] of rows) {
		const dt = document.createElement('dt');
		dt.textContent = label;
		const dd = document.createElement('dd');
		dd.textContent = value;
		target.append(dt, dd);
	}
}

function gradeLabel(member: MemberView): string {
	if (member.grade === null) return '-';
	return member.gradeSource === 'override' ? `${member.grade}年（上書き）` : `${member.grade}年`;
}

function renderMembers(members: MemberView[]): void {
	const body = document.querySelector('#members tbody');
	if (!body) return;
	body.innerHTML = '';
	for (const member of members) {
		const tr = document.createElement('tr');
		const values = [
			member.displayName,
			gradeLabel(member),
			member.enrolledYear === null ? '-' : `${member.enrolledYear}年度`,
			member.status,
		];
		for (const value of values) {
			const td = document.createElement('td');
			td.textContent = value;
			tr.append(td);
		}
		body.append(tr);
	}
}

function showError(error: unknown): void {
	const target = document.querySelector('#summary');
	if (!target) return;
	target.textContent = '';
	const dd = document.createElement('dd');
	dd.className = 'error';
	dd.textContent = error instanceof Error ? error.message : String(error);
	target.append(dd);
}

async function load(): Promise<void> {
	try {
		const [summary, members] = await Promise.all([api.summary.$get(), api.members.$get()]);
		if (!summary.ok) throw new Error(`summary: ${summary.status} ${summary.statusText}`);
		if (!members.ok) throw new Error(`members: ${members.status} ${members.statusText}`);
		const summaryBody = await summary.json();
		const membersBody = await members.json();
		renderSummary(summaryBody.counts, summaryBody.pending);
		renderMembers(membersBody.members);
	} catch (error) {
		showError(error);
	}
}

void load();
