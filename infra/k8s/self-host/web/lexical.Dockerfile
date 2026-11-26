# No package-registry credentials, installs, agent execution, or hosted APIs.
FROM oven/bun:1.3.5@sha256:e90cdbaf9ccdb3d4bd693aa335c3310a6004286a880f62f79b18f9b1312a8ec3
WORKDIR /app
COPY lexical.js .
COPY node_modules/loro-crdt node_modules/loro-crdt
USER 1000:1000
EXPOSE 8096
ENTRYPOINT ["bun", "lexical.js"]
