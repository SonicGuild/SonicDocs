# SonicDocs developer resources

Process PDFs with the [SonicDocs API](https://developer.sonicdocs.ai/). Start with a [one-page sample invoice](examples/invoice.pdf) and pick the workflow you need.

| I want to… | Start here |
| --- | --- |
| Turn a PDF into text and layout JSON | [Parse a PDF with curl, Node.js or Python](examples/#parse-your-first-pdf) |
| Read invoice fields with citations or route documents | [Extract and Classify examples](examples/#classify-or-extract) |
| Give an AI client tools to work with PDFs | [Install the local MCP server](mcp/#install) |
| Teach an agent how to use SonicDocs | [SonicDocs skill](skills/sonicdocs/SKILL.md) |
| Look up a request, response or permission | [API reference](https://developer.sonicdocs.ai/reference/) |

## Copy this and give it to your agent

```text
Help me use SonicDocs. Ask what I want to build if the task is unclear. Start with https://developer.sonicdocs.ai/llms.txt and follow the relevant guides and API reference links. To read any docs page as Markdown, replace the trailing slash with .md (use /index.md for the homepage). The full documentation is at https://developer.sonicdocs.ai/llms-full.txt. Use https://github.com/SonicGuild/SonicDocs for runnable examples, the MCP server and the agent skill. Keep API keys out of chat and ask before uploading files or starting billable jobs.
```

For recurring work, copy the entire [skills/sonicdocs](skills/sonicdocs/) directory into your agent’s skills directory. For example, in a project using Codex, put it at `.agents/skills/sonicdocs/` and invoke `$sonicdocs`. The skill explains the workflows. The MCP server supplies tools that can make requests.

## Run an example

```sh
git clone https://github.com/SonicGuild/SonicDocs.git
cd SonicDocs
```

Follow [setup and first run](examples/#set-up-once) to configure your key privately and run one example. With the sample invoice, look for `INV-1042` in the output. Each run sends the document to SonicDocs and can incur processing charges.

## Connect an MCP client

Install the [versioned release](https://github.com/SonicGuild/SonicDocs/releases/tag/mcp-v0.2.0) with Node.js 22.18 or later, then [configure your client](mcp/#connect-your-client).

```sh
npm install -g https://github.com/SonicGuild/SonicDocs/releases/download/mcp-v0.2.0/sonicdocs-mcp-0.2.0.tgz
```

| Connection | API address | Key variable |
| --- | --- | --- |
| [REST examples](examples/) | `SONIC_API_BASE=https://api.sonicdocs.ai/v1` | `SONIC_API_KEY` |
| [MCP server](mcp/) | `SONICDOCS_API_URL=https://api.sonicdocs.ai` | `SONICDOCS_API_KEY` |

An organization owner or admin can [create an API key](https://developer.sonicdocs.ai/get-started/api-keys/) in the [dashboard](https://app.sonicdocs.ai/). MCP adds `/v1` automatically. The server runs locally and sends uploaded documents to the API for processing.

## Contributing

Run [the MCP checks](mcp/#build-from-source) or [test the examples](examples/#test-offline) before proposing a change. Use synthetic documents in tests and issues. Leave credentials, private documents, signed download links and extracted customer data out of reports and commits.

[MIT license](LICENSE)
