# Connect an assistant to a Super Elf visit summary

Use a trusted client that can reach your private node over HTTPS and supports [MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) with a bearer token. The public demo has no external connection. Browser-origin requests and clients that require OAuth are unsupported.

## Try it with sample data

1. Open **Ask Elf → My records → Visit summary**. Add two fictional results for the same marker on different dates, for example 52.5 and 53.5 in the same unit. Add a question you want to keep private.
2. Select **Connect an assistant** and enter a label. Check only the two results and their change. Review the exact lines, including dates and identifying details. Leave the question unchecked.
3. Select **Allow read-only access**. In your trusted client's MCP settings, enter the server URL and use the one-time display of the key to configure its bearer token. Do not put the key in a prompt, URL or shared file. Anyone who gets the key can read the selected lines. The label is a reminder of who you intended to give it to.
4. Ask “Use Super Elf to compare my two marker results. Include dates and any questions you found.” The difference should be +1. The private question must be absent.
5. In **Visit summary**, select **Disconnect**. A fresh tool request must fail. Earlier copies of the data may remain in the assistant's conversation.

## Example client configuration

For a [Codex client supporting Streamable HTTP](https://developers.openai.com/codex/mcp/), replace the placeholder URL below with the displayed address and set the named environment variable privately in the process launching the client. Use the key alone as its value.

```toml
[mcp_servers.superelf]
url = "https://your-private-host.example/mcp"
bearer_token_env_var = "SUPERELF_VISIT_TOKEN"
```

## Scope and lifetime

- One active connection per account. It lasts up to 24 hours, even if you close the app or sign out. Disconnect to end it sooner. Another grant, an updated summary, a password change or a server restart requires a fresh connection.
- The client can use `search_summaries` with an optional literal query. It receives a short excerpt and a temporary reference. It calls `open_summary` with that reference for the approved lines. The source numbers correspond to **Source** in the original visit summary. Other accounts cannot use the reference.
- Neither operation exposes the full underlying documents, other notes, saved chats or write tools. This connection does not import the assistant's existing conversation history.
- To check the transport locally, run `node --test test/personal-mcp.test.mjs`. The tests create a temporary server with two synthetic accounts.

## Optional private account walkthrough

Start at **Ask Elf → My records**. Use fictional examples on a test account.

- **Import**. Add a short note from a conversation. Paste the same lab table twice and verify the second import skips duplicates. Check the source entries before using the summary.
- **Memory**. Set a weekly goal, enable automatic context in Ask Elf and ask for your walking goal. Correct the goal and repeat. The goal is available for recall. Other record types require explicit selection.
- **Connection**. Use the sample above with a compatible client. Disconnect after testing.
- **Dashboard**. With a 150-minute goal, log 20, 30 and 15 minutes this week. Tap the 65-minute total and a day to inspect entries. Unlogged days show a dash.
- **Weekly review**. Check the remaining 85 minutes. Approve the suggested task once. Reopen Tasks and verify one copy.
- **App creation**. From Weekly review choose Build a walking tracker. The default draft uses a ready-made 150-minute example with separate storage. Edit the request for an AI-generated alternative. Real records are never copied into the starter.
- **Verification**. Run the five examples before installation. In the installed app, add the three walks, edit 30 to 25, then delete 15. Expect 45. Ask Studio to add a weekly progress bar. Test the result, install, then undo the edit. Confirm the 45 minutes remain. Generated edits depend on the model. Failed examples block installation and allow a repair attempt.
- **Contextual AI**. Select text in Journal. Open Ask Elf and review the selection before requesting questions for a visit. Verify the original entry stays unchanged.
- **App shortcuts**. Try Reflect in Journal, passage study in Bible and Quiz me in Smart Notebook. Check the prompt before sending.
