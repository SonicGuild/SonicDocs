// Run from examples/ with: node javascript/extract.mjs invoice.pdf
import { runJob, upload } from './client.mjs';

const INSTRUCTIONS = {
  schema: {
    type: 'object',
    properties: {
      invoice_number: { type: ['string', 'null'], description: 'Invoice identifier printed at the top' },
      total: { type: ['number', 'null'], description: 'Final amount due including tax' },
      line_items: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            description: { type: ['string', 'null'] },
            amount: { type: ['number', 'null'] },
          },
        },
      },
    },
  },
  system_prompt: 'Read the invoice. Do not calculate amounts that are not printed.',
};

const fileId = await upload();
const job = await runJob('/extract', {
  file_id: fileId,
  instructions: INSTRUCTIONS,
  settings: { citations: { enabled: true } },
});

// Print the extracted result and usage.
console.log(JSON.stringify({ result: job.extract.result, usage: job.extract.usage }, null, 2));
