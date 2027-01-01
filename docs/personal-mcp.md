# Connect an assistant to Super Elf

Open **Home → ⋯ → Ask Elf with memory → My records → Manage assistants** on the private node. Connections are personal. Each account can have up to ten, including the original visit-summary shortcut. No access is granted by default. The public demo has no connector.

## Meta Muse

Ask Muse to add a custom MCP connector using the server URL from Manage assistants. Choose OAuth with PKCE, client ID `superelf-muse`, scopes `mcp offline_access` and no secret. Only the exact callback `https://agent.meta.ai/api/hatch/oauth/callback` is allowed. Review each permission on your private Super Elf page. Never paste a token into Muse chat.

## Claude and ChatGPT

Use your own provider account with a browser that can reach your private Super Elf sign-in page. The assistant only needs access to the separate HTTPS gateway.

1. Add a remote MCP connector in [Claude](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) or a custom MCP server in a supported [ChatGPT workspace](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt). Use the gateway URL ending in `/mcp`.
2. Choose OAuth and automatic registration (DCR). For manual public client configuration use `superelf-claude` or `superelf-chatgpt` with PKCE and no secret. Only the pinned provider callbacks are accepted.
3. Review the account and permissions on the private page. Authorize only a connection you started. Set up Claude and ChatGPT separately. Review Journal and Bible access in Manage assistants. Reconnect to change other permissions. A proposal-only connection cannot read your records.

### What each assistant can see

- **Selected excerpts** share up to eight reviewed items from My records, Visit summary, Journal, Bible notes, Smart Notebook or Tasks. New entries stay private.
- **Shared notes** lets a connection search notes you explicitly mark as shared, including future ones. This applies only within your own account. No other record is included automatically.
- **Note suggestions** lets the assistant send drafts to Manage assistants. Turn on proactive suggestions to ask it to propose important decisions, insights and actions during chats where Super Elf is available. The provider controls tool use and may ask first or skip a suggestion. Super Elf cannot monitor other chats or import conversation history in the background.

### Continue a Journal entry or Bible note

For each trusted OAuth connection, open **Manage assistants → Journal & Bible access**. Select only the permissions you want and choose **Save permissions**. They start off, including on existing connections. Refresh tools in the assistant if needed. To revoke a permission, clear it and save again. A manual key cannot enable these permissions.

| Permission | Tools | Scope |
| --- | --- | --- |
| Read Journal | `search_journal`, `read_journal_entry` | Search and read past and future typed entries in your account. |
| Append to Journal | `append_journal_entry` | Add text to an existing entry by ID. |
| Read Bible notes | `search_bible_notes`, `read_bible_note` | Find and read your typed notes by keyword or passage. |
| Add to Bible notes | `append_bible_note` | Add a note to a chapter, verse or range. |

With any of these permissions, ask “What can I do with my Super Elf notes?” The assistant can check `list_note_apps`. Append permissions allow direct additions without another Super Elf review. They do not grant access to read earlier writing, overwrite it or delete it. For append-only access, supply the Journal entry ID or Bible reference.

Try “Find my gratitude entry from last Sunday. Add a paragraph about our walk.” To connect the two apps, try “Save my reflection on Romans 7:15–20 in Bible and link it to that Journal entry.” This requires both append permissions. The reflection stays in Bible. A link grants no extra permissions. Use the returned link in your signed-in private account to check the result.

When building a client, use a unique `requestId` per addition and reuse it for retries. With read access, pass the revision returned by the latest read. Reread after conflicts. Without read access there is no revision to pass or to receive. To link both ways, include the existing `journalId` in `append_bible_note`, and with Journal read access also `journalRevision` from the latest read of that entry. If only Bible saved, retry the same request (with the entry's latest revision) so the reflection appears once. A passage keeps at most 10 Journal links. A further link is refused and nothing is saved.

### Dictate a Journal entry

Choose **Save directly to Journal** during OAuth, or **Allow Journal saves → Confirm access** for an existing connection. Only enable it for a trusted assistant. Refresh tools in the client if needed. Try “Save this to my Super Elf Journal. We walked by the lake today.” Open or reopen Journal to check the new entry.

This grants the connection permission to create private entries without another Super Elf approval. It grants no read, edit, delete or sharing rights. The assistant decides when to call the tool and may have its own confirmation step. Voice availability depends on the client. Identical submissions for the same day within five minutes create one entry. **Revoke Journal saves** immediately stops the creation of new entries. Existing entries and separately granted append permissions remain. Manual keys cannot enable this permission.

### Try a handoff

Enable suggestions for Claude and shared notes for ChatGPT. In a Claude chat with Super Elf enabled, try “I’ve decided to take the train to the workshop on Friday.” If there’s no draft, ask Claude to propose the decision. In **Manage assistants**, check the text and choose an action.

- **Save to My records** adds a private note. Saving a duplicate leaves its existing sharing settings unchanged.
- **Save & share** shows the recipients before confirmation. Any connection you later authorize for shared notes can also read it.
- **Reject** discards the draft.

Ask ChatGPT with Super Elf enabled, “How did I decide to travel to the workshop?” Check that the answer matches the shared note. Open a saved note in **My records** to start or stop sharing. Editing a shared note removes its shared status when the content changes. Disconnecting one assistant blocks its next request without affecting the others. Neither action can recall copies already received by the provider.

OAuth access tokens last 15 minutes. Clients requesting `offline_access` get rotating refresh tokens until revoked. Manage assistants shows “Until revoked” for these connections. Use Disconnect to end one connection or Revoke Journal saves to remove only that permission. Manual keys last up to 24 hours or until restart.

Completed OAuth grants survive restarts and deployments on the same private node. Keep `assistant-sessions/` beside `sessions.json` on the private volume. It contains token digests, permissions and selection metadata. Restoring an older snapshot could restore revoked access, so discard that directory on rollback of account data. Connections created before this feature require one new authorization. Changes to an approved selection, a PIN change or an account replacement can also require reconnecting. Super Elf never imports a provider's chat history automatically.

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
