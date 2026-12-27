FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY index.html vite.config.ts tsconfig*.json ./
COPY src ./src
COPY public ./public
RUN npm run build && test -s dist/sw.js && test -s dist/manifest.webmanifest \
    && ! grep -RE '(localhost|127\.0\.0\.1):5000' dist/assets/

FROM nginx:stable-alpine
COPY --from=build /app/dist/ /usr/share/nginx/html/
