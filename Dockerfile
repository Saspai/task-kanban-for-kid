FROM python:3.13-slim
WORKDIR /app
COPY server.py push.py recur.py seed.py ./
COPY static ./static
ENV HOST=0.0.0.0 TASKS_DATA=/data PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
EXPOSE 8766
CMD ["python", "server.py"]
