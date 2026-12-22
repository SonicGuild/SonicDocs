# SonicDocs MCP server

Use SonicDocs from a client that supports the [Model Context Protocol](https://modelcontextprotocol.io/).
The client starts this server locally over stdio. When you upload a file, its bytes go to the
SonicDocs API for processing. Only grant access to documents you can share with the service.

[Setup guide](https://developer.sonicdocs.ai/get-started/mcp/) ·
[API reference](https://developer.sonicdocs.ai/reference/) ·
[Markdown index](https://developer.sonicdocs.ai/llms.txt) ·
[Source and releases](https://github.com/SonicGuild/SonicDocs/releases)

## Install

Use Node.js 22.18 or later with npm. Install the versioned release directly from GitHub.

```sh
npm install -g https://github.com/SonicGuild/SonicDocs/releases/download/mcp-v0.2.0/sonicdocs-mcp-0.2.0.tgz
```

Alternatively, [download the archive](https://github.com/SonicGuild/SonicDocs/releases/download/mcp-v0.2.0/sonicdocs-mcp-0.2.0.tgz)
and run `npm install -g ./sonicdocs-mcp-0.2.0.tgz` from its folder.
Both methods install the `sonicdocs-mcp` command and fetch its dependencies from npm.

## Connect your client

1. Have an owner or admin [create an API key](https://developer.sonicdocs.ai/get-started/api-keys/)
   in the [dashboard](https://app.sonicdocs.ai/). The MCP server cannot manage keys.
2. Register a local stdio server named `sonicdocs` with the command `sonicdocs-mcp` and no
   arguments. Set both variables in the server's environment. Use your client's secret manager
   for the key when available.
3. Restart the client. Open its tool list and look for `uploadFile`, `createParseJob`, and
   `getJob`. Listing tools checks that the server starts without sending a document or using credits.
   It does not validate the key.

| Variable | Value |
| --- | --- |
| `SONICDOCS_API_URL` | `https://api.sonicdocs.ai` (the server adds `/v1`) |
| `SONICDOCS_API_KEY` | The secret key for the organization whose documents you want to process |

For clients that use a JSON server list, replace `YOUR_API_KEY` in the **private** client settings.
Keep this file outside version control. Never paste the key into a conversation or pass it as a tool argument.

```json
{
  "mcpServers": {
    "sonicdocs": {
      "command": "sonicdocs-mcp",
      "env": {
        "SONICDOCS_API_URL": "https://api.sonicdocs.ai",
        "SONICDOCS_API_KEY": "YOUR_API_KEY"
      }
    }
  }
}
```

## Try a PDF

Replace the example path with the absolute path to a small PDF on the machine running the server.
Submitting a Job can incur charges.

> Upload /path/to/sample.pdf to SonicDocs. Once the File is available, run Parse with
> the sonic-flash profile and request Markdown. Wait for the Job to finish, then save
> document.md in my working directory. If it fails, report the reason and stop.

For this workflow, the agent should call `uploadFile` with `file_path`, poll `getFile` until
`available`, and call `createParseJob` with the returned `file_id` and `export: ["markdown"]`.
Poll `getJob` until `succeeded`, `failed`, or `cancelled`. On success, `listResults` gives the
filenames and `getResult` returns a link. Your client needs a way to fetch a URL and save a
local file to perform the final step.

**Keep signed links private.** Download a signed result URL without sending the API key.
It expires after 15 minutes. Call `getResult` again for a fresh one. For `access: "customer"`,
use your own storage credentials to read the object.

## Find a tool

The server advertises each tool's input schema to your client. Availability depends on your
API environment and key scopes. The [operation reference](https://developer.sonicdocs.ai/reference/)
describes the corresponding HTTP requests and responses.

| Task | Tools |
| --- | --- |
| Upload a local PDF or import a URL and check inspection | `uploadFile`, `getFile` |
| Recognize text, classify documents, or extract fields | `createParseJob`, `createClassifyJob`, `createExtractJob` |
| Propose or apply redactions | `createRedactJob`, `applyRedactJob` |
| Stamp PDFs and manage Bates numbering | `createBatesJob`, `listBatesSequences`, `createBatesSequence`, `getBatesSequence`, `updateBatesSequence` |
| Check, cancel, or delete Jobs | `listJobs`, `getJob`, `cancelJob`, `deleteJob` |
| Read page previews and retrieve Results | `listJobPages`, `listResults`, `getResult` |
| Check charges with `usage:read` | `getUsage`, `getUsageRange`, `listUsageJobs` |
| Manage webhook endpoints | `listWebhooks`, `createWebhook`, `getWebhook`, `updateWebhook`, `deleteWebhook`, `rotateWebhookSecret` |
| Test and replay notifications | `testWebhook`, `listWebhookDeliveries`, `replayWebhookDelivery` |

- Use exactly one of `file_path` (up to 500 MB) or `url` (up to 2 GB) with `uploadFile`.
- A successful Classify or Extract Job carries the answer in `classify.classification` or
  `extract.result` on the Job. Read it with `getJob`.
- Cancelling stops unfinished processing. Deleting a Job can remove its Results and source
  File. Check the [lifecycle rules](https://developer.sonicdocs.ai/async/cancel-delete/) first.
- Webhook creation and rotation return a signing secret once. If your client logs tool results,
  use the dashboard for these operations. Store the secret in a secret manager.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Command missing | Find `sonicdocs-mcp` with `command -v sonicdocs-mcp` or `where.exe sonicdocs-mcp` and use the full path in the client. |
| No prompt after running the command in a shell | The server waits for an MCP client on stdin. Let the client launch it. |
| `401` or `403` | Check the key, expiration, API origin, and required scope. Restart the client after changing the environment. |
| `file_not_ready` | Poll `getFile`. If inspection ends in `rejected`, read `rejection` before retrying. |
| Timeout or interrupted write | Check for an existing File or Job before resubmitting to avoid duplicate work. |

API errors include `http_status`, `problem`, and `retry_after_seconds` when supplied.
Wait at least that long before retrying a temporary read failure.

## Build from source

Run these commands in the `mcp` folder of the [public repository](https://github.com/SonicGuild/SonicDocs/tree/main/mcp).
Use Node.js 22.18+, 24, or 26 on macOS or Linux for development.

```sh
npm ci
npm run check
npm run build
npm pack
npm install -g ./sonicdocs-mcp-0.2.0.tgz
```

`npm run check` verifies the generated tools, type-checks the code and runs tests against local
HTTP servers. The tests install the archive into a temporary prefix and exercise it with a real
MCP client. They need no SonicDocs account or API key.

The generator reads a request-only OpenAPI document in `spec/openapi.yaml`.
Run `npm run build` after editing it, review the changes in `src/generated/contract.json`, and
run `npm run check` before submitting a change.

Released under the [MIT License](https://github.com/SonicGuild/SonicDocs/blob/main/LICENSE).
