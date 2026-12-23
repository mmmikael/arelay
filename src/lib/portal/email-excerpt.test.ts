import { describe, expect, it } from 'vitest';
import { messageText, recipientLabel } from './email-excerpt';

describe('messageText', () => {
	it('starts after the greeting', () => {
		expect(messageText('Hi Anna,\n\nCan we  meet\non Tuesday?')).toBe('Can we meet on Tuesday?');
	});

	it('keeps a greeting that is the whole message, and long first lines', () => {
		expect(messageText('Happy New Year!')).toBe('Happy New Year!');
		const long = 'Search clicks rose twelve percent over the last week,';
		expect(messageText(`${long}\nled by Paris.`)).toBe(`${long} led by Paris.`);
	});

	it('drops invisible padding and empty messages', () => {
		expect(messageText('\u200b\u034f \n Report ready')).toBe('Report ready');
		expect(messageText(' \n\u200b')).toBeNull();
	});
});

describe('recipientLabel', () => {
	it('counts copies', () => {
		expect(recipientLabel('a@x.test', 0)).toBe('a@x.test');
		expect(recipientLabel('a@x.test', 2)).toBe('a@x.test +2');
	});
});
