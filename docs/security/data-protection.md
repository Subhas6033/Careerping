# Data protection

Protect Atlas and Redis credentials; use least privilege and keep TLS verification enabled. Keep Redis bound to localhost for development and private networks in production. Redact secrets and unnecessary personal data from Pino logs, queue payloads and error reports.

Validate external data with provider schemas. Treat job descriptions and links as untrusted; sanitize rendered HTML, allow safe URL schemes and protect collectors from SSRF using approved hosts and address restrictions. Bound response size, timeouts and redirects. Respect source licenses and user notification consent.

Define data retention, deletion and export policies before production. Encrypt backups, restrict access, test restores and document incident response. Do not include real personal data in fixtures or shared ChatGPT project files.
