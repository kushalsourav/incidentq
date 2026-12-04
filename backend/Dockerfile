# IncidentIQ backend (FastAPI). Prepared for a demo deployment; NOT deployed. See docs/DEPLOYMENT.md and
# docs/SECURITY_REVIEW.md before exposing anything beyond localhost.
FROM python:3.12-slim AS base
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
WORKDIR /app
RUN useradd --create-home --uid 10001 incidentiq
COPY backend/requirements.txt backend/requirements.txt
RUN pip install -r backend/requirements.txt
COPY backend/ backend/
COPY datasets/controlled/ datasets/controlled/
COPY datasets/public/ datasets/public/
COPY datasets/external/ datasets/external/
RUN mkdir -p /data && chown incidentiq /data
COPY deploy/snapshot/incidentiq.demo.db /snapshot/incidentiq.demo.sqlite
USER incidentiq
WORKDIR /app/backend
ENV INCIDENTIQ_DB_PATH=/data/incidentiq.sqlite INCIDENTIQ_ENV_FILE=/run/secrets/incidentiq.env
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s CMD python -c "import urllib.request;urllib.request.urlopen('http://127.0.0.1:8000/health',timeout=4)"
# Bound to all interfaces inside the container only; compose keeps the port on an internal network.
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--proxy-headers", "--forwarded-allow-ips", "*"]
