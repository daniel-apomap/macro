FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
ENV NODE_ENV=production
WORKDIR /srv/workspace-sales
COPY --chmod=0644 package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
# Created first: a folder COPY creates itself would get the files' mode.
RUN mkdir shared
COPY --chmod=0644 *.ts ./
COPY --chmod=0644 shared/*.ts ./shared/
USER node
# Node strips the types itself. Fail the build if the runtime user cannot load
# the modules; this needs no credentials.
RUN node --input-type=module -e "await Promise.all(['routes', 'identity', 'access'].map((name) => import('./' + name + '.ts')))"
EXPOSE 8080
ENTRYPOINT ["node", "main.ts"]
CMD ["serve"]
