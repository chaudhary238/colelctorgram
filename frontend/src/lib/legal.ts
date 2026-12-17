/**
 * Legal pages live on the website, not in the app (founder 2026-12-17): v9's in-app
 * LegalView reads the same legal-content.js the site uses, so linking out keeps one copy.
 * scorred.com/legal opens a document by its #id.
 */
export const LEGAL_BASE = "https://scorred.com/legal/";
export type LegalDoc = "terms" | "privacy";
export const legalUrl = (doc: LegalDoc) => `${LEGAL_BASE}#${doc}`;
export function openLegal(doc: LegalDoc) {
  window.open(legalUrl(doc), "_blank", "noopener,noreferrer");
}
