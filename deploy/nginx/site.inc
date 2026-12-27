root /usr/share/nginx/html;
index index.html;
server_tokens off;
gzip on;
gzip_vary on;
gzip_min_length 512;
gzip_types application/javascript text/javascript text/css application/json application/manifest+json image/svg+xml;
add_header Cache-Control $cache_policy;
add_header X-Content-Type-Options nosniff always;
add_header X-Frame-Options DENY always;
add_header Referrer-Policy strict-origin-when-cross-origin always;
add_header Permissions-Policy "camera=(), geolocation=(), microphone=(self)" always;
add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'; base-uri 'self'; object-src 'none'" always;

# Re-resolve the API after a Compose container replacement.
resolver 127.0.0.11 valid=5s ipv6=off;
set $backend http://api:5000;
location ^~ /.well-known/acme-challenge/ { root /var/www/acme; try_files $uri =404; }
location ~ ^/api(?:/|$) {
    include /etc/krikbuzz/proxy.inc;
    proxy_set_header Connection "";
    proxy_read_timeout 90s;
    proxy_pass $backend;
}
location = /ws {
    include /etc/krikbuzz/proxy.inc;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    proxy_pass $backend;
}
location ^~ /ws/ { return 404; }
location ^~ /assets/ { try_files $uri =404; }
location = /manifest.webmanifest {
    types { application/manifest+json webmanifest; }
    try_files $uri =404;
}
location ~ /\. { return 404; }
location ~* \.[^/]+$ { try_files $uri =404; }
location / { try_files $uri $uri/ /index.html; }
