import { describe, expect, it } from 'vitest';
import { buildBrief, type BriefSession } from './brief';

const row = (id: string, extra: Partial<BriefSession> = {}): BriefSession => ({
	id,
	is_read: false,
	agent_token_id: 'a',
	agent_name: 'Claude Code',
	...extra
});

describe('buildBrief', () => {
	it('lists decisions, problems, then one group per job and per agent', () => {
		const brief = buildBrief([
			row('job2', { thread_key: 'k' }),
			row('loose2'),
			row('email', { needs_you: true, is_read: true }),
			row('broken', { needs_you: true, attention: 'problem' }),
			row('job1', { thread_key: 'k' }),
			row('loose1'),
			row('old', { agent_token_id: null, agent_name: null }),
			row('seen', { is_read: true }),
			row('gone', { is_archived: true })
		]);
		expect(brief.decisions.map(({ id }) => id)).toEqual(['email']);
		expect(brief.problems.map(({ id }) => id)).toEqual(['broken']);
		expect(
			brief.updates.map((group) => [
				group.recurring,
				group.agentName,
				group.sessions.map(({ id }) => id)
			])
		).toEqual([
			[true, 'Claude Code', ['job2', 'job1']],
			[false, 'Claude Code', ['loose2', 'loose1']],
			[false, null, ['old']]
		]);
	});
});
