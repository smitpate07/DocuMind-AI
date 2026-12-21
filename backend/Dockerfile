# One image, three roles (api | worker | migrate) selected by the container command.
FROM python:3.12-slim-bookworm AS build
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
WORKDIR /src
COPY pyproject.toml ./
COPY app ./app
ARG EXTRAS=""
RUN python -m venv /venv && /venv/bin/pip install --upgrade pip \
 && /venv/bin/pip install ".${EXTRAS:+[$EXTRAS]}"

FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PATH="/venv/bin:$PATH"
RUN groupadd --system --gid 10001 app && useradd --system --uid 10001 --gid app --home /app app
WORKDIR /app
COPY --from=build /venv /venv
COPY --chown=app:app alembic.ini ./
COPY --chown=app:app alembic ./alembic
COPY --chown=app:app app ./app
# ECS mounts an empty volume on /tmp (the root filesystem is read-only). On Fargate that volume is owned
# by root unless the image declares the path as a VOLUME: then it keeps the ownership set here, so the
# non-root user can write temp files (Celery's prefork pool needs them to start).
RUN chown app:app /tmp && chmod 1777 /tmp
VOLUME ["/tmp"]
USER 10001
EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*", "--no-server-header"]
