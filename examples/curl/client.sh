# Shared by the Bash examples. Source this file with the input argument in $1.
set -euo pipefail

if [[ $# -ne 1 || $1 == --help ]]; then
  echo "Usage: bash $0 <file.pdf | https://...>" >&2
  if [[ ${1:-} == --help ]]; then exit 0; fi
  exit 2
fi
: "${SONIC_API_BASE:?Set SONIC_API_BASE. See examples/README.md.}"
: "${SONIC_API_KEY:?Set SONIC_API_KEY. See examples/README.md.}"
API_BASE=${SONIC_API_BASE%/}

# Supply the API key via stdin to keep it out of curl's command line.
api() {
  local path=$1 reply code body
  shift
  reply=$(printf 'Authorization: Bearer %s\n' "$SONIC_API_KEY" |
    curl --disable -sS --max-time 600 -H @- -w '%{http_code}' "$@" "$API_BASE$path") || return
  code=${reply: -3}
  body=${reply%???}
  if [[ $code != 2?? ]]; then
    echo "HTTP $code: $(jq -r '.code // "Request failed"' <<<"$body" 2>/dev/null)" >&2
    return 1
  fi
  printf '%s\n' "$body"
}

wait_for() {
  local path=$1 target=$2 item state attempt
  for ((attempt=0; attempt<300; attempt++)); do
    item=$(api "$path") || return
    state=$(jq -er .state <<<"$item") || return
    case "$state" in
      "$target") printf '%s\n' "$item"; return ;;
      rejected) jq -r '"File rejected: \(.rejection)"' <<<"$item" >&2; return 1 ;;
      failed) jq -r '.failure | "\(.code): \(.message)"' <<<"$item" >&2; return 1 ;;
      cancelled) echo "Job cancelled" >&2; return 1 ;;
      *) sleep 2 ;;
    esac
  done
  echo "Stopped polling. Check GET $path before resubmitting." >&2
  return 1
}

upload() {
  local source=$1 payload file_id
  case "$source" in
    http://*|https://*)
      payload=$(jq -n --arg url "$source" '{url: $url}') || return
      file_id=$(api /files -H 'Content-Type: application/json' --data "$payload" | jq -er .file_id) || return ;;
    *.[pP][dD][fF])
      file_id=$(api /files -H 'Content-Type: application/pdf' --data-binary "@$source" | jq -er .file_id) || return ;;
    *) echo "Pass a PDF file or HTTP(S) URL." >&2; return 2 ;;
  esac
  echo "Uploaded $file_id" >&2
  wait_for "/files/$file_id" available >/dev/null || return
  echo "$file_id"
}

# Only submit once. If polling stops, use the printed ID to look up the Job.
run_job() {
  local job_id
  job_id=$(api "$1" -H 'Content-Type: application/json' --data "$2" | jq -er .job_id) || return
  echo "Accepted $job_id" >&2
  wait_for "/jobs/$job_id" succeeded
}
