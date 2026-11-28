ARG BASE_IMAGE=registry.fly.io/discord-lkeff-listen-bot:deployment-01M5YB9D6AT6ENSDQP9GRN6V3S
FROM ${BASE_IMAGE}

USER root
COPY deploy/lkeff-python-hotfix/patch_runtime.py /tmp/patch_runtime.py
RUN python /tmp/patch_runtime.py && rm /tmp/patch_runtime.py
USER 1001
