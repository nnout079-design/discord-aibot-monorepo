FROM python:3.12-slim
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Voice models are not baked in - mount them at /app/voices or fetch on
# first boot. See README for the model download step.
RUN mkdir -p /app/voices /app/audio-samples

COPY . .
CMD ["python", "main.py"]
