import os
import re
import sys
import tempfile
from pathlib import Path


def save_token(env_file: Path, token: str):
    if not re.fullmatch(r"[a-zA-Z0-9._~+/-]+", token):
        raise ValueError("Invalid Yandex Music token format")

    key = "YANDEX_MUSIC_TOKEN="
    original = env_file.read_text(encoding="utf-8")
    config = "".join(line for line in original.splitlines(keepends=True) if not line.startswith(key))
    if config and not config.endswith("\n"):
        config += "\n"
    config += f"{key}{token}\n"
    mode = env_file.stat()

    with tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=env_file.parent, prefix=".club-env-", delete=False
    ) as temporary:
        path = Path(temporary.name)
        try:
            os.fchown(temporary.fileno(), mode.st_uid, mode.st_gid)
            os.fchmod(temporary.fileno(), mode.st_mode & 0o777)
            temporary.write(config)
            temporary.close()
            path.replace(env_file)
        finally:
            path.unlink(missing_ok=True)


if __name__ == "__main__":
    save_token(Path("/opt/club/.env"), sys.stdin.read().strip())
