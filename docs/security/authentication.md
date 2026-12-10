# Authentication security

**Status:** Planned design.

Use bcryptjs with an appropriate measured work factor, strong password policy and generic authentication failures. Issue short-lived JWT access tokens and rotating refresh credentials; store refresh token hashes, expiry and revocation state. Verify signature, algorithm, issuer/audience and expiry as applicable. Handle refresh replay and concurrent rotation explicitly.

Use Secure, HttpOnly and appropriate SameSite cookies in production where cookie authentication is chosen; protect state-changing requests from CSRF. Do not put long-lived credentials in browser storage. OAuth requires validated state, trusted redirect URIs and secure account linking. Password reset tokens must be single-use, hashed and time-limited. Rate-limit authentication and reset endpoints. Never log credentials.
