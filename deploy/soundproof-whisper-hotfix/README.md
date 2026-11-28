# Soundproof Whisper startup hotfix

The deployed legacy image assigns `intents.message_content` unconditionally,
but the Discord library in that image does not provide that intent attribute.
This overlay guards the assignment for compatibility; voice-state and other
supported intents remain unchanged.

The Python application source is not tracked in this workspace. The overlay
therefore pins the deployed image and fails its build if the expected
assignment is absent or ambiguous.

Build and push without changing app configuration, then update the IAD
machine using its existing Fly configuration and secrets:

```powershell
fly deploy --config deploy/soundproof-whisper-hotfix/fly.toml --build-only --push --remote-only --image-label soundproof-whisper-intents-fix-20261110-1 .
fly machine update 8111121a2d0528 --app soundproof-whisper --image registry.fly.io/soundproof-whisper:soundproof-whisper-intents-fix-20261110-1 --yes
```
