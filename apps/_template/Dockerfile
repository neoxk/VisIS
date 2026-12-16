FROM alpine:3.21
RUN apk add --no-cache inotify-tools tzdata
COPY watch.sh /watch.sh
ENTRYPOINT ["/bin/sh", "/watch.sh"]
