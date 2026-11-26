# Build on Linux for the target architecture and a Bookworm-compatible libc.
# Only the compiled binary enters this build context.
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e
COPY workspace_documents /usr/local/bin/
USER 1000:1000
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/workspace_documents"]
