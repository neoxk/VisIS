FROM python:3.12-slim AS base
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /app
COPY pyproject.toml ./
COPY src ./src
RUN pip install --no-cache-dir ".[server]"
EXPOSE 8100
CMD ["visis-files"]

# `bin/sim app apps/files run --rm test`: unit tests + checks against the sim datasets
FROM base AS test
RUN pip install --no-cache-dir pytest
COPY tests ./tests
CMD ["python", "-m", "pytest", "-q", "-p", "no:cacheprovider", "-rs"]
