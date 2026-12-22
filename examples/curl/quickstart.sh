#!/usr/bin/env bash
# Run from examples/ with: bash curl/quickstart.sh invoice.pdf
source "$(dirname "$0")/client.sh" || exit 1

OUT=${SONIC_OUTPUT_DIR:-sonic-output}
mkdir -p "$OUT"
FILE_ID=$(upload "$1")
REQUEST=$(jq -n --arg file "$FILE_ID" '{
  file_id: $file,
  profile: "sonic-flash",
  export: ["txt", "json"]
}')
JOB=$(run_job /parse "$REQUEST")

# The manifest lists the available Results. Each one has its own signed download URL.
RESULTS="/jobs/$(jq -er .job_id <<<"$JOB")/results"
MANIFEST=$(api "$RESULTS")
for NAME in document.txt document.json; do
  jq -e --arg name "$NAME" '.results[$name]' <<<"$MANIFEST" >/dev/null
  URL=$(api "$RESULTS/$NAME" | jq -er .url)
  # Use a separate request so the API key stays off storage requests.
  curl --disable -fsS --max-time 120 --proto '=http,https' -o "$OUT/$NAME" "$URL"
  echo "Saved $OUT/$NAME"
done
