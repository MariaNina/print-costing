// The four quote-step views for the shell's renderRoute (keys = QUOTE_STEPS paths).
import { renderNewQuote, installNewQuoteHandlers } from './new-quote.js';
import { renderReview } from './review.js';
import { renderDetails } from './details.js';
import { renderResult } from './result.js';

export const quoteViews = Object.freeze({
  new: renderNewQuote,
  review: renderReview,
  details: renderDetails,
  result: renderResult,
});

/** Page-wide listeners (Ctrl+V paste and drop on step 1). Call once at boot. */
export function installQuoteHandlers(doc = document) {
  installNewQuoteHandlers(doc);
}
