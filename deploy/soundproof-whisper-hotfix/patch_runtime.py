from pathlib import Path
import re


bot_file = Path("/app/bot.py")
source = bot_file.read_text(encoding="utf-8")
pattern = re.compile(r"(?m)^([ \t]*)intents\.message_content = True$")
patched, count = pattern.subn(
    lambda match: (
        f'{match.group(1)}if hasattr(intents, "message_content"):\n'
        f'{match.group(1)}    intents.message_content = True'
    ),
    source,
)
if count != 1:
    raise RuntimeError(f"Expected one message_content assignment in {bot_file}, found {count}.")

compile(patched, str(bot_file), "exec")
bot_file.write_text(patched, encoding="utf-8")
