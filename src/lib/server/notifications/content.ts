import type { SystemEmailContent } from '$lib/server/mailer';

/**
 * Notification mail is readable by mail providers, so it may contain counts and links
 * and nothing else: no titles, agent names, recipients or amounts.
 */
function layout(input: {
	lines: string[];
	action: string;
	url: string;
	unsubscribeUrl: string;
}): Pick<SystemEmailContent, 'text' | 'html'> {
	const footer = 'The content is encrypted, so this email cannot show it.';
	return {
		text: [
			...input.lines,
			'',
			`${input.action}: ${input.url}`,
			'',
			footer,
			`Stop these emails: ${input.unsubscribeUrl}`
		].join('\n'),
		html: `
		<div style="font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #0f172a;">
			${input.lines.map((line) => `<p>${line}</p>`).join('\n\t\t\t')}
			<p><a href="${input.url}" style="display: inline-block; padding: 10px 16px; border-radius: 8px; background: #2563eb; color: #ffffff; text-decoration: none; font-weight: 600;">${input.action}</a></p>
			<p style="color: #64748b; font-size: 13px;">${footer}<br><a href="${input.unsubscribeUrl}" style="color: #64748b;">Stop these emails</a></p>
		</div>
	`
	};
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export function attentionMessage(count: number): string {
	return count === 1
		? '1 item from your agents needs you.'
		: `${count} items from your agents need you.`;
}

export function attentionEmailContent(input: {
	count: number;
	url: string;
	unsubscribeUrl: string;
}): SystemEmailContent {
	return {
		subject: input.count === 1 ? 'Your agent needs you' : `${input.count} items need you`,
		...layout({
			lines: [attentionMessage(input.count)],
			action: 'Open Agent Relay',
			url: input.url,
			unsubscribeUrl: input.unsubscribeUrl
		})
	};
}

export function dailyEmailContent(input: {
	unread: number;
	waiting: number;
	url: string;
	unsubscribeUrl: string;
}): SystemEmailContent {
	const lines = [`${plural(input.unread, 'new unread delivery', 'new unread deliveries')}.`];
	if (input.waiting) {
		lines.push(`${plural(input.waiting, 'item needs', 'items need')} you.`);
	}
	return {
		subject: `Agent Relay today: ${input.unread} new, ${input.waiting} ${input.waiting === 1 ? 'needs' : 'need'} you`,
		...layout({
			lines,
			action: 'Open Agent Relay',
			url: input.url,
			unsubscribeUrl: input.unsubscribeUrl
		})
	};
}
