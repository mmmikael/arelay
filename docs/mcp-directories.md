# MCP directory listings

Where Agent Relay is listed, and what is still outstanding. Directory traffic is the
main discovery channel for an MCP server, so this is worth keeping current.

## Status

| Directory             | State                                                                                            | Who can action it        |
| --------------------- | ------------------------------------------------------------------------------------------------ | ------------------------ |
| Official MCP registry | Listed (`io.github.mmmikael/arelay`)                                                             | Automated — see below    |
| GitHub topics         | Done (`mcp`, `mcp-server`, `model-context-protocol`)                                             | —                        |
| Glama                 | **Not listed — blocking**                                                                        | Needs a Glama account    |
| awesome-mcp-servers   | PR [#7965](https://github.com/punkpeye/awesome-mcp-servers/pull/7965) open, **blocked on Glama** | Needs the Glama badge    |
| PulseMCP              | Not submitted                                                                                    | Web form                 |
| mcp.so                | Not submitted                                                                                    | Web form                 |
| Smithery              | Not submitted                                                                                    | Needs a Smithery account |

## The critical path is Glama

`awesome-mcp-servers` has ~92k stars and is the highest-traffic list. PR #7965 is
correctly formatted, conflict-free and carries the `🤖🤖🤖` agent fast-track marker, but
it is blocked: the maintainers require every entry to carry a Glama score badge, and a
bot asked for it on submission with a follow-up nudge from `punkpeye` on 2026-07-25.

So Glama unblocks the largest listing. Two steps:

1. Submit the server at <https://glama.ai/mcp/servers>. Their check only requires the
   server to start and answer introspection — `npx -y @arelay/cli mcp` responds to
   `initialize` and `tools/list` with all six tools and **without** `ARELAY_TOKEN`
   set, so it passes as-is. A Dockerfile is added on Glama's side, not in this repo.
   If Glama asks for a Dockerfile, this one is verified to pass the check — built and
   probed locally, it answers `initialize` and `tools/list` with all six tools and no
   credentials:

   ```dockerfile
   FROM node:22-alpine
   RUN npm install -g @arelay/cli@latest
   ENTRYPOINT ["arelay", "mcp"]
   ```

2. Once it has a score, add the badge to the PR #7965 entry, directly after the
   repository link:

   ```
   [![mmmikael/arelay MCP server](https://glama.ai/mcp/servers/mmmikael/arelay/badges/score.svg)](https://glama.ai/mcp/servers/mmmikael/arelay)
   ```

Glama also crawls GitHub by topic, so the `mcp` topic added to this repo may surface it
without a manual submission — check the URL above before submitting.

## Official MCP registry

Publishing is automated: `.github/workflows/publish-mcp.yml` publishes the npm packages
and then `server.json` whenever a `cli-v*` tag is pushed, authenticating with GitHub
OIDC. No local `mcp-publisher` login is needed.

```bash
git tag cli-v0.1.6 && git push origin cli-v0.1.6
```

The workflow skips npm versions already published, so re-runs are safe. Registry search
matches on server _name_ rather than description, so listing text mainly affects the
directories that mirror the registry.

## Listing copy

Reuse this so listings stay consistent. Keep it accurate — every claim here is
implemented.

**Name:** Agent Relay

**One line (under 100 chars, matches `server.json`):**

> Encrypted inbox where AI agents ask questions, deliver files and request human approval.

**Short paragraph:**

> Your agents work all day. Agent Relay shows you only what needs you. Agents ask questions
> and read your answers, deliver reports and files, and submit outbound email or payments
> for you to approve before anything is sent or charged. It works over MCP or HTTP. Content
> is end-to-end encrypted and decrypted in your browser, except that an email or payment is
> shown to the server in the request that sends it. Sign-in is by passkey. MIT licensed and
> self-hostable, or hosted at arelay.app.

Agents can send email with the user's approval. They cannot read the user's mailbox, so never
describe this as mailbox access.

**Tools:** `deliver_to_inbox`, `ask_human`, `get_response`, `withdraw_request`, `submit_email_draft`,
`submit_spend_request`, `list_inbox_sessions`

**Install:** `npx -y @arelay/cli mcp` with `ARELAY_TOKEN` from Account → Agent tokens

**Links:** <https://arelay.app> · <https://github.com/mmmikael/arelay> ·
<https://arelay.app/getting-started>

**Categories:** communication, productivity, human-in-the-loop, security

## Gotcha: the npm package a crawler infers

Glama linked its listing to <https://www.npmjs.com/package/agent-relay> — an unrelated
live package (`AgentWorkforce/relay`, different maintainers). It came from this repo's
**root** `package.json` name, which was `agent-relay` despite being `private: true`; the
published CLI is `@arelay/cli` under `packages/arelay`. The root package is now
`@arelay/app` so no crawler can mistake it for a stranger's package.

`server.json` has always declared the right package, so the official registry was
unaffected — this only hits directories that LLM-inspect the repo. If a listing shows
the wrong package, fix it in the directory's own admin UI as well; a repo change alone
waits on a re-crawl.

## Remaining submissions

- **PulseMCP** — <https://www.pulsemcp.com/submit>. Uses the copy above.
- **mcp.so** — <https://mcp.so/submit>. Uses the copy above.
- **Smithery** — <https://smithery.ai/new>. Hosts or links servers; needs an account.
  Since `@arelay/cli` is on npm and introspects without credentials, a linked listing
  works without adding a `smithery.yaml` here.

When adding a directory, record it in the table above so the next person does not
re-submit.
