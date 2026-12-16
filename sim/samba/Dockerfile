FROM alpine:3.21
RUN apk add --no-cache samba-server samba-common-tools acl tzdata
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh
EXPOSE 445
ENTRYPOINT ["/entrypoint.sh"]
