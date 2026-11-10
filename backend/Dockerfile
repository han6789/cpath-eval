FROM python:3.11-slim
WORKDIR /app
COPY pyproject.toml ./
COPY requirements.lock.txt ./
COPY requirements-engine.lock.txt ./
COPY app ./app
COPY seed ./seed
COPY tools ./tools
COPY alembic ./alembic
COPY alembic.ini ./
RUN pip install --no-cache-dir -r requirements.lock.txt \
    && pip install --no-cache-dir --no-deps -r requirements-engine.lock.txt \
    && pip install --no-cache-dir --no-deps . \
    && mkdir -p /data/knowledge_engine \
    && chown -R 10001:10001 /data
USER 10001
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
