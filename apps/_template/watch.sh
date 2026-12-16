#!/bin/sh
# Demo only: log finished uploads in the inbox. Real routing replaces this.
umask "${UMASK:-002}"
echo "$(date -Is) watcher as $(id -u):$(id -g) on $WATCH" | tee -a /data/watcher.log
inotifywait -m -r -e close_write,moved_to --format '%e|%w%f' "$WATCH" | while IFS='|' read -r ev path; do
  echo "$(date -Is) $ev $path ($(stat -c %s "$path" 2>/dev/null || echo ?) B)" | tee -a /data/watcher.log
done
