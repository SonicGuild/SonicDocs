# SonicDocs API examples

Run one script to upload a PDF, wait for inspection, start a Job, and get the result. Each language covers the same three workflows. Start with the [fictional one-page invoice](invoice.pdf) so you can check the output without sharing your own documents.

| Goal | Bash + curl | Node.js | Python |
| --- | --- | --- | --- |
| Parse a PDF into text and JSON | [quickstart.sh](curl/quickstart.sh) | [quickstart.mjs](javascript/quickstart.mjs) | [quickstart.py](python/quickstart.py) |
| Classify an invoice or receipt | [classify.sh](curl/classify.sh) | [classify.mjs](javascript/classify.mjs) | [classify.py](python/classify.py) |
| Extract invoice fields with citations | [extract.sh](curl/extract.sh) | [extract.mjs](javascript/extract.mjs) | [extract.py](python/extract.py) |

## Set up once

Run these commands from the repository root in Bash or Zsh. Choose **one** language.

```sh
cd examples
```

- **Bash** needs curl 7.76+ and jq 1.6+.
- **Node.js 22+** uses built-in modules.
- **Python 3.10+** needs [Requests](https://requests.readthedocs.io/). Set up an isolated environment with the following commands.

```sh
python3 -m venv .venv
source .venv/bin/activate
python -m pip install requests
```

[Create an API key](https://developer.sonicdocs.ai/get-started/api-keys/) in the [dashboard](https://app.sonicdocs.ai/). These examples need `documents:write` and `documents:read`. This setup reads `SONIC_API_KEY` from your environment or prompts you to enter it without displaying the key.

```sh
export SONIC_API_BASE=https://api.sonicdocs.ai/v1
if [ -z "${SONIC_API_KEY:-}" ]; then
  printf 'SonicDocs API key: '
  read -rs SONIC_API_KEY
  printf '\n'
fi
export SONIC_API_KEY
```

**Each run sends the input to SonicDocs and starts a new Job that can incur charges.** Only use documents you have permission to process. To check command syntax without sending anything, pass `--help` in place of the PDF.

## Parse your first PDF

Choose one command.

```sh
bash curl/quickstart.sh invoice.pdf
```

```sh
node javascript/quickstart.mjs invoice.pdf
```

```sh
python python/quickstart.py invoice.pdf
```

Look for `INV-1042` in `sonic-output/document.txt`. Open `sonic-output/document.json` to inspect page layout, word positions, and OCR confidence. A repeat run replaces these two files. Set `SONIC_OUTPUT_DIR` to choose another folder.

All examples also accept a direct HTTP(S) URL. SonicDocs fetches the PDF from that URL. For example, to [import a PDF by URL](https://developer.sonicdocs.ai/parse/url-uploads/), replace `invoice.pdf` with the quoted address below.

```sh
node javascript/quickstart.mjs 'https://raw.githubusercontent.com/SonicGuild/SonicDocs/main/examples/invoice.pdf'
```

## Classify or extract

| Language | Classify | Extract |
| --- | --- | --- |
| Bash | `bash curl/classify.sh invoice.pdf` | `bash curl/extract.sh invoice.pdf` |
| Node.js | `node javascript/classify.mjs invoice.pdf` | `node javascript/extract.mjs invoice.pdf` |
| Python | `python python/classify.py invoice.pdf` | `python python/extract.py invoice.pdf` |

**[Classify](https://developer.sonicdocs.ai/classify/overview/)** prints the winning category and a suggested routing decision. It sends nothing to a queue. The example recommends review if the winner has no criteria, meets fewer than 70% of them, or another category scores as high or higher. Adjust the criteria and review rule for your documents.

**[Extract](https://developer.sonicdocs.ai/extract/overview/)** prints JSON with the invoice number, total, line items, [source citations](https://developer.sonicdocs.ai/extract/response-format/), and usage. Compare the result with invoice `INV-1042`, three line items, and a total of USD 125.50. Redirect standard output to a private file to save the JSON. Progress messages go to standard error.

## Adapt or troubleshoot

- Keep the shared client beside the script when copying an example. The [Bash](curl/client.sh), [JavaScript](javascript/client.mjs), and [Python](python/client.py) clients handle authentication, upload, and polling. Each script shows the request body and how to handle the response.
- A `401` usually means the key is missing, invalid, revoked, or expired. For `403`, check the [required scopes](https://developer.sonicdocs.ai/get-started/authentication/). Keep API keys, signed download URLs, and extracted data out of public logs.
- A rejected File cannot start a Job. Check the [upload requirements](https://developer.sonicdocs.ai/parse/upload/). For large PDFs, consider URL import or [MCP](../mcp/) for automatic upload in parts.
- The examples poll every two seconds for up to 300 attempts per stage. If a request fails or polling stops, check the printed File or Job ID in the [API](https://developer.sonicdocs.ai/async/polling/) or look up recent Jobs in the dashboard before resubmitting. Stopping a script leaves an accepted Job running.
- When finished, run `unset SONIC_API_KEY` to clear the key from your shell.


## Test offline

With all three languages set up, run this from `examples/`. Activate the Python environment first so `python3` can import Requests.

```sh
node --test test/smoke.mjs
```

The tests run all nine scripts and three URL imports against a local mock. They use a dummy key, check the outputs, and verify that storage downloads receive no API key. Nothing is sent to SonicDocs.
