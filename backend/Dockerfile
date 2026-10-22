FROM python:3.11-slim
WORKDIR /app
COPY pyproject.toml ./
COPY requirements.lock.txt ./
COPY app ./app
COPY seed ./seed
COPY alembic ./alembic
COPY alembic.ini ./
RUN pip install --no-cache-dir -r requirements.lock.txt && pip install --no-cache-dir --no-deps .
USER 10001
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
