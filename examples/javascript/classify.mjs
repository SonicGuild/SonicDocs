// Run from examples/ with: node javascript/classify.mjs invoice.pdf
import { runJob, upload } from './client.mjs';

const ROUTING = [
  { category: 'invoice', criteria: ['amount due', 'payment terms', 'bill to'] },
  { category: 'receipt', criteria: ['paid in full', 'card ending', 'change given'] },
  { category: 'other' }, // a catch-all without Criteria
];

const fileId = await upload();
const job = await runJob('/classify', {
  file_id: fileId,
  classification_schema: ROUTING,
});

// Apply the review rule. A confidence is the share of a Category's Criteria that
// hold. Even a score of 1.0 can accompany a wrong label.
const { result, response_confidence: confidence } = job.classify.classification;
const scored = confidence?.categories ?? [];
const own = scored.find((entry) => entry.category === result.category);
const review =
  !own || own.confidence < 0.7 || scored.some((entry) => entry !== own && entry.confidence >= own.confidence);
console.log(review ? `${result.category}: send to review` : `${result.category}: route to the ${result.category} queue`);
