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

# Default entrypoint supports PA#3 Criterion 6 marking command:
#   docker run --rm --network none -e MODEL_OFF=1 -v /path/to/dataset:/data:ro -v /path/to/out:/out leetkob-checker --dataset /data --output /out/predictions.jsonl
ENTRYPOINT ["leetkob-check"]
