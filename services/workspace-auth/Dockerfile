FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
ENV NODE_ENV=production
WORKDIR /srv/workspace-auth
COPY --chmod=0644 package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY --chmod=0644 *.mjs feature-flags.json ai-models.json ./
USER node
# Fail the build if the runtime UID cannot load the server or its route modules.
# No session, SMTP or database credentials are needed for this check.
RUN node --check main.mjs && node --input-type=module -e \
  "await Promise.all(['auth','smtp','telemetry'].map(name => import('./' + name + '.mjs')))"
EXPOSE 8080
ENTRYPOINT ["node", "main.mjs"]
CMD ["serve"]
