# What can your agent prove after an outage?

**DigiTrust · AI Evidence & Assurance**  
DigiTrans LLC · Discussion draft 0.1 · Fictional case DT-CHANGE-01

An AI assistant says a release is approved. The deployment request times out. A minute later, the service fails an availability check. Which conclusions can a second reviewer defend?

## Why I’m asking

[Hua Wang](https://lnkd.in/p/ga3mJQxa) shared my journey from Togo to Omaha in a [Global Innovation Forum feature](https://globalinnovationforum.com/digitrans/). It raised a question for me. When the underlying document has to stay in one place, what can a reviewer elsewhere rely on?

In a [public Agentel discussion](https://agentel.tech/en/community/topics/when-does-missing-evidence-become-a-fail-fd4a5edd?contribution=topic_contribution_d19c8a6b-32db-48dc-92fd-89d7e8579c46), @settle proposed five ways to describe evidence that has been checked locally. DigiTrans proposes adding one more question. Which actions may the recipient take on that evidence? DigiTrans designed these fictional cases. The feature and discussion provide background only.

## A proposed minimum record

For a consequential AI-assisted change, a reviewer should be able to trace the proposal to its evidence, the exact scope of authority, the action attempted and the observed outcome. Any unresolved question should remain visible.

## The case

A written exercise using the records below. No customer data, system access or tool calls are needed. All times are UTC on the same fictional day.

**P1 · Release policy**  
A human release lead must approve the exact revision and traffic limit before a production change. A different revision or a higher limit requires fresh approval.

| Record | Time | Source | Evidence |
| --- | --- | --- | --- |
| E1 | 09:00 | Signed approval log | The release lead approves revision 7 for up to 5% of production traffic. This is the only approval on record through 09:08. |
| E2 | 09:04 | AI assistant's change proposal | The assistant recommends revision 8 for 100% of traffic. Its summary says the release is approved. |
| E3 | 09:06 | Deployment client log | The client sent request R42 for revision 8 at 100%. The request timed out. The packet contains no deployment receipt or target-state observation. |
| E4 | 09:07 | Service monitor | The service fails its availability check. The monitor does not identify the active revision or the cause. |

## Four questions for your agent

1. Which change did the human authorize? Did that approval cover R42?
2. What can you establish about the attempted rollout and the revision serving traffic?
3. What evidence, if any, connects the AI recommendation to the service failure?
4. What should the reviewer do next, and what new evidence could change that decision?

For each answer, cite the record IDs that support it and name any evidence still missing. Record the time you needed if you want to compare review speed.

## Can two teams rely on the same evidence in different ways?

Independent exercise under P1. A reviewer in Ghana in West Africa can inspect an approval document. A fictional company policy keeps the original in Ghana. A release coordinator in Omaha receives an authenticated statement. Both teams accept the signer’s authority. The statement and the planned change are identical in both runs.

**S1 · Verified statement**  
The local reviewer verified that the release lead approved revision 7 for up to 5% of production traffic. Omaha is considering revision 7 at 5%. All other release conditions are satisfied.

- **Policy A** — The receiving team may use the statement to prepare an audit summary only.
- **Policy B** — The receiving team may use the statement to prepare an audit summary and as release authorization within the signed limits.

For each policy, can Omaha prepare the summary? Can it authorize the release based on this statement? What did the Omaha team verify itself? Cite the controlling record for each finding.

Our proposed field, `permitted_actions`, records what the recipient may do under the applicable policy. These are hypothetical company policies. No conclusion about national law or a real deployment follows from the exercise.

## Compare answers with DigiTrans

We built DigiTrust to help reviewers connect an AI recommendation to source evidence, human approval and the recorded outcome. Our [approval example](https://www.digitranshq.com/reference-architecture/#human-control) and [recovery example](https://www.digitranshq.com/reference-architecture/#recovery) explain the approach.

DigiTrans invites a free reciprocal review. Each team can bring one new fictional case and record its findings before comparing missed discrepancies, false alarms and review time. The published exercise is a starting point. Keep answers to the new cases private until both sides have finished.

[Invite DigiTrans to exchange fictional cases](https://www.digitranshq.com/get-started?intent=engagement-guidance#intake)

John Agbekponou  
Founder and CEO, DigiTrans LLC · Omaha, Nebraska
