from pathlib import Path


def replace_once(path: Path, old: str, new: str) -> None:
    source = path.read_text(encoding="utf-8")
    count = source.count(old)
    if count != 1:
        raise RuntimeError(f"Expected one patch target in {path}, found {count}.")
    path.write_text(source.replace(old, new, 1), encoding="utf-8")


app_root = Path("/app/app")

replace_once(
    app_root / "utils" / "db_backends.py",
    '        pool = int(os.getenv("DATABASE_POOL_SIZE", "10"))',
    (
        '        if url.startswith("postgres://"):\n'
        '            url = "postgresql+asyncpg://" + url[len("postgres://"):]\n'
        '        elif url.startswith("postgresql://"):\n'
        '            url = "postgresql+asyncpg://" + url[len("postgresql://"):]\n'
        '        from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit\n'
        '        parsed_url = urlsplit(url)\n'
        '        query = urlencode([\n'
        '            (key, value)\n'
        '            for key, value in parse_qsl(parsed_url.query, keep_blank_values=True)\n'
        '            if key.lower() != "sslmode"\n'
        '        ])\n'
        '        url = urlunsplit(parsed_url._replace(query=query))\n'
        '        pool = int(os.getenv("DATABASE_POOL_SIZE", "10"))'
    ),
)

replace_once(
    app_root / "cogs" / "house_cog.py",
    '@commands.command(name="houseinfo", aliases=["house_info", "info"])',
    '@commands.command(name="houseinfo", aliases=["house_info"])',
)

replace_once(
    app_root / "cogs" / "house_cog.py",
    '@commands.command(name="setup", hidden=True)',
    '@commands.command(name="house-setup", aliases=["house_setup", "housesetup"], hidden=True)',
)

replace_once(
    app_root / "cogs" / "accessibility_cog.py",
    "from ..utils.user_preferences import (",
    "from utils.user_preferences import (",
)

replace_once(
    app_root / "cogs" / "accessibility_cog.py",
    "from ..utils.database_manager import (",
    "from utils.database_manager import (",
)

replace_once(
    app_root / "bot.py",
    '            if not accessibility_features[\'database_available\']:',
    (
        '            try:\n'
        '                db_health = await get_db_health()\n'
        '                accessibility_features["database_available"] = bool(\n'
        '                    db_health.get("database_available", False)\n'
        '                )\n'
        '            except Exception as e:\n'
        '                logger.warning(f"Database readiness check failed: {e}")\n'
        '            if not accessibility_features[\'database_available\']:'
    ),
)
