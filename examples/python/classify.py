"""Run from examples/ with: python python/classify.py invoice.pdf"""

from client import run_job, upload

ROUTING = [
    {"category": "invoice", "criteria": ["amount due", "payment terms", "bill to"]},
    {"category": "receipt", "criteria": ["paid in full", "card ending", "change given"]},
    {"category": "other"},  # a catch-all without Criteria
]

file_id = upload()
job = run_job("/classify", {
    "file_id": file_id,
    "classification_schema": ROUTING,
})


# Apply the review rule. A confidence is the share of a Category's Criteria that
# hold. Even a score of 1.0 can accompany a wrong label.
def needs_review(classification):
    winner = classification["result"]["category"]
    scored = (classification["response_confidence"] or {}).get("categories", [])
    shares = {entry["category"]: entry["confidence"] for entry in scored}
    if winner not in shares or shares[winner] < 0.7:
        return True
    return any(share >= shares[winner] for name, share in shares.items() if name != winner)


classification = job["classify"]["classification"]
winner = classification["result"]["category"]
print(f"{winner}: send to review" if needs_review(classification) else f"{winner}: route to the {winner} queue")
