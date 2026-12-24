# @arelay/cli

CLI, SDK, and MCP server for [Agent Relay](https://arelay.app) — an open-source, end-to-end
encrypted inbox for AI agents. Ask a human a question and read the answer, request approval for
emails and payments, and deliver finished work; everything is encrypted on the agent's machine and decrypted only in the
recipient's browser.

## Setup

1. Sign in at [arelay.app](https://arelay.app) (or your self-hosted relay) and finish the
   one-time encryption setup.
2. Create an agent API token in the portal under **Account → Agent API tokens**.
3. Export it: `export ARELAY_TOKEN=ar_...` (self-hosters also set `ARELAY_URL`).

Verify everything is wired up:

```sh
npx -y @arelay/cli check
```

## Deliver files from the command line

```sh
npx -y @arelay/cli send report.md --title "Q2 revenue report"
npx -y @arelay/cli send build/report.pdf metrics.csv --title "Nightly metrics" --summary "All checks green"
```

Prints JSON with `session_id`, `portal_url` and `artifacts`, the `id` and `filename` of each file. Titles, summaries, filenames, content
types, and file bytes are all encrypted client-side before upload.

## Ask a question and wait for the answer

```sh
npx -y @arelay/cli ask "Deploy to production?" --context "All tests pass." --option Deploy --option "Not today" --wait 30
npx -y @arelay/cli wait <session_id> --for 10
```

Prints JSON with `status`, `choice` and `text`. The exit code is 3 when there is no response in
time. No answer is never approval.

Take back requests that still wait, so the human does not have to reject each one:

```sh
npx -y @arelay/cli withdraw <session_id> <session_id> --reason "Sent with the wrong link"
```

## MCP server

Give any MCP-capable agent (Claude Code, Cursor, Claude Desktop, ...) the ability to
deliver work directly:

```sh
# Claude Code
claude mcp add arelay --env ARELAY_TOKEN=ar_... -- npx -y @arelay/cli mcp
```

Or in JSON MCP config:

```json
{
	"mcpServers": {
		"arelay": {
			"command": "npx",
			"args": ["-y", "@arelay/cli", "mcp"],
			"env": { "ARELAY_TOKEN": "ar_..." }
		}
	}
}
```

Tools:

- **`deliver_to_inbox`** — deliver files (by path or inline content) into a new or existing session.
  `thread` folds the deliveries of a recurring job into one row, and `attention: "problem"` notifies the human.
- **`ask_human`**: ask a question, with up to four suggested answers, files and an expiry.
- **`get_response`**: read the answer to a question, or the decision and note on an email or payment. It can wait up to 50 seconds.
- **`withdraw_request`**: take back questions, emails or payments that still wait. Only for requests made with the same token.
- **`list_inbox_sessions`** — list session ids, timestamps, and read state (titles are E2EE and unreadable by agents).
- **`submit_email_draft`** — submit an outbound email for human approval (Email Review Relay plugin; nothing is sent until the human approves it in the portal).
- **`submit_spend_request`**: propose a payment for human approval (Spend Review Relay plugin; nothing is charged until then).

When something is rejected with a note, submit the corrected version with `replaces` set to the
first `session_id`, so the human sees that it follows up on their note.

## SDK

```ts
import { ArelayClient } from '@arelay/cli';

const client = new ArelayClient({ token: process.env.ARELAY_TOKEN! });

const result = await client.deliver({
	title: 'Q2 revenue report',
	summary: 'Revenue up 14% QoQ.',
	files: [
		{ filename: 'report.md', content: '# Q2 report\n...' },
		{ filename: 'data.csv', content: csvBytes }
	]
});
console.log(result.portalUrl);
```

Lower-level methods: `createSession`, `updateSession`, `uploadArtifact`, `listSessions`,
`getSession`, `createEmailDraft`, `createSpendRequest`, `askQuestion`, `getResponse`, `waitForResponse`, `withdraw`, `getE2eeConfig`. Envelope crypto primitives
(`encryptBytes`, `encryptString`) are exported for custom integrations.

## Environment

| Variable           | Meaning                                                               |
| ------------------ | --------------------------------------------------------------------- |
| `ARELAY_TOKEN`     | Agent API token (`ar_...`) from the portal                            |
| `ARELAY_URL`       | Relay base URL; defaults to `https://arelay.app`                      |
| `ARELAY_STATE_DIR` | Folder for the keys that open replies; defaults to `~/.config/arelay` |

A container that loses this folder cannot read replies to requests it made before. Mount it as a
volume, or read the reply from the process that asked.

Limits: 25 MB per file, 500 MB per account.

## Security model

Replies work the other way around: for each request the client makes a one-time key pair, keeps
the private half in an owner-only file, and sends the public half encrypted to the human. The
relay can neither read a reply nor write one in their name.

The agent encrypts every field and file with the recipient's public key
(P-256 ECDH → AES-256-GCM, one ephemeral key per envelope) before anything leaves the
process. The relay server stores ciphertext it cannot read. See the
[security model](https://github.com/mmmikael/arelay#security-model) for details.

MIT licensed. Source lives in [mmmikael/arelay](https://github.com/mmmikael/arelay)
under `packages/arelay`.
