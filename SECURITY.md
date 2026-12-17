# Security

Please report vulnerabilities privately via GitHub's **Report a vulnerability** button (Security tab), not in public issues.

How the hosted version handles your data:
- Projects stay in your browser (IndexedDB). They are sent to the server only to compile, then deleted.
- API keys stay in your browser and pass through the proxy per request; they are never stored or logged.
- The compiler runs Tectonic with `--untrusted` (no shell escape), an empty environment, and refuses sources that reference system paths.
