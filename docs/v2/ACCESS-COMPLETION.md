# Access and recovery

## Acceptance checks

| Boundary | Pass criteria | Outside the check |
| --- | --- | --- |
| Database backup functions | Reject foreign references and duplicate identifiers. A late insert failure leaves zero partial writes. A retry leaves existing records intact. Restore pauses newly recovered schedules and connectors. | Physical database recovery |
| Owner backup and restore routes | Authenticate legacy-shaped JSON, support encrypted downloads, reject changed data, wrong key and wrong tenant, and return safe errors. | Proxy and storage configuration |
| Administrative HTTP routes | Deletion requires a recent, single-use, session-bound approval for the right actor and exact target. No API token can approve. | Independent second person review |
| Client portal | Grant access to project summaries only. Reject access to other projects, downloads, jobs and mutations. Expiry and revocation block further reads. | External recipients and delivery |
