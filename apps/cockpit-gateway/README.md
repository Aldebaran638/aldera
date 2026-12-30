# Cockpit Gateway

Aldera's optional external Cockpit adapter. It is not imported by the Mobile runtime and does not manage the Cockpit service lifecycle.

## Compatibility

- Node.js 22.18 or newer.
- Mobile plugin protocol v1.
- Plugin release `0.1.0`, manifest: `aldera/plugin.json`.
- The adapter exposes only the private local `GET /healthz` and authenticated `POST /invoke` endpoints.
- It requires an existing Cockpit-compatible local service and a private grant file. It does not contain model routing, account-pool management, or credential storage.

## Run

Prepare a 0700 private state directory and provide:

```bash
COCKPIT_WEB_PORT=18474 \
COCKPIT_MOBILE_GRANT=/private/path/mobile.grant \
COCKPIT_GATEWAY_TOKEN=$(openssl rand -hex 32) \
node gateway.mts
```

Install the `aldera/`接入包 in Aldera, connect the local gateway, and approve `cockpit:manage` or `quota:read` separately. The adapter rejects browser-origin requests and never returns its grant or bearer token. Stopping or uninstalling the plugin does not stop the external Cockpit service.

## Verification

The Mobile repository runs `test/cockpit-console-test.mts` against a private simulated service. The gateway source is checked with Node's strip-only syntax check; no network or production account is used.
