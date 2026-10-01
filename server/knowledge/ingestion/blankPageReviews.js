// Visual inspection on 2026-09-02: these exact original PDF pages contain only
// white space/scanner specks. This is NOT a generic exemption for weak OCR pages.
// A changed physical source hash invalidates the review automatically.
const reviews = new Map([
  ['db37f328808e0cba50ea651d5762d1fc7c6f983b10b7599720c983bf228c2abe', [46, 48]]
]);
export function reviewedBlankPages(contentHash) {
  return reviews.get(contentHash) || [];
}
