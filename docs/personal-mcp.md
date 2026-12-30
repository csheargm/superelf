# Connect an assistant to Super Elf

Open **Ask Elf → My records → Manage assistants** on the private node. Connections are personal. Each account can have up to ten, including the original visit-summary shortcut. No access is granted by default. The public demo has no connector.

## Claude and ChatGPT

Use your own provider account with a browser that can reach your private Super Elf sign-in page. The assistant only needs access to the separate HTTPS gateway.

1. Add a remote MCP connector in [Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) or a custom MCP server in a supported [ChatGPT workspace](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt). Use the gateway URL ending in `/mcp`.
2. Choose OAuth and automatic registration (DCR). For manual public client configuration use `superelf-claude` or `superelf-chatgpt` with PKCE and no secret. Only the pinned provider callbacks are accepted.
3. Check the account, provider and excerpts on the private page. Authorize only a connection you started. Choose up to eight excerpts from Visit summary, Journal, Bible notes, Smart Notebook or Tasks. A connection with only proposal permission cannot read any records.
4. With **proposals** enabled, ask the assistant to propose a short note. Open Manage assistants and review it. Save adds a personal note to My records. Reject discards it. No assistant can approve, edit an original, install an app or send a message.
5. Disconnect one assistant. Its next request should fail while your other connections keep working. Shared copies already received by a provider stay outside Super Elf's control.

OAuth access tokens last 15 minutes. Clients requesting `offline_access` get rotating refresh tokens for up to 30 days. Manual keys last up to 24 hours. A server restart clears all connections. Changes to an approved selection, a PIN change or an account replacement can also require reconnecting. Super Elf never imports a provider's chat history automatically.

## Gateway deployment

Set `SUPERELF_MCP_ISSUER` to the public HTTPS origin and `SUPERELF_MCP_SHELL` to a different, private HTTPS origin. Set `SUPERELF_MCP_PORT` to an unused internal port. The tunnel must route only to this dedicated listener. Never forward the private shell port. Leave these variables unset on demo. Check that the gateway returns 404 for the shell and account APIs, 401 for anonymous MCP, and 200 for resource metadata at `/.well-known/oauth-protected-resource/mcp`.

## Manual client test

Use a trusted client supporting [MCP Streamable HTTP](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) with a bearer token. The Visit summary shortcut shares individual lines with one manual client. Replacing this shortcut leaves other connections intact.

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
