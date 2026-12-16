#!/bin/sh
# Create the simulated pool layout from /conf/datasets.conf and apply TrueNAS-like
# ownership + inheritable ACLs. Runs as root inside the tools container. Idempotent:
# only the listed dataset/dir nodes are touched, never existing files.
set -eu
: "${SHARE_GID:?}" "${APPS_UID:?}" "${APPS_GID:?}" "${HOST_UID:?}"

acl_shared="u::rwx,g::rwx,o::r-x,g:${SHARE_GID}:rwx,u:${APPS_UID}:rwx,u:${HOST_UID}:rwx,m::rwx"
acl_app="u::rwx,g::rwx,o::---,u:${HOST_UID}:rwx,m::rwx"

grep -vE '^\s*(#|$)' /conf/datasets.conf | while read -r kind path _rest; do
  d="/mnt/$path"
  mkdir -p "$d"
  case "$path" in
    */apps|*/apps/*)  # private app data: owned by the TrueNAS apps user
      chown "${APPS_UID}:${APPS_GID}" "$d"; chmod 0770 "$d"
      setfacl -m "$acl_app" "$d"; setfacl -d -m "$acl_app" "$d" ;;
    */*/*)            # shared datasets and folders below them
      chown "0:${SHARE_GID}" "$d"; chmod 2775 "$d"
      setfacl -m "$acl_shared" "$d"; setfacl -d -m "$acl_shared" "$d" ;;
    *)                # pool root / top-level dataset: traversable only
      chmod 0755 "$d" ;;
  esac
  printf '  %-8s /mnt/%s\n' "$kind" "$path"
done
# parents created implicitly by mkdir -p (e.g. /mnt/tank) must stay traversable
chmod 0755 /mnt/* 2>/dev/null || true
