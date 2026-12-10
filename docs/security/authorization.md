# Authorization security

**Status:** Planned design.

Default deny. Separate USER and ADMIN roles and enforce permissions on the server for every protected endpoint. Derive account identity from verified authentication. Check ownership for saved jobs, applications, preferences, notifications and subscriptions. Never trust user IDs or roles supplied by clients.

Socket.IO room membership must be authorized, not derived from unverified client input. Restrict administrative queue and source actions and audit who performed them. Test anonymous, cross-account, ordinary user and admin access paths, including invalid IDs and mass assignment attempts.
