# Production CI builds this image natively for Linux ARM64.
# Built with BuildKit in shared-dockerize.yml: docker buildx build --network=host
# on a docker-container builder with type=gha layer cache.

ARG APP_NAME=api

################################################################################
# Create a stage for building the application.

FROM rust:1.100.1-alpine AS build
ARG APP_NAME
WORKDIR /app

# Install host build dependencies.
# The pinned base image already fixes the toolchain; alpine
# renames versioned packages (clangNN/lldNN) per release, so apk pins would
# break on the next base bump for no reproducibility gain.
# hadolint ignore=DL3018
RUN apk add --no-cache clang lld musl-dev git openssl-dev openssl-libs-static pkgconfig

# Copy source files (build context is web/)
COPY api/src ./src
COPY api/Cargo.toml ./Cargo.toml
COPY api/Cargo.lock ./Cargo.lock
COPY api/entities ./entities
# Shared web/ inputs are compiled into the binary. article_relationships_service.rs
# anchors its registry at CARGO_MANIFEST_DIR/../shared, and Cargo resolves the
# reading-metrics path dependency at ../shared relative to /app/Cargo.toml —
# both are /shared inside this image.
COPY shared/article-relationships /shared/article-relationships
COPY shared/reading-metrics-rs /shared/reading-metrics-rs

# Build the application in release mode.
RUN cargo build --locked --release && \
    cp ./target/release/$APP_NAME /bin/server

################################################################################
# Create a new stage for running the application that contains the minimal
# runtime dependencies for the application. This often uses a different base
# image from the build stage where the necessary files are copied from the build
# stage.
FROM alpine:3.25.1 AS final

# Create a non-privileged user that the app will run under.
# See https://docs.docker.com/go/dockerfile-user-best-practices/
ARG UID=10001
RUN adduser \
    --disabled-password \
    --gecos "" \
    --home "/nonexistent" \
    --shell "/sbin/nologin" \
    --no-create-home \
    --uid "${UID}" \
    appuser
USER ${UID}

# Copy the executable from the "build" stage.
COPY --from=build /bin/server /bin/

# Expose the port that the application listens on.
EXPOSE 3003

# What the container should run when it is started.
CMD ["/bin/server"]
