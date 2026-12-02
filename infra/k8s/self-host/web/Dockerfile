# syntax=docker/dockerfile:1
# Use the built apps/web/dist directory, not the checkout, as the build context.
FROM nginxinc/nginx-unprivileged:1.30-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03 AS nginx

FROM nginx AS bundle
USER 0
COPY . /bundle/
# Nginx runs as UID 101. A release built under umask 077 still has to serve
# the public bundle; the packager's private file modes are not runtime policy.
# Older BuildKit versions can turn symbolic COPY modes into mode 000.
RUN chmod -R a=rX /bundle

FROM nginx
COPY --from=bundle /bundle/ /usr/share/nginx/html/app/
RUN test -r /usr/share/nginx/html/app/index.html \
 && test -r /usr/share/nginx/html/app/bundle-manifest.json
