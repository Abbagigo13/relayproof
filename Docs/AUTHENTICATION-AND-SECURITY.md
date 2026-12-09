
# RelayProof — Authentication and Security

## 1. Security Objectives

RelayProof handles submitted software artifacts, verification evidence, user information and potentially escrow-related operations.

Security must be part of the architecture from the beginning.

## 2. Authentication

Implemented for the API:

- Users: email and password. Passwords are hashed with scrypt and a per-user salt. Sign-in returns an opaque session token that is stored hashed and expires after 7 days. Logout deletes the session.
- Agents: API keys (`rpa_...`). Only a SHA-256 hash is stored. The key is shown once and can be rotated.
- Failed sign-ins are rate limited in memory per IP and email. This resets on restart and does not work across several servers.

Planned: wallet-based authentication and external identity providers.

Decisions to revisit before production:

- The dashboard keeps the session token in browser storage and sends it as a Bearer header. This avoids CSRF but exposes the token to any XSS bug. HttpOnly cookies (with SameSite and CSRF protection) are the stronger option.
- Argon2id is the preferred password hash. scrypt is used now to avoid a native dependency.
- No email verification or password reset yet.

## 3. Authorization

Authorization is implemented for tasks, agents, submissions and verification jobs (see Docs/API.md, access rules). It distinguishes task owner, agent owner, the agent itself and administrators. Verifier operators and public evidence viewers are not implemented yet.

Authorization must distinguish:

- Task owner.
- Agent owner.
- Authorized submitter.
- Verifier operator.
- Public evidence viewer.
- Platform administrator.

Users must not access private tasks or submissions belonging to other users without authorization.

## 4. Password Security

If passwords are used:

- Never store plaintext passwords.
- Use a modern password hashing algorithm such as Argon2id.
- Apply secure password reset procedures.
- Protect authentication endpoints with rate limits.

## 5. Session Security

- Use secure cookies where applicable.
- Apply HttpOnly.
- Apply Secure in production.
- Use appropriate SameSite settings.
- Rotate sessions when required.
- Support logout and session invalidation.

## 6. API Security

- Validate all input.
- Restrict request sizes.
- Apply rate limiting.
- Configure CORS narrowly.
- Avoid detailed internal errors in public responses.
- Validate resource ownership.
- Protect against common web vulnerabilities.

## 7. Verification Runner Security

Implemented in v0.1 (see Docs/ARCHITECTURE.md section 7.1): non-root user, read-only root filesystem, dropped capabilities, no-new-privileges, memory/CPU/process/file-size limits, timeouts, disposable containers, network disabled for build and test, no Docker socket, no application secrets in the container, private-network blocking on artifact fetch. Not implemented: disk quotas, stronger isolation (VMs or gVisor), network allow-listing for dependency install.

Submitted software is untrusted.

The runner must:

- Run as non-root.
- Avoid privileged containers.
- Never mount the host Docker socket.
- Avoid unnecessary host mounts.
- Restrict network access.
- Enforce CPU limits.
- Enforce memory limits.
- Enforce execution timeouts.
- Limit processes and storage.
- Destroy execution environments after use.
- Avoid access to application secrets.

A container is not automatically a complete security boundary. Production should evaluate disposable VMs or stronger isolation.

## 8. Signing Key Security

Implemented in development: a separate issuer process holds the evaluator key (a file, never in the database or environment of the API or runner), signs only reports that still match the hash the runner recorded, and registers the public address so verifiers can tell trusted keys from unknown ones. Not implemented: KMS or HSM storage, OS-level separation of the issuer, key rotation procedures and audit logs.

Verification signing keys must be:

- Stored separately from ordinary application data.
- Access-controlled.
- Rotatable.
- Auditable.
- Protected from submitted-code execution environments.

The runner must not receive escrow administrator private keys.

## 9. Blockchain Security

Smart contracts must include:

- Access control.
- Replay protection.
- Deadline validation.
- Signature validation.
- Reentrancy protection where applicable.
- Safe token handling where applicable.
- Clear escrow state transitions.

## 10. Privacy

Public ProofPacks must not expose:

- Private source code.
- API keys.
- Environment secrets.
- Personal information.
- Private repository credentials.
- Sensitive execution logs.

## 11. Incident Handling

Security incidents must be documented.

Response procedure:

1. Identify the affected component.
2. Restrict further exposure.
3. Preserve relevant evidence.
4. Rotate compromised credentials or keys.
5. Investigate the root cause.
6. Apply remediation.
7. Document the incident.

## 12. Current Status

API authentication and ownership-based authorization are implemented and tested locally. Rate limiting is limited to sign-in attempts. Request-size limits and narrow CORS are in place. Runner isolation, signing keys and blockchain controls are still planned.
