# 后端程式（Deno + TypeScript）
FROM denoland/deno:2.5.6
WORKDIR /app
COPY supabase/functions/api ./supabase/functions/api
COPY selfhost/server.ts ./selfhost/server.ts
COPY selfhost/scripts/migrate-photos.ts ./selfhost/scripts/migrate-photos.ts
# 先把需要的套件下载好，之后重开不用再上网下载
RUN deno cache --config supabase/functions/api/deno.json selfhost/server.ts selfhost/scripts/migrate-photos.ts
USER deno
CMD ["deno", "run", "--allow-net", "--allow-env", "--allow-read", "--allow-write=/data", "--allow-sys", "--config", "supabase/functions/api/deno.json", "selfhost/server.ts"]
