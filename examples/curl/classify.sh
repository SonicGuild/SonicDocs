#!/usr/bin/env bash
# Run from examples/ with: bash curl/classify.sh invoice.pdf
source "$(dirname "$0")/client.sh" || exit 1

FILE_ID=$(upload "$1")
REQUEST=$(jq -n --arg file "$FILE_ID" '{
  file_id: $file,
  classification_schema: [
    {category: "invoice", criteria: ["amount due", "payment terms", "bill to"]},
    {category: "receipt", criteria: ["paid in full", "card ending", "change given"]},
    {category: "other"}
  ]
}')
JOB=$(run_job /classify "$REQUEST")

# Apply the review rule: review when the winner has no Criteria, its confidence
#    (the share of its Criteria that hold) is below 0.7, or another is as high.
jq -r '
  .classify.classification as $c
  | $c.result.category as $winner
  | ($c.response_confidence.categories // []) as $scored
  | ([$scored[] | select(.category == $winner)] | first) as $own
  | if $own == null or $own.confidence < 0.7
       or any($scored[]; .category != $winner and .confidence >= $own.confidence)
    then "\($winner): send to review"
    else "\($winner): route to the \($winner) queue"
    end' <<<"$JOB"
