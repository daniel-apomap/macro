FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
ENV NODE_ENV=production
WORKDIR /srv/workspace-sales
COPY --chmod=0644 package.json package-lock.json ./
# The font package holds every weight; the documents use three.
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund \
  && cd node_modules/@expo-google-fonts/inter \
  && find . -maxdepth 1 -type d -name '[0-9]*' \
    ! -name 400Regular ! -name 500Medium ! -name 600SemiBold -exec rm -r {} +
# Created first: a folder COPY creates itself would get the files' mode.
RUN mkdir billing offer quotes shared shipping stock
COPY --chmod=0644 *.ts ./
COPY --chmod=0644 billing/*.ts ./billing/
COPY --chmod=0644 offer/*.ts offer/*.css offer/inter.woff2 offer/OFL.txt ./offer/
COPY --chmod=0644 quotes/*.ts ./quotes/
COPY --chmod=0644 shared/*.ts ./shared/
COPY --chmod=0644 shipping/*.ts ./shipping/
COPY --chmod=0644 stock/*.ts ./stock/
USER node
# Node strips the types itself. Fail the build if the runtime user cannot load
# the modules or the fonts; this needs no credentials.
RUN node --input-type=module -e "await Promise.all(['routes', 'identity', 'access', 'offer/routes'].map((name) => import('./' + name + '.ts')))" \
  && node -e "for (const f of ['400Regular/Inter_400Regular', '500Medium/Inter_500Medium', '600SemiBold/Inter_600SemiBold']) require('fs').accessSync('node_modules/@expo-google-fonts/inter/' + f + '.ttf')"
EXPOSE 8080
ENTRYPOINT ["node", "main.ts"]
CMD ["serve"]
