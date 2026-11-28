ARG BASE_IMAGE=registry.fly.io/soundproof-whisper:deployment-01M038CD0V3WBMJG24M2SBM33W
FROM ${BASE_IMAGE}

USER root
COPY deploy/soundproof-whisper-hotfix/patch_runtime.py /tmp/patch_runtime.py
RUN python /tmp/patch_runtime.py && rm /tmp/patch_runtime.py
