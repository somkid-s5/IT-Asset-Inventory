FROM node:24.22.3-alpine

ENV NODE_ENV=production
WORKDIR /app

COPY --chown=node:node service.mjs server.mjs ./
RUN mkdir -p /var/lib/vcenter-uat && chown -R node:node /var/lib/vcenter-uat

USER node
EXPOSE 8443
CMD ["node", "/app/server.mjs", "serve"]
