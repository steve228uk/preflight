FROM oven/bun:1.4.0 AS build
WORKDIR /app
COPY . .
RUN bun install --frozen-lockfile
RUN bun run --cwd packages/web build

FROM oven/bun:1.4.0-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=4848
COPY --from=build --chown=bun:bun /app /app
USER bun
EXPOSE 4848
CMD ["bun", "packages/hosted/src/index.ts"]
