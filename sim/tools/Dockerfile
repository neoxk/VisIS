# Helper image for the simulator: tree init, fixture generation, SMB drops, selftest.
# Scripts are bind-mounted from sim/tools at runtime, so editing them needs no rebuild.
FROM python:3.12-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends smbclient inotify-tools acl fonts-dejavu-core tree \
 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir reportlab pikepdf pillow smbprotocol
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /tools
