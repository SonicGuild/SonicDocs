"""Run from examples/ with: python python/quickstart.py invoice.pdf"""

import os
from pathlib import Path

import requests

from client import API_BASE, api, run_job, upload

output = Path(os.environ.get("SONIC_OUTPUT_DIR") or "sonic-output")

file_id = upload()
job = run_job("/parse", {
    "file_id": file_id,
    "profile": "sonic-flash",
    "export": ["txt", "json"],
})

# The manifest lists the available Results. Each one has its own signed download URL.
path = f"{API_BASE}/jobs/{job['job_id']}/results"
results = api("GET", path).json()["results"]
output.mkdir(parents=True, exist_ok=True)
for name in ("document.txt", "document.json"):
    if name not in results:
        raise SystemExit(f"Missing Result: {name}")
    url = api("GET", f"{path}/{name}").json()["url"]
    # Use a separate request so the API key stays off storage requests.
    with requests.get(url, stream=True, timeout=120) as response:
        if not response.ok:
            raise SystemExit(f"Download failed: HTTP {response.status_code}")
        with (output / name).open("wb") as target:
            for chunk in response.iter_content(1024 * 1024):
                target.write(chunk)
    print(f"Saved {output / name}")
