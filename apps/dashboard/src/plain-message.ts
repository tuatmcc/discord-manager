export function plainMessage(text: string, mention = '対象者'): string {
	return text.replaceAll('**', '').replace(/<@!?\d+>/g, mention);
}
