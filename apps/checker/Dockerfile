FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app
COPY pyproject.toml ./
COPY leetkob_checker ./leetkob_checker
RUN pip install .

RUN useradd --system --uid 10001 --no-create-home checker
USER checker

ENTRYPOINT ["leetkob-check"]
