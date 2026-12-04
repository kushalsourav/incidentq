---
inclusion: always
---
# IncidentIQ product steering

- Source of truth: `docs/product-vision.md`; committed scope: `docs/ROADMAP.md`.
- Product: find infrastructure failures, diagnose with evidence, independently evaluate the investigation, feed failures back into Kiro for reviewed improvements and regression tests.
- Current phase: submission freeze. The full loop is built (one Run: investigate, referee, repair, improver, validator, test, gate, approval, re-run). Do not misrepresent unimplemented or unverified features.
- Primary user: SRE/developer investigating real failures, plus AI engineer verifying RCA reliability.
- Value: the application does not just produce a plausible RCA; it tests the claim and preserves evidence/reproducibility.
- Hackathon: Frankenstein; ensure Kiro is used meaningfully, keep `.kiro/` at repository root, preserve actual work and execution evidence.
