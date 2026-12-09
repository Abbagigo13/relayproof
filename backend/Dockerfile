# RelayProof backend (API and evidence issuer share this image).
# The verification runner is NOT run from a container: it needs the host's Docker, see Docs/DEPLOYMENT.md.
FROM oven/bun:1-debian
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY prisma ./prisma
RUN bunx prisma generate
COPY tsconfig.json ./
COPY src ./src
ENV NODE_ENV=production
USER bun
EXPOSE 4000
CMD ["sh", "-c", "bunx prisma migrate deploy && bun run src/server.ts"]
