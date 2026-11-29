FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY apps/checker/requirements.txt /app/apps/checker/requirements.txt
RUN pip install --no-cache-dir -r /app/apps/checker/requirements.txt

COPY apps/checker /app/apps/checker
RUN pip install --no-cache-dir --no-deps -e /app/apps/checker

RUN useradd -m -u 10001 checker
USER checker

# Default entrypoint supports PA#3 Criterion 6 marking command:
#   docker run --rm --network none -e MODEL_OFF=1 -v /path/to/dataset:/data:ro -v /path/to/out:/out leetkob-checker --dataset /data --output /out/predictions.jsonl
ENTRYPOINT ["python", "-m", "leetkob_checker.cli"]
