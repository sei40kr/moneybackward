# The sync Lambda's image (docs/adr/0004): Playwright and the full Chromium it drives headless, on
# the Lambda Node.js base. deploy/lib/sync.ts bundles the handler into dist/ before building.
# Pinned by digest, the multi-platform index; bump it to take the runtime's patches.
FROM public.ecr.aws/lambda/nodejs:24@sha256:d882adcc82de4ecfc61c733a4eae4ba73522efb3e900467714806250db659c2a

# What Chromium links against that the base image lacks: Playwright's list for it, by Fedora name.
RUN dnf install -y nss nspr atk at-spi2-atk cups-libs libdrm libxkbcommon libXcomposite \
      libXdamage libXfixes libXrandr libX11 libXext libxcb mesa-libgbm pango cairo alsa-lib \
      dbus-libs glib2 expat \
    && dnf clean all

# The version sync/package.json pins, passed in by deploy/lib/sync.ts.
ARG PLAYWRIGHT_VERSION
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright
# Lambda leaves HOME unset and writable only under /tmp; Chromium and fontconfig keep caches there.
ENV HOME=/tmp
RUN npm install --omit=dev --no-package-lock "playwright-core@${PLAYWRIGHT_VERSION}" \
    && npx playwright-core install --no-shell chromium

COPY dist/ ./
CMD ["index.handler"]
