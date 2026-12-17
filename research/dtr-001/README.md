# What a late acknowledgment proves

**DigiTrans Research · DTR-001 · Version 1.0 · 17 December 2026**

A review of AMEP case k12 and the risk of duplicate queue entries

[Report (PDF)](DigiTrans-Research-DTR-001.pdf) · [DigiTrans Research](https://www.digitranshq.com/research/)

A queueing call was observed at t = 120. The required acknowledgment was recorded at t = 130. The receipt counts, but it came too late to establish that the prerequisite was met when the call occurred. Retrying without checking the queue could create a duplicate.

## Compare the proposed cases

Case | Acknowledgment | Receipt status | Queueing call at t = 120
--- | --- | --- | ---
k10 | Missing | No receipt | Unresolved
k11 | t = 115 | Counts | Preserved
k12 | t = 130 | Counts | Unresolved

The receiving host signed both events using one clock. In k12, the underlying assessment remains preserved. The queueing call is unresolved under I7 because the required receipt came after the call. To show a violation here, a reviewer would need the gate’s signed decision allowing that exact call through without the required acknowledgment.

## Reviewer guidance

1. **Match the request.** Look up the original request ID in the receiving queue. Compare the task, file and recipient before treating a record as a match.
2. **Check the outcome.** If the queue confirms the original entry, track it. A recorded call alone does not establish that the queue accepted the file.
3. **Keep uncertainty visible.** If the record is missing, stale or ambiguous, pause and reconcile with the receiver. A late receipt alone does not authorize a resend.

## Reproduce the comparison

We compared the proposed standalone acknowledgment examples in two consecutive revisions of AMEP’s expected.json file. We matched the 15 cases by key and compared every field within each case, including the result for each call and the reasons for any gaps.

Run `python3 verify.py` with Python 3 and internet access. The script downloads the two pinned JSON files from GitHub. To work offline, run `python3 verify.py before.json after.json` with those revisions of `interop/standalone-acknowledgment/expected.json` in chronological order.

Only the explanations in k10, k12 and k13 changed. All 15 verdicts and all per-call results stayed the same. After public discussion with Brennan Zambo and DigiTrans, the maintainer adopted DigiTrans’s wording for k12 and clarified the evidence needed for a violation.

The examples describe expected behavior. This review did not run an AMEP verifier, send a file or measure duplicate rates. The maintainer confirmed a documentation change. No product certification, endorsement or peer review is implied.

## Sources

- [Prior case file · 49dbef3](https://github.com/stafordtituss/amep/blob/49dbef368f85868b5e5a18b70ca87409a22ee21b/interop/standalone-acknowledgment/expected.json)
- [Revision · a6c5d4f](https://github.com/stafordtituss/amep/commit/a6c5d4f3ece3740898d271e4c124dd66520280a0)
- [Brennan Zambo’s review](https://github.com/stafordtituss/amep/issues/212#issuecomment-7793151847)
- [DigiTrans proposal](https://github.com/stafordtituss/amep/issues/212#issuecomment-7793363431)
- [Maintainer confirmation](https://github.com/stafordtituss/amep/issues/212#issuecomment-7814454581)

## Suggested citation

DigiTrans LLC (2026). What a late acknowledgment proves. DigiTrans Research, technical report DTR-001, version 1.0. December 17, 2026. https://www.digitranshq.com/research/

© 2026 DigiTrans LLC. All rights reserved. Reading, linking and citation are permitted. This notice covers the report only. Third-party materials remain subject to their own terms.
