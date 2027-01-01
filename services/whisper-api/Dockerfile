FROM python:3.11-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends git libgomp1 ffmpeg \
    && rm -rf /var/lib/apt/lists/*
COPY requirements.txt ./
RUN pip install --no-cache-dir torch==2.10.0 --index-url https://download.pytorch.org/whl/cpu \
    && pip install --no-cache-dir -r requirements.txt \
    && pip install --no-cache-dir --no-deps git+https://github.com/openai/whisper.git@86098128c0b4f24f0e2aa2994de830614b474227
COPY app.py run.py ./
COPY tests ./tests
RUN python -m unittest discover -s tests \
    && python -c "import whisper; whisper.load_model('base.en', device='cpu', download_root='/app/models')"
RUN useradd --system --uid 1001 whisperuser && chown -R whisperuser:whisperuser /app
USER whisperuser
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 NUMBA_CACHE_DIR=/tmp/numba WHISPER_MODEL=base.en
EXPOSE 8201
CMD ["python", "run.py"]
