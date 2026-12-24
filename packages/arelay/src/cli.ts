#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { ArelayClient, type DeliverFile } from './client.js';
import { describeResponse, runMcpServer, withdrawAll } from './mcp.js';
import { FileReplyKeyStore } from './replies.js';
import { PACKAGE_VERSION } from './version.js';

const USAGE = `arelay — deliver encrypted files from agents to an Agent Relay inbox

Usage:
  arelay send <file...> [--title <title>] [--summary <text>] [--session <id>] [--problem] [--thread <name>]
  arelay ask <question> [--context <text>] [--option <answer>]... [--file <path>]... [--expires <minutes>] [--wait <minutes>]
  arelay wait <session> [--for <minutes>]
  arelay withdraw <session...> [--reason <text>]
  arelay check
  arelay mcp

Commands:
  send     Encrypt and deliver files to the inbox (creates a session unless --session is given)
  ask      Ask the human a question; with --wait, also wait for the answer
  wait     Wait for the response to a question, email draft or spend request
  withdraw Take back requests that still wait for the human
  check    Verify the token and encryption setup, then print account status
  mcp      Run the MCP server on stdio (for Claude Code, Cursor, and other MCP hosts)

Options:
  --title <title>     Session title (defaults to the filenames)
  --summary <text>    Session summary shown under the title
  --session <id>      Add files to an existing session instead of creating one
  --thread <name>     Name of a recurring job; the inbox shows its newest delivery first
  --problem           Something broke or will break without the human: notifies them
  --context <text>    What the human needs to know to answer
  --option <answer>   A suggested answer (up to four)
  --expires <minutes> Close the question after this time
  --wait, --for       Minutes to wait (exit code 3 when there is no response in time)
  --reason <text>     Why you withdraw, shown to the human
  --url <url>         Relay base URL (default: $ARELAY_URL or https://arelay.app)
  --token <token>     Agent API token (default: $ARELAY_TOKEN)
  --version           Print the version
  --help              Show this help

Environment:
  ARELAY_TOKEN        Agent API token (create one in the portal under Account)
  ARELAY_URL          Relay base URL for self-hosted deployments
  ARELAY_STATE_DIR    Where keys for reading replies are kept (default: ~/.config/arelay).
                      Without this folder, replies to earlier requests cannot be read.

Examples:
  arelay send report.md --title "Q2 revenue report"
  arelay send build/report.pdf metrics.csv --title "Nightly metrics" --summary "All checks green"
  claude mcp add arelay --env ARELAY_TOKEN=ar_... -- npx -y @arelay/cli mcp
`;

function fail(message: string): never {
	console.error(`Error: ${message}`);
	process.exit(1);
}

function clientFromFlags(values: { url?: string; token?: string }): ArelayClient {
	const token = values.token ?? process.env.ARELAY_TOKEN;
	if (!token) {
		// Name the removed variable instead of reporting a generic "no token", otherwise
		// anyone still on AGENT_API_TOKEN sees a token error while a token is plainly set.
		if (process.env.AGENT_API_TOKEN) {
			fail('AGENT_API_TOKEN is no longer read. Rename it to ARELAY_TOKEN.');
		}
		fail(
			'No agent API token. Set ARELAY_TOKEN (portal → Account → Agent API tokens) or pass --token.'
		);
	}
	// A stale AGENT_RELAY_URL would otherwise fall through to the hosted default, so a
	// self-hosted setup would quietly aim at arelay.app. Warn on stderr, which keeps the
	// MCP stdio JSON-RPC stream on stdout clean.
	if (!values.url && !process.env.ARELAY_URL && process.env.AGENT_RELAY_URL) {
		console.error(
			'Warning: AGENT_RELAY_URL is no longer read — rename it to ARELAY_URL. Using the default base URL.'
		);
	}
	return new ArelayClient({
		token,
		baseUrl: values.url ?? process.env.ARELAY_URL ?? undefined,
		replyKeys: new FileReplyKeyStore()
	});
}

async function commandSend(args: string[]): Promise<void> {
	const { values, positionals } = parseArgs({
		args,
		allowPositionals: true,
		options: {
			title: { type: 'string' },
			summary: { type: 'string' },
			session: { type: 'string' },
			problem: { type: 'boolean' },
			thread: { type: 'string' },
			'content-type': { type: 'string' },
			url: { type: 'string' },
			token: { type: 'string' }
		}
	});

	if (positionals.length === 0) {
		fail('No files to send. Usage: arelay send <file...> --title "..."');
	}

	const files: DeliverFile[] = await Promise.all(
		positionals.map(async (path) => {
			const content = new Uint8Array(
				await readFile(path).catch(() => fail(`Could not read file: ${path}`))
			);
			return { filename: basename(path), content, contentType: values['content-type'] };
		})
	);

	const client = clientFromFlags(values);
	const result = await client.deliver({
		title:
			values.title ??
			files
				.map((file) => file.filename)
				.join(', ')
				.slice(0, 120),
		summary: values.summary,
		sessionId: values.session,
		files,
		problem: values.problem,
		thread: values.thread
	});

	console.log(
		JSON.stringify(
			{
				session_id: result.sessionId,
				portal_url: result.portalUrl,
				delivered: result.artifacts.map((artifact) => artifact.filename)
			},
			null,
			2
		)
	);
}

function minutes(value: string | undefined, name: string): number | undefined {
	if (value === undefined) return undefined;
	const number = Number(value);
	if (!(number > 0)) fail(`${name} must be a number of minutes.`);
	return number;
}

async function waitAndPrint(client: ArelayClient, sessionId: string, forMinutes: number) {
	const response = await client.waitForResponse(sessionId, { timeoutMs: forMinutes * 60_000 });
	console.log(
		JSON.stringify(
			{
				session_id: sessionId,
				type: response.type,
				status: response.status,
				final: response.final,
				choice: response.reply?.choice,
				text: response.reply?.text,
				error: response.error ?? undefined,
				note: describeResponse(response)
			},
			null,
			2
		)
	);
	if (!response.final) process.exitCode = 3;
}

async function commandAsk(args: string[]): Promise<void> {
	const { values, positionals } = parseArgs({
		args,
		allowPositionals: true,
		options: {
			context: { type: 'string' },
			option: { type: 'string', multiple: true },
			file: { type: 'string', multiple: true },
			expires: { type: 'string' },
			wait: { type: 'string' },
			url: { type: 'string' },
			token: { type: 'string' }
		}
	});
	const question = positionals.join(' ').trim();
	if (!question) fail('No question. Usage: arelay ask "Deploy now?" --option Yes --option No');
	const waitMinutes = minutes(values.wait, '--wait');
	const expiresInMinutes = minutes(values.expires, '--expires');
	const files: DeliverFile[] = await Promise.all(
		(values.file ?? []).map(async (path) => ({
			filename: basename(path),
			content: new Uint8Array(
				await readFile(path).catch(() => fail(`Could not read file: ${path}`))
			)
		}))
	);
	const client = clientFromFlags(values);
	const { sessionId, portalUrl } = await client.askQuestion({
		question,
		context: values.context,
		options: values.option,
		expiresInMinutes,
		files
	});
	if (waitMinutes) {
		console.error(`Waiting for an answer: ${portalUrl}`);
		await waitAndPrint(client, sessionId, waitMinutes);
		return;
	}
	console.log(JSON.stringify({ session_id: sessionId, portal_url: portalUrl }, null, 2));
}

async function commandWait(args: string[]): Promise<void> {
	const { values, positionals } = parseArgs({
		args,
		allowPositionals: true,
		options: { for: { type: 'string' }, url: { type: 'string' }, token: { type: 'string' } }
	});
	const [sessionId] = positionals;
	if (!sessionId) fail('No session. Usage: arelay wait <session> --for 10');
	await waitAndPrint(clientFromFlags(values), sessionId, minutes(values.for, '--for') ?? 50 / 60);
}

async function commandWithdraw(args: string[]): Promise<void> {
	const { values, positionals } = parseArgs({
		args,
		allowPositionals: true,
		options: { reason: { type: 'string' }, url: { type: 'string' }, token: { type: 'string' } }
	});
	if (positionals.length === 0) fail('No session. Usage: arelay withdraw <session...>');
	const results = await withdrawAll(clientFromFlags(values), positionals, values.reason);
	console.log(JSON.stringify(results, null, 2));
	if (results.some((result) => !result.withdrawn)) process.exitCode = 1;
}

async function commandCheck(args: string[]): Promise<void> {
	const { values } = parseArgs({
		args,
		options: { url: { type: 'string' }, token: { type: 'string' } }
	});
	const client = clientFromFlags(values);
	const config = await client.getE2eeConfig();
	const sessions = await client.listSessions();
	console.log(
		JSON.stringify(
			{
				relay: client.baseUrl,
				token: 'valid',
				e2ee_configured: config.configured,
				sessions: sessions.length
			},
			null,
			2
		)
	);
	if (!config.configured) {
		console.error('Encryption is not set up yet: open the portal once and complete setup.');
		process.exit(2);
	}
}

async function main(): Promise<void> {
	const [command, ...rest] = process.argv.slice(2);

	if (!command || command === 'help' || command === '--help' || command === '-h') {
		console.log(USAGE);
		return;
	}
	if (command === '--version' || command === '-v' || command === 'version') {
		console.log(PACKAGE_VERSION);
		return;
	}

	switch (command) {
		case 'send':
			await commandSend(rest);
			break;
		case 'ask':
			await commandAsk(rest);
			break;
		case 'wait':
			await commandWait(rest);
			break;
		case 'withdraw':
			await commandWithdraw(rest);
			break;
		case 'check':
			await commandCheck(rest);
			break;
		case 'mcp':
			await runMcpServer();
			break;
		default:
			console.error(`Unknown command: ${command}\n`);
			console.log(USAGE);
			process.exit(1);
	}
}

main().catch((err) => {
	fail(err instanceof Error ? err.message : String(err));
});
