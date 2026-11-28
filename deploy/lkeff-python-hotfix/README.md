# Legacy lkeff Python bot hotfix

This image overlay applies compatibility fixes to the deployed Python
`discord-lkeff-listen-bot` image. The Python application source is not tracked
in this workspace, so the overlay intentionally pins the currently deployed
image and fails its build if an expected source line has changed:

- Normalize Fly's `postgres://` URL to SQLAlchemy's `postgresql+asyncpg://`
  dialect and discard the unsupported `sslmode` query argument before
  creating the async engine.
- Rename the hidden house `setup` command and remove the `info` alias from
  `houseinfo`, so they no longer conflict with `utility_cog`.
- Refresh database readiness from the database manager before deciding
  whether to skip the accessibility cog.
- Use top-level `utils` imports in `accessibility_cog`, matching how Discord
  loads the extension as `cogs.accessibility_cog`.

This is separate from the TypeScript `lkeff-listen-bot` package. When the
legacy Python source becomes available, migrate these fixes into that source
and replace the pinned-image overlay.

Build and publish from the repository root using the remote builder. Use
`--build-only` so the target app's existing runtime configuration is not
replaced by this build-only config, then update the existing machine image:

```powershell
fly deploy --config deploy/lkeff-python-hotfix/fly.toml --build-only --push --remote-only --image-label lkeff-python-hotfix-20261110-5 .
fly machine update 2870543fe46058 --app discord-lkeff-listen-bot --image registry.fly.io/discord-lkeff-listen-bot:lkeff-python-hotfix-20261110-5 --yes
```
