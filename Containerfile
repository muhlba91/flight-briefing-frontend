FROM docker.io/library/node:26.15.1-trixie-slim@sha256:733cc443cf6497f7bbaa3e522c0367f36a806b53713eae68cbc28bfbc5e8849b AS build

WORKDIR /src
COPY package.json yarn.lock .yarnrc.yml ./
# node ships no yarn: take the version of the packageManager field
RUN npm install --global "@yarnpkg/cli-dist@$(node -p 'require("./package.json").packageManager.split("@")[1]')" \
    && yarn install --immutable
COPY index.html vite.config.ts csp.ts tsconfig.json tsconfig.app.json tsconfig.node.json ./
COPY public ./public
COPY src ./src
COPY scripts/csp-header.mjs ./scripts/
RUN yarn build \
    && node scripts/csp-header.mjs > csp.caddy

FROM docker.io/library/caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0

ARG VERSION=local
ARG GITSHA=unknown

LABEL org.opencontainers.image.source="https://github.com/muhlba91/flight-briefing-frontend"
LABEL org.opencontainers.image.title="flight-briefing-frontend"
LABEL org.opencontainers.image.description="Web frontend of a VFR flight briefing assistant."
LABEL org.opencontainers.image.licenses="AGPL-3.0-only"
LABEL org.opencontainers.image.url="https://github.com/muhlba91/flight-briefing-frontend"
LABEL org.opencontainers.image.version="${VERSION}"
LABEL org.opencontainers.image.revision="${GITSHA}"

COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /src/csp.caddy /etc/caddy/csp.caddy
COPY --from=build /src/dist /srv

USER 20000:20000

EXPOSE 8080/tcp
