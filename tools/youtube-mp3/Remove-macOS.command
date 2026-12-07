#!/bin/sh
# Remove only Lesson Loop's managed helper and its login entry for this user.
set -eu
cd "$(dirname "$0")"
exec /bin/sh ./Install-macOS.command remove
