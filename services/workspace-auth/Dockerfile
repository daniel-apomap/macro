FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
ENV NODE_ENV=production
WORKDIR /srv/workspace-auth
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY auth.mjs main.mjs profile.mjs profile.sql smtp.mjs ./
USER node
EXPOSE 8080
ENTRYPOINT ["node", "main.mjs"]
CMD ["serve"]
