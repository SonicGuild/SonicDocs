#!/usr/bin/env bash
# Run from examples/ with: bash curl/extract.sh invoice.pdf
source "$(dirname "$0")/client.sh" || exit 1

FILE_ID=$(upload "$1")
REQUEST=$(jq -n --arg file "$FILE_ID" '{
  file_id: $file,
  instructions: {
    schema: {
      type: "object",
      properties: {
        invoice_number: {type: ["string", "null"], description: "Invoice identifier printed at the top"},
        total: {type: ["number", "null"], description: "Final amount due including tax"},
        line_items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              description: {type: ["string", "null"]},
              amount: {type: ["number", "null"]}
            }
          }
        }
      }
    },
    system_prompt: "Read the invoice. Do not calculate amounts that are not printed."
  },
  settings: {citations: {enabled: true}}
}')
JOB=$(run_job /extract "$REQUEST")

# Print the extracted result and usage.
jq '{result: .extract.result, usage: .extract.usage}' <<<"$JOB"
