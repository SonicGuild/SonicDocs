"""Run from examples/ with: python python/extract.py invoice.pdf"""

import json

from client import run_job, upload

INSTRUCTIONS = {
    "schema": {
        "type": "object",
        "properties": {
            "invoice_number": {"type": ["string", "null"], "description": "Invoice identifier printed at the top"},
            "total": {"type": ["number", "null"], "description": "Final amount due including tax"},
            "line_items": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "description": {"type": ["string", "null"]},
                        "amount": {"type": ["number", "null"]},
                    },
                },
            },
        },
    },
    "system_prompt": "Read the invoice. Do not calculate amounts that are not printed.",
}

file_id = upload()
job = run_job("/extract", {
    "file_id": file_id,
    "instructions": INSTRUCTIONS,
    "settings": {"citations": {"enabled": True}},
})

# Print the extracted result and usage.
print(json.dumps({"result": job["extract"]["result"], "usage": job["extract"]["usage"]}, indent=2))
