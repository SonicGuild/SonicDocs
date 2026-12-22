"""Shared by the Python examples. Only send the API key to the configured API."""

import os
import sys
import time
from pathlib import Path

import requests

API_BASE = os.environ.get("SONIC_API_BASE", "").rstrip("/")
KEY = os.environ.get("SONIC_API_KEY")


def api(method, url, **kwargs):
    if not API_BASE or not KEY:
        sys.exit("Set SONIC_API_BASE and SONIC_API_KEY. See examples/README.md.")
    if not url.startswith(API_BASE + "/"):
        sys.exit("Unexpected API URL.")
    response = requests.request(
        method, url, timeout=600, allow_redirects=False,
        headers={"Authorization": f"Bearer {KEY}", **kwargs.pop("headers", {})},
        **kwargs,
    )
    if not 200 <= response.status_code < 300:
        try:
            message = response.json().get("code", response.reason)
        except ValueError:
            message = response.reason
        sys.exit(f"HTTP {response.status_code}: {message}")
    return response


def upload():
    if len(sys.argv) != 2 or sys.argv[1] == "--help":
        print(f"Usage: python {sys.argv[0]} <file.pdf | https://...>", file=sys.stderr)
        sys.exit(0 if sys.argv[1:] == ["--help"] else 2)

    source = sys.argv[1]
    if source.lower().startswith(("https://", "http://")):
        file = api("POST", f"{API_BASE}/files", json={"url": source})
    elif source.lower().endswith(".pdf"):
        with Path(source).open("rb") as pdf:
            file = api("POST", f"{API_BASE}/files", headers={"Content-Type": "application/pdf"}, data=pdf)
    else:
        sys.exit("Pass a PDF file or HTTP(S) URL.")
    file_id = file.json()["file_id"]
    print(f"Uploaded {file_id}", file=sys.stderr)
    wait_for(f"/files/{file_id}", "available")
    return file_id


def run_job(path, request):
    """Submit once and print the Job ID so interrupted runs can be checked later."""
    job_id = api("POST", API_BASE + path, json=request).json()["job_id"]
    print(f"Accepted {job_id}", file=sys.stderr)
    return wait_for(f"/jobs/{job_id}", "succeeded")


def wait_for(path, target):
    for _ in range(300):
        item = api("GET", API_BASE + path).json()
        if item["state"] == target:
            return item
        if item["state"] == "rejected":
            sys.exit(f"File rejected: {item['rejection']}")
        if item["state"] == "failed":
            sys.exit(f"{item['failure']['code']}: {item['failure']['message']}")
        if item["state"] == "cancelled":
            sys.exit("Job cancelled")
        time.sleep(2)
    sys.exit(f"Stopped polling. Check GET {path} before resubmitting.")
